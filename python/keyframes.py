"""Extract a bounded, temporally distributed set of original video frames."""
import base64
import io
import math

import av
import numpy as np
from PIL import Image, ImageOps


def candidates(filename, duration):
    with av.open(filename) as container:
        stream = container.streams.video[0]
        stream.thread_count = 1
        origin = stream.start_time or 0
        scale = float(stream.time_base)
        length = (stream.duration or 0) * scale or duration
        count = min(80, max(1, math.ceil(length / 2)))
        if length <= 0:
            count = 1
        for i in range(count):
            target = length * (i + 0.35) / count
            try:
                if i:
                    container.seek(origin + int(target / scale), stream=stream, backward=True)
                chosen = None
                for frame in container.decode(stream):
                    if frame.pts is None:
                        continue
                    seconds = max(0, (frame.pts - origin) * scale)
                    chosen = frame
                    if seconds >= target:
                        break
                if chosen is None:
                    continue
                ratio = min(1, 1024 / max(chosen.width, chosen.height))
                image = chosen.reformat(width=max(1, int(chosen.width * ratio)),
                                        height=max(1, int(chosen.height * ratio)), format="rgb24").to_image()
                rotation = getattr(chosen, "rotation", 0)
                if rotation in (90, -90, 180, -180):
                    image = image.rotate(rotation, expand=True)
                thumb = np.asarray(ImageOps.grayscale(image.resize((64, 36))), dtype=np.float32)
                contrast = float(thumb.std())
                if contrast < 3:
                    continue
                edges = float(np.abs(np.diff(thumb, axis=1)).mean())
                yield seconds, image, thumb, edges
            except (av.error.FFmpegError, ValueError):
                continue


def extract(filename, duration):
    # Keep a small ranked set. Favor changes and sharp text over near-duplicates.
    pool = []
    last = None
    for seconds, image, thumb, edges in candidates(filename, duration):
        change = 30 if last is None else float(np.abs(thumb - last).mean())
        last = thumb
        score = min(50, change) + min(25, edges * 2)
        if any(abs(seconds - entry[0]) < 0.3 or float(np.abs(thumb - entry[2]).mean()) < 3
               for entry in pool):
            continue
        data = io.BytesIO()
        image.save(data, format="JPEG", quality=82)
        if data.tell() > 384 * 1024:
            data = io.BytesIO()
            image.save(data, format="JPEG", quality=60)
        if data.tell() <= 384 * 1024:
            pool.append((seconds, data.getvalue(), thumb, score))
    selected = []
    while pool and len(selected) < 8:
        def rank(entry):
            gap = min((abs(entry[0] - x[0]) for x in selected), default=duration)
            return entry[3] + 50 * min(1, gap * 8 / max(1, duration))
        winner = max(range(len(pool)), key=lambda n: rank(pool[n]))
        selected.append(pool.pop(winner))
    return [{"time": round(t, 3), "jpeg": base64.b64encode(data).decode("ascii")}
            for t, data, _, _ in sorted(selected, key=lambda x: x[0])]
