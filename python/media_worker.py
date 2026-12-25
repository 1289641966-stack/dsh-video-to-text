"""Local media helper for the DSH Video to text plugin.

The Node Host keeps the job state and API. This helper performs the parts that
the bundled Node dependencies cannot do by themselves: video/audio decoding via
PyAV, CPU OCR via RapidOCR, and proxy-aware model downloads via requests.

Every command reports progress as UTF-8 JSON Lines on stdout. A successful
command ends with one {"type":"done", ...} event. Failures end with an error
event and a non-zero exit code.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import sys
import tempfile
import time
from pathlib import Path
from typing import Any


PLUGIN_ROOT = Path(__file__).resolve().parents[1]
PYDEPS = PLUGIN_ROOT / "pydeps"
if sys.prefix == sys.base_prefix and PYDEPS.is_dir():
    sys.path.insert(0, str(PYDEPS))


def _configure_streams() -> None:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


_configure_streams()


def emit(event: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(event, ensure_ascii=False, separators=(",", ":")) + "\n")
    sys.stdout.flush()


class WorkerError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def _require_av():
    try:
        import av  # type: ignore
    except Exception as exc:  # noqa: BLE001
        raise WorkerError("MEDIA_RUNTIME_MISSING", f"PyAV is unavailable: {exc}") from exc
    return av


def _container_start_seconds(container: Any) -> float:
    return float(container.start_time or 0) / 1_000_000.0


def _stream_seconds(stream: Any) -> float | None:
    if stream is None:
        return None
    if getattr(stream, "duration", None) is not None and getattr(stream, "time_base", None) is not None:
        try:
            return float(stream.duration) * float(stream.time_base)
        except Exception:
            return None
    return None


def _media_duration(container: Any, video: Any, audio: Any) -> float:
    candidates: list[float] = []
    if container.duration is not None:
        try:
            candidates.append(float(container.duration) / 1_000_000.0)
        except Exception:
            pass
    for stream in (video, audio):
        value = _stream_seconds(stream)
        if value is not None and value > 0:
            candidates.append(value)
    return max(0.0, max(candidates) if candidates else 0.0)


def cmd_probe(args: argparse.Namespace) -> None:
    av = _require_av()
    try:
        container = av.open(args.input)
    except Exception as exc:  # noqa: BLE001
        raise WorkerError("INVALID_MEDIA", f"Cannot open this media file: {exc}") from exc
    try:
        video = container.streams.video[0] if len(container.streams.video) else None
        audio = container.streams.audio[0] if len(container.streams.audio) else None
        if video is None and audio is None:
            raise WorkerError("NO_MEDIA_STREAM", "The file has neither a video nor an audio stream.")
        duration = _media_duration(container, video, audio)
        fps = 0.0
        if video is not None:
            try:
                fps = float(video.average_rate) if video.average_rate else 0.0
            except Exception:
                fps = 0.0
        containers_format = getattr(container, "format", None)
        format_name = getattr(containers_format, "name", "") if containers_format else ""
        media = {
            "duration": round(duration, 3),
            "hasVideo": video is not None,
            "hasAudio": audio is not None,
            "width": int(video.codec_context.width) if video is not None else 0,
            "height": int(video.codec_context.height) if video is not None else 0,
            "fps": round(fps, 3),
            "videoCodec": str(video.codec_context.name) if video is not None else None,
            "audioCodec": str(audio.codec_context.name) if audio is not None else None,
            "audioChannels": int(audio.codec_context.channels) if audio is not None and audio.codec_context.channels else 0,
            "audioSampleRate": int(audio.codec_context.sample_rate) if audio is not None and audio.codec_context.sample_rate else 0,
            "format": str(format_name or ""),
        }
        emit({"type": "done", "media": media})
    finally:
        container.close()


def cmd_extract_audio(args: argparse.Namespace) -> None:
    av = _require_av()
    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    report_path = Path(args.report) if args.report else None
    container = av.open(args.input)
    samples_written = 0
    try:
        video = container.streams.video[0] if len(container.streams.video) else None
        audio = container.streams.audio[0] if len(container.streams.audio) else None
        duration = _media_duration(container, video, audio)
        if audio is None:
            output.write_bytes(b"")
            result = {"audioSeconds": 0.0, "samples": 0, "hasAudio": False, "duration": duration}
            if report_path:
                report_path.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
            emit({"type": "done", **result})
            return

        resampler = av.AudioResampler(format="s16", layout="mono", rate=16000)
        last_emit = 0.0
        with output.open("wb") as sink:
            for frame in container.decode(audio):
                try:
                    converted = resampler.resample(frame)
                except Exception:
                    converted = []
                for item in converted:
                    array = item.to_ndarray()
                    data = array.astype("int16", copy=False).tobytes()
                    sink.write(data)
                    samples_written += len(data) // 2
                now = time.monotonic()
                if now - last_emit >= 0.3:
                    last_emit = now
                    current_seconds = samples_written / 16000.0
                    percent = 100.0 if duration <= 0 else min(99.0, max(0.0, current_seconds / duration * 100.0))
                    emit({"type": "progress", "percent": round(percent, 2), "currentSeconds": round(current_seconds, 2), "duration": round(duration, 2)})
            try:
                tail = resampler.resample(None)
            except Exception:
                tail = []
            for item in tail or []:
                array = item.to_ndarray()
                data = array.astype("int16", copy=False).tobytes()
                sink.write(data)
                samples_written += len(data) // 2
        audio_seconds = samples_written / 16000.0
        result = {
            "audioSeconds": round(audio_seconds, 3),
            "samples": samples_written,
            "hasAudio": samples_written > 0,
            "duration": round(duration, 3),
        }
        if report_path:
            report_path.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
        emit({"type": "done", **result})
    finally:
        container.close()


def _ocr_text(result: Any, min_score: float) -> str:
    if not result:
        return ""
    lines: list[str] = []
    seen: set[str] = set()
    for item in result:
        if not isinstance(item, (list, tuple)) or len(item) < 3:
            continue
        text = str(item[1] or "").strip()
        try:
            score = float(item[2])
        except Exception:
            score = 0.0
        if not text or score < min_score:
            continue
        normalized = re.sub(r"\s+", " ", text)
        # OCR sometimes reads the same caption twice in overlapping boxes.
        key = normalized.lower()
        if key in seen:
            continue
        seen.add(key)
        lines.append(normalized)
    return "\n".join(lines).strip()


def _norm_for_compare(text: str) -> str:
    return re.sub(r"\s+", "", text or "").lower()


def _seek_to(container: Any, stream: Any, seconds: float) -> None:
    if seconds <= 0:
        return
    try:
        tb = float(stream.time_base)
        container.seek(int(seconds / tb), stream=stream, backward=True, any_frame=False)
    except Exception:
        # A failed seek should not abort the whole job; decoding from the current
        # position may still find a frame at or after the requested time.
        return


def _frame_at(container: Any, stream: Any, seconds: float, av: Any):
    # Decode from the keyframe at/before the requested time until reaching it.
    best = None
    tolerance = 0.08
    try:
        for frame in container.decode(stream):
            try:
                frame_time = float(frame.time)
            except Exception:
                continue
            if frame_time + tolerance < seconds:
                best = frame
                continue
            return frame
    except EOFError:
        # Dense sampling requests more points than the source has frames
        # (e.g. 0.01s over a 10fps clip). The decoder is exhausted; the tail
        # requests simply have no new frame.
        return best
    return best


def cmd_ocr(args: argparse.Namespace) -> None:
    av = _require_av()
    try:
        import cv2  # type: ignore
        import numpy as np  # type: ignore
        from rapidocr_onnxruntime import RapidOCR  # type: ignore
    except Exception as exc:  # noqa: BLE001
        raise WorkerError("OCR_UNAVAILABLE", f"OCR dependencies are unavailable: {exc}") from exc

    container = av.open(args.input)
    try:
        video = container.streams.video[0] if len(container.streams.video) else None
        audio = container.streams.audio[0] if len(container.streams.audio) else None
        duration = _media_duration(container, video, audio)
        output = Path(args.output) if args.output else None
        if video is None:
            result = {
                "blocks": [], "framesProcessed": 0, "framesKept": 0, "framesSkipped": 0,
                "effectiveIntervalSeconds": float(args.interval), "hasVideo": False, "duration": round(duration, 3),
                "note": "no-video",
            }
            if output:
                output.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
            emit({"type": "done", **result})
            return

        try:
            interval = float(args.interval)
        except Exception as exc:
            raise WorkerError("INVALID_REQUEST", f"Invalid OCR interval: {exc}") from exc
        if not math.isfinite(interval) or interval <= 0:
            raise WorkerError("INVALID_REQUEST", "OCR interval must be a positive finite number.")
        interval = max(0.01, interval)
        max_frames_value = int(args.max_frames)
        max_frames = max_frames_value if max_frames_value > 0 else None
        total = max(1, int(math.ceil(duration / interval))) if duration > 0 else 1
        adjusted = False
        if max_frames is not None and total > max_frames:
            interval = max(interval, duration / max_frames)
            total = max(1, int(math.ceil(duration / interval)))
            adjusted = True
        emit({"type": "plan", "total": total, "intervalSeconds": round(interval, 3), "adjusted": adjusted})

        engine = RapidOCR()
        emit({"type": "engine-ready"})
        blocks: list[dict[str, Any]] = []
        last_norm = None
        prev_small = None
        last_sampled_frame = None
        frames_kept = 0
        frames_skipped = 0
        processed = 0
        min_score = float(args.min_score)
        frame_iter = container.decode(video)
        current_frame = None
        next_frame = None
        next_time = 0.0
        exhausted = False

        for index in range(total):
            target = min(max(0.0, index * interval), max(0.0, duration)) if duration > 0 else 0.0
            while True:
                if next_frame is None and not exhausted:
                    try:
                        candidate = next(frame_iter)
                    except StopIteration:
                        exhausted = True
                    else:
                        try:
                            candidate_time = float(candidate.time)
                        except Exception:
                            candidate_time = None
                        if candidate_time is not None:
                            next_frame = candidate
                            next_time = candidate_time
                if next_frame is not None and next_time <= target:
                    current_frame = next_frame
                    next_frame = None
                    continue
                break
            # Keep the latest frame at or before the target. Dense intervals
            # (e.g. 0.01s) must not consume one decoded frame per target or the
            # decoder runs to EOF long before the requested time catches up.
            frame = current_frame if current_frame is not None else next_frame
            processed += 1
            if frame is None:
                emit({"type": "progress", "current": index + 1, "total": total, "percent": round((index + 1) / total * 100, 2), "blocks": len(blocks)})
                continue
            if frame is last_sampled_frame:
                # Several dense target times can map to the same decoded frame.
                frames_skipped += 1
                similar = True
                text = blocks[-1]["text"] if blocks else ""
            else:
                last_sampled_frame = frame
                try:
                    image = frame.to_ndarray(format="bgr24")
                except Exception as exc:  # noqa: BLE001
                    try:
                        image = frame.to_ndarray(format="rgb24")[:, :, ::-1]
                    except Exception:
                        image = None
                if image is None or image.size == 0:
                    emit({"type": "progress", "current": index + 1, "total": total, "percent": round((index + 1) / total * 100, 2), "blocks": len(blocks)})
                    continue
                scale = min(1.0, 1280.0 / float(image.shape[1]))
                if scale < 1.0:
                    resized = cv2.resize(image, (max(1, int(image.shape[1] * scale)), max(1, int(image.shape[0] * scale))), interpolation=cv2.INTER_AREA)
                else:
                    resized = image
                gray = cv2.cvtColor(resized, cv2.COLOR_BGR2GRAY)
                small = cv2.resize(gray, (32, 18), interpolation=cv2.INTER_AREA).astype(np.float32)
                similar = prev_small is not None and float(np.mean(np.abs(small - prev_small))) < float(args.frame_diff)
                prev_small = small
                text = ""
                if similar and last_norm is not None:
                    frames_skipped += 1
                    text = blocks[-1]["text"] if blocks else ""
                else:
                    try:
                        ocr_result, _ = engine(resized)
                    except Exception as exc:  # noqa: BLE001
                        # One bad frame should not fail the whole video.
                        print(f"OCR frame {index} failed: {exc}", file=sys.stderr, flush=True)
                        ocr_result = None
                    frames_kept += 1
                    text = _ocr_text(ocr_result, min_score)

            normalized = _norm_for_compare(text)
            block_end = min(duration, target + interval) if duration > 0 else target + interval
            if normalized and blocks and _norm_for_compare(blocks[-1]["text"]) == normalized:
                blocks[-1]["end"] = round(block_end, 3)
            elif normalized:
                blocks.append({"start": round(target, 3), "end": round(block_end, 3), "text": text})
            last_norm = normalized or None
            if processed % 1 == 0:
                emit({
                    "type": "progress", "current": processed, "total": total,
                    "percent": round(processed / total * 100, 2), "blocks": len(blocks),
                })

        result = {
            "blocks": blocks,
            "framesProcessed": processed,
            "framesKept": frames_kept,
            "framesSkipped": frames_skipped,
            "effectiveIntervalSeconds": round(interval, 3),
            "hasVideo": True,
            "duration": round(duration, 3),
            "adjusted": adjusted,
            "engine": "RapidOCR",
        }
        if output:
            output.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
        emit({"type": "done", "blocks": blocks, "framesProcessed": processed, "framesKept": frames_kept,
              "framesSkipped": frames_skipped, "effectiveIntervalSeconds": round(interval, 3),
              "hasVideo": True, "duration": round(duration, 3), "adjusted": adjusted, "engine": "RapidOCR"})
    finally:
        container.close()


def _download_one(session: Any, urls: list[str], target: Path, expected_bytes: int, expected_sha: str,
                  base_completed: int, total_bytes: int, name: str) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        if target.stat().st_size == expected_bytes:
            digest = hashlib.sha256()
            with target.open("rb") as file:
                while True:
                    chunk = file.read(1024 * 1024)
                    if not chunk:
                        break
                    digest.update(chunk)
            if digest.hexdigest() == expected_sha:
                emit({"type": "asset-verified", "name": name, "bytes": expected_bytes})
                return
        target.unlink(missing_ok=True)

    # Each worker uses its own partial file. Concurrent first-run jobs can
    # download the same model without truncating or replacing each other's
    # temporary bytes; the final rename is atomic.
    fd, temporary_name = tempfile.mkstemp(prefix=target.name + ".", suffix=".part", dir=str(target.parent))
    os.close(fd)
    temporary = Path(temporary_name)
    errors: list[str] = []
    # Try alternate sources before a bounded second pass.
    for index, url in enumerate(urls * 2):
        if index == len(urls):
            time.sleep(1.0)
        try:
            temporary.unlink(missing_ok=True)
            digest = hashlib.sha256()
            got = 0
            last_emit = 0.0
            emit({"type": "asset-progress", "name": name, "got": 0, "bytes": expected_bytes, "percent": round(base_completed / total_bytes * 100, 2) if total_bytes else 0, "url": url})
            with session.get(url, stream=True, timeout=(20, 90), allow_redirects=True) as response:
                response.raise_for_status()
                with temporary.open("wb") as file:
                    for chunk in response.iter_content(1024 * 1024):
                        if not chunk:
                            continue
                        file.write(chunk)
                        digest.update(chunk)
                        got += len(chunk)
                        now = time.monotonic()
                        if now - last_emit >= 0.35:
                            last_emit = now
                            overall = ((base_completed + got) / total_bytes * 100.0) if total_bytes else 0.0
                            emit({"type": "asset-progress", "name": name, "got": got, "bytes": expected_bytes, "percent": round(min(100.0, overall), 2), "url": url})
                        if got > expected_bytes:
                            raise WorkerError("MODEL_VERIFY_FAILED", f"{name} is larger than its pinned size.")
            if got != expected_bytes:
                raise WorkerError("MODEL_DOWNLOAD_FAILED", f"{name} was truncated ({got}/{expected_bytes} bytes).")
            actual_sha = digest.hexdigest()
            if actual_sha != expected_sha:
                raise WorkerError("MODEL_VERIFY_FAILED", f"{name} failed its SHA-256 integrity check.")
            os.replace(temporary, target)
            overall = ((base_completed + got) / total_bytes * 100.0) if total_bytes else 0.0
            emit({"type": "asset-done", "name": name, "got": got, "bytes": expected_bytes, "percent": round(min(100.0, overall), 2)})
            return
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{url}: {type(exc).__name__}: {str(exc)[:180]}")
            temporary.unlink(missing_ok=True)
    raise WorkerError("MODEL_DOWNLOAD_FAILED", f"Could not download {name}. " + " | ".join(errors[-2:]))


def cmd_download(args: argparse.Namespace) -> None:
    try:
        import requests  # type: ignore
    except Exception as exc:  # noqa: BLE001
        raise WorkerError("MODEL_DOWNLOAD_FAILED", f"requests is unavailable: {exc}") from exc
    manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
    directory = Path(manifest["directory"])
    directory.mkdir(parents=True, exist_ok=True)
    assets = manifest["assets"]
    total_bytes = sum(int(item.get("bytes") or 0) for item in assets)
    completed = 0
    session = requests.Session()
    proxy = (args.proxy or "").strip()
    if proxy:
        if "://" not in proxy:
            proxy = "http://" + proxy
        session.proxies = {"http": proxy, "https": proxy}
        session.trust_env = False
    else:
        session.trust_env = True
    for item in assets:
        name = item["name"]
        target = directory / name
        expected_bytes = int(item["bytes"])
        emit({"type": "asset-start", "name": name, "bytes": expected_bytes, "percent": round(completed / total_bytes * 100.0, 2) if total_bytes else 0})
        _download_one(session, list(item["urls"]), target, expected_bytes, item["sha256"], completed, total_bytes, name)
        completed += expected_bytes
    emit({"type": "done", "percent": 100, "directory": str(directory)})


def cmd_keyframes(args):
    from keyframes import extract
    frames = extract(args.input, args.duration)
    Path(args.output).write_text(json.dumps(frames), encoding="utf-8")
    emit({"type": "done", "count": len(frames)})


def main() -> int:
    parser = argparse.ArgumentParser(prog="video-to-text media worker")
    sub = parser.add_subparsers(dest="command", required=True)

    frames = sub.add_parser("keyframes")
    frames.add_argument("input")
    frames.add_argument("output")
    frames.add_argument("--duration", type=float, default=0)
    frames.set_defaults(handler=cmd_keyframes)

    probe = sub.add_parser("probe")
    probe.add_argument("input")
    probe.set_defaults(handler=cmd_probe)

    extract = sub.add_parser("extract-audio")
    extract.add_argument("input")
    extract.add_argument("output")
    extract.add_argument("--report", default="")
    extract.set_defaults(handler=cmd_extract_audio)

    ocr = sub.add_parser("ocr")
    ocr.add_argument("input")
    ocr.add_argument("output", nargs="?", default="")
    ocr.add_argument("--interval", type=float, default=8.0)
    ocr.add_argument("--max-frames", type=int, default=0)
    ocr.add_argument("--min-score", type=float, default=0.5)
    ocr.add_argument("--frame-diff", type=float, default=2.0)
    ocr.set_defaults(handler=cmd_ocr)

    download = sub.add_parser("download")
    download.add_argument("manifest")
    download.add_argument("--proxy", default="")
    download.set_defaults(handler=cmd_download)

    args = parser.parse_args()
    try:
        args.handler(args)
        return 0
    except WorkerError as exc:
        emit({"type": "error", "code": exc.code, "message": exc.message})
        return 2
    except KeyboardInterrupt:
        emit({"type": "error", "code": "CANCELLED", "message": "Cancelled"})
        return 130
    except Exception as exc:  # noqa: BLE001
        emit({"type": "error", "code": "MEDIA_WORKER_FAILED", "message": f"{type(exc).__name__}: {exc}"})
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
