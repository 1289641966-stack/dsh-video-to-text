"""AMI turn-boundary prior. Usage: python train.py ami.zip auto.zip > lib/boundary-model.js"""
import hashlib
import json
import sys
import zipfile
from collections import defaultdict
from xml.etree import ElementTree as ET

import numpy as np

sha = "b56e5babb2496b8795deeeda7e71178d7fbc9963f94276cf2a3f4b56ebbc9f9d"
if hashlib.sha256(open(sys.argv[1], "rb").read()).hexdigest() != sha:
    raise ValueError("Expected the AMI manual annotation archive 1.6.2 from the official download page")


def samples(archive_path, prefix):
    meetings = defaultdict(list)
    with zipfile.ZipFile(archive_path) as archive:
        for name in sorted(archive.namelist()):
            if not name.startswith(prefix) or not name.endswith(".words.xml"):
                continue
            meeting, speaker, *_ = name.split("/")[-1].split(".")
            spans = []
            for word in ET.fromstring(archive.read(name)):
                if word.tag != "w" or word.get("punc") or not word.get("starttime") or not word.get("endtime"):
                    continue
                a, b = float(word.get("starttime")), float(word.get("endtime"))
                if not 0 <= a < b:
                    continue
                spans.append((a,b,speaker))
            meetings[meeting].extend(spans)
    result = defaultdict(list)
    for meeting, rows in sorted(meetings.items()):
        # Chunk the mixed timeline without seeing any speaker labels. Only
        # afterwards assign the dominant channel by total word duration.
        chunks = []
        for a, b, channel in sorted(rows):
            if not chunks or a - chunks[-1][1] > .42 or b - chunks[-1][0] > 4:
                chunks.append([a, b, defaultdict(float)])
            chunk = chunks[-1]
            chunk[1] = max(chunk[1], b)
            chunk[2][channel] += b-a
        rows = [(a,b,max(votes,key=votes.get)) for a,b,votes in chunks]
        group = meeting.rstrip("abcdefghijklmnopqrstuvwxyz")
        bucket = int(hashlib.sha256(group.encode()).hexdigest()[:8], 16) % 10
        split = "train" if bucket < 7 else "validation" if bucket == 7 else "test"
        for (a, b, prev), (c, d, cur) in zip(rows, rows[1:]):
            result[split].append((meeting, b-a, d-c, c-b, int(prev != cur)))
    return result


def matrix(rows):
    a, b, gap, label = np.array([r[1:] for r in rows]).T
    cols = [np.ones(len(rows)), np.clip(gap, -2, 2), np.clip(-gap, 0, 1)]
    cols += [(gap < k) for k in [-.25, -.06, .06, .25, .36, .6, 1.2]]
    for durations in (a, b):
        cols += [np.minimum(durations, 6)/6, durations < .4, durations < .9, durations < 1.8, durations > 4.5]
    for d in (a,b):
        cols.extend([d >= 3.5, d >= 3.8, d >= 3.95])
    for band in (gap < .06, gap < .42, gap < 1.2):
        for d in (a,b):
            cols.extend([band & (d >= 3.5),band & (d < .9)])
    return np.column_stack(cols), label


data = samples(sys.argv[1],"words/")
if len(sys.argv)==3:
    auto = "eb7b8582acf53a5fa8ce2503fc079f193964ee144dc8da5700e973aa8f801439"
    if hashlib.sha256(open(sys.argv[2], "rb").read()).hexdigest() != auto:
        raise ValueError("Expected AMI automatic annotations 1.5.1")
    automatic = samples(sys.argv[2],"ASR/")
    for key in automatic:
        data["asr_"+key] = automatic[key]
else:
    raise ValueError("Pass the manual and automatic ZIPs, in order")
x, y = matrix(data["train"]+data["asr_train"])
weights = np.zeros(x.shape[1])
penalty = np.eye(len(weights)) * 10
for _ in range(18):
    p = 1 / (1 + np.exp(-(x @ weights)))
    curvature = x.T @ (x * (p * (1-p))[:, None]) + penalty
    weights -= np.linalg.solve(curvature, x.T @ (p-y) + penalty @ weights)
weights = np.round(weights, 8)
model = dict(version="ami-timing-3", sha256=sha, autoSha256=auto, weights=weights.tolist(), metrics={})
for split in sorted(data):
    features, labels = matrix(data[split])
    probs = 1 / (1 + np.exp(-(features @ weights)))
    positive = probs >= .5
    metrics = dict(meetings=len(set(r[0] for r in data[split])), boundaries=len(labels),
                   accuracy=round(float(np.mean(positive == labels)), 5),
                   constant=round(float(np.mean((y.mean() >= .5) == labels)), 5),
                   brier=round(float(np.mean((probs-labels)**2)), 5),
                   baselineBrier=round(float(np.mean((y.mean()-labels)**2)), 5))
    model["metrics"][split] = metrics
    print(split, metrics, file=sys.stderr)
print("// AMI Consortium, AMI Meeting Corpus annotations, CC BY 4.0. Derived timing weights; see THIRD_PARTY_NOTICES.md")
print("export const boundaryModel = " + json.dumps(model, indent=2))
