"""Offline functional test. The two-second fixture has no audio or user data."""
import sys
import json
from importlib.metadata import version
from pathlib import Path

if sys.version_info[:2] != (3, 12):
    raise RuntimeError("Expected Python 3.12")
root = Path(__file__).resolve().parent
for line in (root.parent / "requirements-runtime.txt").read_text("utf-8").splitlines():
    if not line or line.startswith("#") or ("win32" in line and sys.platform != "win32"):
        continue
    name, expected = line.split()[0].split("==")
    if version(name) != expected:
        raise RuntimeError("Version mismatch: " + name)
import av
import cv2
import numpy
import requests
import yt_dlp
import opencc
from rapidocr_onnxruntime import RapidOCR

with av.open(str(root / "selfcheck.mp4")) as media:
    frame = next(media.decode(video=0)).to_ndarray(format="bgr24")
result, _ = RapidOCR()(frame)
text = "".join(item[1] for item in result or []).replace(" ", "").upper()
if "DSHTEST123" not in text:
    raise RuntimeError("OCR self-test failed")
if opencc.OpenCC('t2s').convert('測試') != '测试':
    raise RuntimeError("OpenCC self-test failed")
print(json.dumps({"ok": True, "python": sys.version.split()[0]}))
