"""Link intake for the DSH Video to text plugin.

Subtitle-first pipeline for Douyin, Bilibili and YouTube:
  resolve URL metadata -> fetch manual/automatic captions -> fall back to audio
  download (local SenseVoice ASR runs in the Node Host) -> optional video for OCR.

The URL-first design and Douyin share-page structure are inspired by
threerocks/video-subtitle-parser (MIT). See THIRD_PARTY_NOTICES.md.

All commands emit UTF-8 JSON Lines on stdout and finish with a {"type":"done"}
event. Download progress is emitted from yt-dlp progress hooks. Large subtitle
payloads are written to an output file; only summaries go to stdout.
"""

from __future__ import annotations

import argparse
import html
import json
import os
import re
import sys
import time
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse


PLUGIN_ROOT = Path(__file__).resolve().parents[1]
PYDEPS = PLUGIN_ROOT / "pydeps"
if sys.prefix == sys.base_prefix and PYDEPS.is_dir():
    sys.path.insert(0, str(PYDEPS))

for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


MOBILE_UA = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 "
    "Mobile/15E148 Safari/604.1"
)

LANGUAGE_PREFERENCES: dict[str, list[str]] = {
    "zh": ["zh-Hans", "zh-CN", "zh-SG", "zh", "zh-Hant", "zh-TW", "zh-HK"],
    "en": ["en", "en-US", "en-GB", "en-orig"],
    "yue": ["yue", "zh-yue", "yue-Hant", "yue-Hans", "zh-HK"],
    "ja": ["ja", "ja-JP"],
    "ko": ["ko", "ko-KR"],
}


def emit(event: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(event, ensure_ascii=False, separators=(",", ":")) + "\n")
    sys.stdout.flush()


class WorkerError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def _clean_error(exc: BaseException | str) -> str:
    text = str(exc)
    text = re.sub(r"\x1b\[[0-9;]*m", "", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:700] or type(exc).__name__


def _proxy_url(explicit: str | None = None) -> str | None:
    value = (explicit or "").strip()
    if value:
        if "://" not in value:
            value = "http://" + value
        if not value.lower().startswith(("http://", "https://", "socks5://", "socks5h://")):
            raise WorkerError("URL_PROXY_INVALID", "代理地址必须以 http://、https:// 或 socks5:// 开头。")
        return value
    for key in ("HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"):
        candidate = os.environ.get(key, "").strip()
        if candidate:
            return candidate
    if sys.platform == "win32":
        try:
            import winreg  # type: ignore
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Internet Settings") as key:
                enabled = winreg.QueryValueEx(key, "ProxyEnable")[0]
                server = str(winreg.QueryValueEx(key, "ProxyServer")[0] or "").strip()
            if enabled and server:
                if "=" in server:
                    parts = dict(piece.split("=", 1) for piece in server.split(";") if "=" in piece)
                    server = parts.get("https") or parts.get("http") or next(iter(parts.values()), "")
                if server:
                    return "http://" + server if "://" not in server else server
        except Exception:
            pass
    return None


def _requests_module():
    try:
        import requests  # type: ignore
    except Exception as exc:  # noqa: BLE001
        raise WorkerError("URL_RUNTIME_MISSING", f"requests 不可用：{exc}") from exc
    return requests


def _session(proxy: str | None):
    requests = _requests_module()
    session = requests.Session()
    if proxy:
        session.trust_env = False
        session.proxies = {"http": proxy, "https": proxy}
    else:
        session.trust_env = True
    return session


def _ytdlp_module():
    try:
        import yt_dlp  # type: ignore
    except Exception as exc:  # noqa: BLE001
        raise WorkerError("URL_RUNTIME_MISSING", f"yt-dlp 不可用：{exc}") from exc
    return yt_dlp


def _ydl_base(proxy: str | None) -> dict[str, Any]:
    options: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "noplaylist": True,
        "ignoreconfig": True,
        "socket_timeout": 30,
        "retries": 2,
        "fragment_retries": 2,
        "extractor_retries": 1,
        "overwrites": True,
        "cachedir": False,
        "color": "never",
    }
    if proxy:
        options["proxy"] = proxy
    return options


def _first_entry(info: dict[str, Any] | None) -> dict[str, Any]:
    if not isinstance(info, dict):
        raise WorkerError("URL_RESOLVE_FAILED", "视频页面没有返回可用的元数据。")
    if info.get("_type") == "playlist" and isinstance(info.get("entries"), list):
        entries = [entry for entry in info["entries"] if isinstance(entry, dict)]
        if entries:
            return _first_entry(entries[0])
    return info


def _extract_info(url: str, proxy: str | None, download: bool, extra: dict[str, Any] | None = None) -> dict[str, Any]:
    yt_dlp = _ytdlp_module()
    options = _ydl_base(proxy)
    options["skip_download"] = not download
    if extra:
        options.update(extra)
    try:
        with yt_dlp.YoutubeDL(options) as ydl:
            info = ydl.extract_info(url, download=download)
        return _first_entry(info)
    except WorkerError:
        raise
    except Exception as exc:  # noqa: BLE001
        message = _clean_error(exc)
        if message.startswith("ERROR:"):
            message = message[6:].strip()
        raise WorkerError("URL_RESOLVE_FAILED", message) from exc


def _candidate_url(raw: str) -> str:
    text = html.unescape(str(raw or "")).strip()
    if not text:
        raise WorkerError("URL_REQUIRED", "请输入视频链接。")
    match = re.search(r"https?://[^\s<>\"']+", text)
    candidate = match.group(0) if match else text.split()[0]
    candidate = candidate.strip().rstrip(").,;:!?，。；：！？）】」』")
    if "://" not in candidate:
        candidate = "https://" + candidate
    return candidate


def detect_platform_and_url(raw: str, requested_platform: str = "auto") -> tuple[str, str]:
    value = str(raw or "").strip()
    token = value.split()[0] if value else ""
    if re.fullmatch(r"BV[0-9A-Za-z]{10}", token):
        return "bilibili", f"https://www.bilibili.com/video/{token}"
    if re.fullmatch(r"\d{10,}", token):
        return "douyin", f"https://www.douyin.com/video/{token}"
    candidate = _candidate_url(value)
    parsed = urlparse(candidate)
    host = (parsed.hostname or "").lower()
    if "youtube.com" in host or "youtu.be" in host:
        platform = "youtube"
    elif "bilibili.com" in host or "b23.tv" in host or "bili2233.cn" in host:
        platform = "bilibili"
    elif "douyin.com" in host or "iesdouyin.com" in host:
        platform = "douyin"
    elif requested_platform in ("youtube", "bilibili", "douyin"):
        platform = requested_platform
    else:
        raise WorkerError("UNSUPPORTED_PLATFORM", "仅支持抖音、B站和 YouTube 链接。")
    return platform, candidate


def _normalise_track_language(code: str | None) -> str:
    value = re.sub(r"\s+", "", str(code or "").lower()).replace("_", "-")
    if value.startswith("zh-hans") or value.startswith("zh-cn") or value.startswith("zh-sg"):
        return "zh"
    if value.startswith("zh-hant") or value.startswith("zh-tw") or value.startswith("zh-hk"):
        return "zh"
    return value.split("-")[0] if value else ""


def _desired_subtitle_preferences(language: str, original_language: str | None) -> list[str]:
    preferences: list[str] = []

    def add(values: list[str]) -> None:
        for value in values:
            if value.lower() not in [item.lower() for item in preferences]:
                preferences.append(value)

    if language and language != "auto":
        add(LANGUAGE_PREFERENCES.get(language, [language]))
    else:
        original = _normalise_track_language(original_language)
        if original:
            add(LANGUAGE_PREFERENCES.get(original, [original]))
        for fallback in ("zh", "en", "ja", "ko", "yue"):
            add(LANGUAGE_PREFERENCES[fallback])
    return preferences


def _choose_track(codes: list[str], preferences: list[str]) -> str | None:
    lowered = {code.lower(): code for code in codes}
    for preference in preferences:
        if preference.lower() in lowered:
            return lowered[preference.lower()]
    for preference in preferences:
        prefix = preference.lower()
        for code in codes:
            if code.lower().startswith(prefix + "-") or code.lower().startswith(prefix + "_"):
                return code
    return None


def _subtitle_kinds(info: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    manual = {key: value for key, value in (info.get("subtitles") or {}).items() if key != "live_chat" and value}
    automatic = {key: value for key, value in (info.get("automatic_captions") or {}).items() if key != "live_chat" and value}
    return manual, automatic


def _format_timestamp(value: float) -> str:
    return f"{value:.3f}"


def _t2s_converter():
    try:
        import opencc  # type: ignore
        return opencc.OpenCC("t2s")
    except Exception:
        return None


def _convert_t2s(segments: list[dict[str, Any]]) -> bool:
    converter = _t2s_converter()
    if converter is None:
        return False
    changed = False
    for segment in segments:
        text = segment.get("text")
        if isinstance(text, str) and text:
            try:
                converted = converter.convert(text)
                if converted != text:
                    segment["text"] = converted
                    changed = True
            except Exception:
                pass
    return changed


def _strip_inline_tags_fragment(text: str) -> str:
    text = re.sub(r"<[^>]*>", "", text)
    text = html.unescape(text)
    text = text.replace("\u200b", "").replace("\ufeff", "").replace("\u00a0", " ")
    text = re.sub(r"[ \t]+", " ", text)
    return text.strip()


def _clean_caption_payload(lines: list[str]) -> str:
    cleaned_lines: list[str] = []
    for raw_line in lines:
        line = _strip_inline_tags_fragment(raw_line)
        if not line:
            continue
        key = re.sub(r"\s+", "", line).lower()
        if cleaned_lines and re.sub(r"\s+", "", cleaned_lines[-1]).lower() == key:
            continue
        cleaned_lines.append(line)
    return " ".join(cleaned_lines).strip()


def _parse_time_token(token: str) -> float:
    value = token.strip().replace(",", ".")
    parts = value.split(":")
    try:
        if len(parts) == 3:
            return int(parts[0]) * 3600 + int(parts[1]) * 60 + float(parts[2])
        if len(parts) == 2:
            return int(parts[0]) * 60 + float(parts[1])
        return float(parts[0])
    except Exception:
        return 0.0


_TIMING_LINE = re.compile(r"^\s*(\S+)\s*-->\s*(\S+)")


def parse_vtt_text(text: str) -> list[dict[str, Any]]:
    lines = text.replace("\r\n", "\n").replace("\r", "\n").splitlines()
    segments: list[dict[str, Any]] = []
    index = 0
    while index < len(lines):
        match = _TIMING_LINE.match(lines[index])
        if not match:
            index += 1
            continue
        start = _parse_time_token(match.group(1))
        end = _parse_time_token(match.group(2))
        index += 1
        payload: list[str] = []
        while index < len(lines) and lines[index].strip():
            payload.append(lines[index])
            index += 1
        text_value = _clean_caption_payload(payload)
        if text_value:
            segments.append({
                "start": round(max(0.0, start), 3),
                "end": round(max(max(0.0, start) + 0.05, end), 3),
                "text": text_value,
            })
    return segments


def parse_srt_text(text: str) -> list[dict[str, Any]]:
    segments: list[dict[str, Any]] = []
    blocks = re.split(r"\n\s*\n", text.replace("\r\n", "\n").replace("\r", "\n"))
    for block in blocks:
        lines = [line for line in block.splitlines() if line.strip()]
        timing_index = next((idx for idx, line in enumerate(lines) if "-->" in line), None)
        if timing_index is None:
            continue
        match = _TIMING_LINE.match(lines[timing_index])
        if not match:
            continue
        payload = lines[timing_index + 1:]
        text_value = _clean_caption_payload(payload)
        if not text_value:
            continue
        start = _parse_time_token(match.group(1))
        end = _parse_time_token(match.group(2))
        segments.append({
            "start": round(max(0.0, start), 3),
            "end": round(max(max(0.0, start) + 0.05, end), 3),
            "text": text_value,
        })
    return segments


def parse_json3_text(text: str) -> list[dict[str, Any]]:
    data = json.loads(text)
    segments: list[dict[str, Any]] = []
    for event in data.get("events") or []:
        if not isinstance(event, dict):
            continue
        raw = "".join(str(seg.get("utf8") or "") for seg in (event.get("segs") or []) if isinstance(seg, dict))
        if not raw or not raw.strip():
            continue
        cleaned = _clean_caption_payload(raw.split("\n"))
        if not cleaned:
            continue
        start = float(event.get("tStartMs") or 0) / 1000.0
        duration = float(event.get("dDurationMs") or 0) / 1000.0
        end = start + max(duration, 0.05)
        segments.append({"start": round(start, 3), "end": round(end, 3), "text": cleaned})
    return segments


def parse_subtitle_file(path: Path, automatic: bool) -> tuple[list[dict[str, Any]], str, bool]:
    suffix = path.suffix.lower()
    text = path.read_text(encoding="utf-8", errors="ignore")
    if suffix == ".json3":
        return parse_json3_text(text), "json3", False
    if suffix in (".vtt", ".webvtt"):
        return parse_vtt_text(text), "vtt", automatic
    if suffix == ".srt":
        return parse_srt_text(text), "srt", False
    raise WorkerError("URL_SUBTITLE_PARSE_FAILED", f"不支持的字幕格式：{suffix or path.name}")


def _write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(temporary, path)


def _common_metadata(info: dict[str, Any], platform: str, input_url: str) -> tuple[dict[str, Any], dict[str, Any]]:
    title = str(info.get("title") or "").strip()
    author = str(info.get("uploader") or info.get("channel") or info.get("creator") or "").strip()
    video_id = str(info.get("id") or "")
    duration = info.get("duration")
    try:
        duration_value = round(float(duration), 3) if duration is not None else 0.0
    except Exception:
        duration_value = 0.0
    upload_date = str(info.get("upload_date") or "")
    published_at = None
    if re.fullmatch(r"\d{8}", upload_date):
        published_at = f"{upload_date[0:4]}-{upload_date[4:6]}-{upload_date[6:8]}"
    width = int(info.get("width") or 0) if isinstance(info.get("width"), (int, float)) else 0
    height = int(info.get("height") or 0) if isinstance(info.get("height"), (int, float)) else 0
    fps = info.get("fps")
    source = {
        "kind": "url",
        "platform": platform,
        "inputUrl": input_url,
        "url": str(info.get("webpage_url") or input_url),
        "videoId": video_id,
        "title": title or f"{platform}_{video_id or 'video'}",
        "author": author,
        "durationSeconds": duration_value,
        "publishedAt": published_at,
        "description": str(info.get("description") or "")[:6000],
        "originalLanguage": str(info.get("language") or ""),
        "transcriptKind": None,
    }
    media = {
        "duration": duration_value,
        "width": width,
        "height": height,
        "fps": round(float(fps), 3) if isinstance(fps, (int, float)) else 0.0,
        "videoCodec": str(info.get("vcodec") or "") or None,
        "audioCodec": str(info.get("acodec") or "") or None,
        "hasVideo": info.get("vcodec") != "none",
        "hasAudio": info.get("acodec") != "none",
        "format": "url",
    }
    return source, media


def _extract_douyin_id(value: str) -> str | None:
    text = str(value or "").strip()
    if re.fullmatch(r"\d{10,}", text):
        return text
    parsed = urlparse(text)
    query = parse_qs(parsed.query)
    for key in ("modal_id", "video_id", "item_id", "aweme_id"):
        if query.get(key):
            candidate = query[key][0]
            if re.fullmatch(r"\d{10,}", candidate):
                return candidate
    for pattern in (r"/share/video/(\d+)", r"/video/(\d+)", r"modal_id=(\d+)", r"(\d{10,})"):
        match = re.search(pattern, text)
        if match:
            return match.group(1)
    return None


def _douyin_headers() -> dict[str, str]:
    return {
        "User-Agent": MOBILE_UA,
        "Referer": "https://www.douyin.com/",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.7",
    }


def _resolve_douyin(input_url: str, proxy: str | None) -> dict[str, Any]:
    session = _session(proxy)
    video_id = _extract_douyin_id(input_url)
    if not video_id:
        try:
            response = session.get(input_url, headers=_douyin_headers(), timeout=30, allow_redirects=True)
        except Exception as exc:  # noqa: BLE001
            raise WorkerError("DOUYIN_FETCH_FAILED", f"无法访问抖音分享页：{_clean_error(exc)}") from exc
        if response.status_code >= 400:
            raise WorkerError("DOUYIN_FETCH_FAILED", f"抖音分享页返回 HTTP {response.status_code}，可能链接已失效或受到风控限制。")
        video_id = _extract_douyin_id(response.url) or _extract_douyin_id(response.text[:200000])
    if not video_id:
        raise WorkerError("URL_RESOLVE_FAILED", "无法从抖音链接中识别视频 ID。")

    share_url = f"https://www.iesdouyin.com/share/video/{video_id}/"
    try:
        response = session.get(share_url, headers=_douyin_headers(), timeout=30, allow_redirects=True)
    except Exception as exc:  # noqa: BLE001
        raise WorkerError("DOUYIN_FETCH_FAILED", f"无法访问抖音分享页：{_clean_error(exc)}") from exc
    if response.status_code >= 400:
        raise WorkerError("DOUYIN_FETCH_FAILED", f"抖音分享页返回 HTTP {response.status_code}，可能链接已失效或受到风控限制。")
    match = re.search(r"window\._ROUTER_DATA\s*=\s*(\{.*?\})\s*</script>", response.text, re.S)
    if not match:
        raise WorkerError("DOUYIN_FETCH_FAILED", "抖音分享页结构已变化，未找到视频数据。")
    try:
        router_data = json.loads(match.group(1))
    except Exception as exc:  # noqa: BLE001
        raise WorkerError("DOUYIN_FETCH_FAILED", f"抖音分享页数据无法解析：{_clean_error(exc)}") from exc

    item = None
    loader = router_data.get("loaderData") or {}
    for value in loader.values():
        if not isinstance(value, dict):
            continue
        candidates = value.get("videoInfoRes") if isinstance(value.get("videoInfoRes"), dict) else value
        items = candidates.get("item_list") if isinstance(candidates, dict) else None
        if items:
            item = items[0]
            break
    if not isinstance(item, dict):
        raise WorkerError("DOUYIN_FETCH_FAILED", "抖音分享页中没有可用的视频条目。")

    video = item.get("video") if isinstance(item.get("video"), dict) else {}
    play_urls = ((video.get("play_addr") or {}).get("url_list") or []) if isinstance(video.get("play_addr"), dict) else []
    url_candidates: list[str] = []
    for play_url in play_urls:
        if not isinstance(play_url, str) or not play_url:
            continue
        pieces = [play_url.replace("/playwm/", "/play/"), play_url] if "/playwm/" in play_url else [play_url]
        for piece in pieces:
            if piece not in url_candidates:
                url_candidates.append(piece)
    if not url_candidates:
        raise WorkerError("DOUYIN_FETCH_FAILED", "抖音视频没有返回可下载的播放地址。")
    desc = str(item.get("desc") or "").strip()
    first_line = next((line.strip() for line in desc.splitlines() if line.strip()), "")
    author = str((item.get("author") or {}).get("nickname") or "").strip()
    duration_ms = video.get("duration")
    try:
        duration_seconds = round(float(duration_ms) / 1000.0, 3) if duration_ms else 0.0
    except Exception:
        duration_seconds = 0.0
    created = item.get("create_time")
    published_at = None
    if isinstance(created, (int, float)) and created > 0:
        try:
            published_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(created))
        except Exception:
            published_at = None
    source = {
        "kind": "url",
        "platform": "douyin",
        "inputUrl": input_url,
        "url": share_url,
        "videoId": video_id,
        "title": first_line or f"抖音视频 {video_id}",
        "author": author,
        "durationSeconds": duration_seconds,
        "publishedAt": published_at,
        "description": desc[:6000],
        "originalLanguage": "zh",
        "transcriptKind": None,
    }
    width = int(video.get("width") or 0) if isinstance(video.get("width"), (int, float)) else 0
    height = int(video.get("height") or 0) if isinstance(video.get("height"), (int, float)) else 0
    media = {
        "duration": duration_seconds,
        "width": width,
        "height": height,
        "fps": 0.0,
        "videoCodec": None,
        "audioCodec": None,
        "hasVideo": True,
        "hasAudio": True,
        "format": "url",
    }
    return {
        "source": source,
        "media": media,
        "directMedia": {"videoUrls": url_candidates},
        "subtitleTracks": {"manual": [], "automatic": []},
    }


def cmd_resolve(args: argparse.Namespace) -> None:
    proxy = _proxy_url(args.proxy)
    platform, url = detect_platform_and_url(args.url, args.platform)
    emit({"type": "progress", "percent": 10})
    if platform == "douyin":
        data = _resolve_douyin(url, proxy)
    else:
        info = _extract_info(url, proxy, download=False)
        source, media = _common_metadata(info, platform, args.url)
        manual, automatic = _subtitle_kinds(info)
        data = {
            "source": source,
            "media": media,
            "subtitleTracks": {
                "manual": sorted(manual.keys())[:120],
                "automatic": sorted(automatic.keys())[:120],
            },
            "directMedia": None,
        }
    _write_json(Path(args.output), data)
    emit({
        "type": "done",
        "platform": platform,
        "title": data["source"].get("title"),
        "duration": data["media"].get("duration"),
        "subtitles": {"manual": len(data["subtitleTracks"]["manual"]), "automatic": len(data["subtitleTracks"]["automatic"])},
    })


def _download_subtitle_file(url: str, proxy: str | None, code: str, automatic: bool, subs_dir: Path) -> Path | None:
    subs_dir.mkdir(parents=True, exist_ok=True)
    for existing in subs_dir.iterdir():
        if existing.is_file():
            existing.unlink()
    options = _ydl_base(proxy)
    options.update({
        "skip_download": True,
        "writesubtitles": not automatic,
        "writeautomaticsub": automatic,
        "subtitleslangs": [code],
        "subtitlesformat": "json3/vtt/srt",
        "outtmpl": {"default": str(subs_dir / "sub.%(ext)s")},
    })
    yt_dlp = _ytdlp_module()
    try:
        with yt_dlp.YoutubeDL(options) as ydl:
            ydl.extract_info(url, download=True)
    except Exception as exc:  # noqa: BLE001
        raise WorkerError("URL_SUBTITLE_FETCH_FAILED", _clean_error(exc)) from exc
    files = [path for path in subs_dir.iterdir() if path.is_file() and path.suffix.lower() in (".json3", ".vtt", ".srt")]
    if not files:
        return None
    files.sort(key=lambda path: (0 if path.suffix.lower() == ".json3" else 1, path.stat().st_size * -1))
    return files[0]


def cmd_subtitles(args: argparse.Namespace) -> None:
    output = Path(args.output)
    work_dir = Path(args.workdir)
    work_dir.mkdir(parents=True, exist_ok=True)
    proxy = _proxy_url(args.proxy)
    try:
        platform, url = detect_platform_and_url(args.url, args.platform)
        if platform == "douyin":
            result = {
                "available": False, "reason": "platform-has-no-subtitle-track", "kind": None,
                "language": None, "format": None, "segments": [], "rolling": False,
                "dropTiny": False, "t2sApplied": False, "manualLanguages": [],
                "autoLanguages": [], "message": "抖音分享页不提供可用字幕，使用本地 ASR 兜底。",
            }
            _write_json(output, result)
            emit({"type": "done", "available": False, "reason": result["reason"]})
            return

        emit({"type": "progress", "percent": 15})
        info = _extract_info(url, proxy, download=False)
        manual, automatic = _subtitle_kinds(info)
        manual_codes = sorted(manual.keys())
        auto_codes = sorted(automatic.keys())
        preferences = _desired_subtitle_preferences(args.language, info.get("language"))
        manual_choice = _choose_track(manual_codes, preferences)
        auto_choice = _choose_track(auto_codes, preferences)
        kind = "manual" if manual_choice else "automatic" if auto_choice else None
        chosen_code = manual_choice or auto_choice
        base_result: dict[str, Any] = {
            "available": False, "reason": "no-subtitles", "kind": kind, "language": None,
            "format": None, "segments": [], "rolling": False, "dropTiny": False,
            "t2sApplied": False, "manualLanguages": manual_codes, "autoLanguages": auto_codes,
            "message": "",
        }
        if not chosen_code:
            base_result["reason"] = "no-matching-subtitle-track"
            base_result["message"] = "没有匹配当前语言的平台字幕。"
            _write_json(output, base_result)
            emit({"type": "done", "available": False, "reason": base_result["reason"], "manual": len(manual_codes), "auto": len(auto_codes)})
            return

        emit({"type": "progress", "percent": 35})
        subs_dir = work_dir / "subtitles"
        try:
            subtitle_file = _download_subtitle_file(url, proxy, chosen_code, kind == "automatic", subs_dir)
        except WorkerError as exc:
            base_result.update({"reason": "subtitle-download-failed", "message": exc.message, "kind": kind, "language": chosen_code})
            _write_json(output, base_result)
            emit({"type": "done", "available": False, "reason": base_result["reason"], "message": exc.message})
            return
        if subtitle_file is None:
            base_result.update({"reason": "subtitle-download-empty", "message": "yt-dlp 没有生成本地字幕文件。", "kind": kind, "language": chosen_code})
            _write_json(output, base_result)
            emit({"type": "done", "available": False, "reason": base_result["reason"]})
            return
        emit({"type": "progress", "percent": 80})
        try:
            segments, subtitle_format, rolling = parse_subtitle_file(subtitle_file, automatic=kind == "automatic")
        except Exception as exc:  # noqa: BLE001
            base_result.update({"reason": "subtitle-parse-failed", "message": _clean_error(exc), "kind": kind, "language": chosen_code})
            _write_json(output, base_result)
            emit({"type": "done", "available": False, "reason": base_result["reason"], "message": base_result["message"]})
            return
        language_base = _normalise_track_language(chosen_code)
        t2s_applied = _convert_t2s(segments) if language_base in ("zh", "yue") else False
        segments.sort(key=lambda item: (item.get("start", 0), item.get("end", 0)))
        if not segments:
            base_result.update({"reason": "subtitle-empty", "message": "字幕文件里没有可用的台词。", "kind": kind, "language": chosen_code, "format": subtitle_format})
            _write_json(output, base_result)
            emit({"type": "done", "available": False, "reason": base_result["reason"]})
            return
        result = {
            **base_result,
            "available": True, "reason": None, "kind": kind, "language": chosen_code,
            "format": subtitle_format, "segments": segments, "rolling": bool(rolling),
            "dropTiny": bool(rolling), "t2sApplied": t2s_applied, "sourceFile": subtitle_file.name,
            "message": "",
        }
        _write_json(output, result)
        emit({
            "type": "progress", "percent": 100,
        })
        emit({
            "type": "done", "available": True, "kind": kind, "language": chosen_code,
            "format": subtitle_format, "count": len(segments), "rolling": bool(rolling),
            "dropTiny": bool(rolling), "t2sApplied": t2s_applied,
        })
    except WorkerError as exc:
        result = {
            "available": False, "reason": "subtitle-command-failed", "kind": None,
            "language": None, "format": None, "segments": [], "rolling": False,
            "dropTiny": False, "t2sApplied": False, "manualLanguages": [],
            "autoLanguages": [], "message": exc.message, "errorCode": exc.code,
        }
        _write_json(output, result)
        emit({"type": "done", "available": False, "reason": result["reason"], "message": exc.message, "errorCode": exc.code})


class _ProgressReporter:
    def __init__(self, prefix: str = "") -> None:
        self.last = 0.0
        self.prefix = prefix

    def __call__(self, data: dict[str, Any]) -> None:
        if data.get("status") != "downloading":
            return
        now = time.monotonic()
        downloaded = int(data.get("downloaded_bytes") or 0)
        total = data.get("total_bytes") or data.get("total_bytes_estimate") or 0
        total = int(total) if total else 0
        if now - self.last < 0.3:
            return
        self.last = now
        percent = min(99.0, downloaded * 100.0 / total) if total else 0.0
        emit({"type": "progress", "percent": round(percent, 2), "downloadedBytes": downloaded, "totalBytes": total})


def _download_douyin(meta: dict[str, Any], work_dir: Path, proxy: str | None) -> Path:
    direct = meta.get("directMedia") if isinstance(meta.get("directMedia"), dict) else {}
    urls = [url for url in (direct.get("videoUrls") or []) if isinstance(url, str) and url]
    if not urls:
        raise WorkerError("URL_DOWNLOAD_FAILED", "元数据中没有可下载的抖音视频地址。")
    session = _session(proxy)
    destination = work_dir / "media.mp4"
    temporary = destination.with_name(destination.name + ".part")
    errors: list[str] = []
    for candidate in urls[:4]:
        try:
            with session.get(candidate, headers={**_douyin_headers(), "Accept": "*/*"}, stream=True, timeout=60, allow_redirects=True) as response:
                response.raise_for_status()
                content_type = (response.headers.get("content-type") or "").lower()
                if content_type and "video" not in content_type and "octet-stream" not in content_type:
                    raise WorkerError("URL_DOWNLOAD_FAILED", f"返回内容不是视频（{content_type}）。")
                total = int(response.headers.get("content-length") or 0)
                got = 0
                last = 0.0
                with temporary.open("wb") as handle:
                    for chunk in response.iter_content(chunk_size=1024 * 1024):
                        if not chunk:
                            continue
                        handle.write(chunk)
                        got += len(chunk)
                        now = time.monotonic()
                        if now - last >= 0.3:
                            last = now
                            emit({"type": "progress", "percent": round(min(99.0, got * 100 / total), 2) if total else 0, "downloadedBytes": got, "totalBytes": total})
            if temporary.stat().st_size <= 0:
                raise WorkerError("URL_DOWNLOAD_FAILED", "下载到的视频为空。")
            os.replace(temporary, destination)
            return destination
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{candidate.split('?')[0]}: {_clean_error(exc)}")
            try:
                temporary.unlink(missing_ok=True)
            except Exception:
                pass
    raise WorkerError("URL_DOWNLOAD_FAILED", "抖音视频下载失败：" + " | ".join(errors[-2:]))


def _download_with_ytdlp(url: str, platform: str, kind: str, proxy: str | None, work_dir: Path) -> Path:
    format_selector = "bestaudio/best" if kind == "audio" else "bv*[height<=1080]/b[height<=1080]/b"
    prefix = "audio" if kind == "audio" else "video"
    output_template = str(work_dir / f"{prefix}.%(ext)s")
    options = _ydl_base(proxy)
    options.update({
        "skip_download": False,
        "format": format_selector,
        "outtmpl": {"default": output_template},
        "progress_hooks": [_ProgressReporter(kind)],
    })
    yt_dlp = _ytdlp_module()
    try:
        with yt_dlp.YoutubeDL(options) as ydl:
            ydl.extract_info(url, download=True)
    except Exception as exc:  # noqa: BLE001
        raise WorkerError("URL_DOWNLOAD_FAILED", _clean_error(exc)) from exc
    files = [path for path in work_dir.iterdir() if path.is_file() and path.name.startswith(prefix + ".") and not path.name.endswith((".part", ".ytdl"))]
    if not files:
        raise WorkerError("URL_DOWNLOAD_FAILED", "yt-dlp 没有生成本地音视频文件。")
    files.sort(key=lambda path: path.stat().st_size, reverse=True)
    return files[0]


def cmd_download(args: argparse.Namespace) -> None:
    proxy = _proxy_url(args.proxy)
    work_dir = Path(args.workdir)
    work_dir.mkdir(parents=True, exist_ok=True)
    platform, url = detect_platform_and_url(args.url, args.platform)
    if args.kind == "douyin":
        if not args.meta:
            raise WorkerError("URL_DOWNLOAD_FAILED", "缺少抖音视频元数据。")
        meta = json.loads(Path(args.meta).read_text(encoding="utf-8"))
        path = _download_douyin(meta, work_dir, proxy)
    else:
        path = _download_with_ytdlp(url, platform, args.kind, proxy, work_dir)
    emit({"type": "progress", "percent": 100, "downloadedBytes": path.stat().st_size, "totalBytes": path.stat().st_size})
    emit({"type": "done", "file": path.name, "bytes": path.stat().st_size, "kind": args.kind})


def main() -> int:
    parser = argparse.ArgumentParser(prog="video-to-text url worker")
    sub = parser.add_subparsers(dest="command", required=True)

    resolve = sub.add_parser("resolve")
    resolve.add_argument("--url", required=True)
    resolve.add_argument("--platform", default="auto")
    resolve.add_argument("--output", required=True)
    resolve.add_argument("--proxy", default="")
    resolve.set_defaults(handler=cmd_resolve)

    subtitles = sub.add_parser("subtitles")
    subtitles.add_argument("--url", required=True)
    subtitles.add_argument("--platform", default="auto")
    subtitles.add_argument("--language", default="auto")
    subtitles.add_argument("--workdir", required=True)
    subtitles.add_argument("--output", required=True)
    subtitles.add_argument("--proxy", default="")
    subtitles.set_defaults(handler=cmd_subtitles)

    download = sub.add_parser("download")
    download.add_argument("--url", required=True)
    download.add_argument("--platform", default="auto")
    download.add_argument("--kind", choices=("audio", "video", "douyin"), required=True)
    download.add_argument("--workdir", required=True)
    download.add_argument("--meta", default="")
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
        emit({"type": "error", "code": "URL_WORKER_FAILED", "message": f"{type(exc).__name__}: {exc}"})
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
