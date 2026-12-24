"""Optional native Apple VideoToolbox support through the installed FFmpeg.

No extra binaries or dependency installation. Test an actual compression and
decompression session, and only change compatible application-owned commands.
"""
from dataclasses import dataclass
from functools import lru_cache
import os
from pathlib import Path
import subprocess
import sys
import threading
from datetime import datetime, timezone


@dataclass(frozen=True)
class Capabilities:
    encode: str = ""  # quality (constant quality) or bitrate
    decode: bool = False
    reason: str = "Software (FFmpeg)"


def note(message):
    print(f"{datetime.now(timezone.utc).isoformat(timespec='seconds')} [VIDEO ] {message}", flush=True)


def disabled():
    return os.getenv("QBRIQ_VIDEO_ACCEL", "auto").strip().lower() in ("software", "off", "0")


def _try(args, data=None):
    try:
        result = subprocess.run(
            ["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", *args],
            input=data, capture_output=True, timeout=6, check=True,
        )
        return result.stdout
    except (OSError, subprocess.SubprocessError):
        return b""


def encoder_options(mode, crf):
    """CRF is not a VideoToolbox option. Use high quality or conservative bitrate.

    The H.264 output remains 8-bit 4:2:0; no frame reordering for segment joins.
    """
    rate = ["-q:v", "82" if crf <= 16 else "75"] if mode == "quality" else [
        "-b:v", "16M" if crf <= 16 else "10M"]
    return ["-c:v", "h264_videotoolbox", "-allow_sw", "0", "-profile:v", "high",
            "-bf", "0", *rate]


_probe_lock = threading.Lock()


@lru_cache(maxsize=1)
def _probe():
    note("Checking installed FFmpeg VideoToolbox codec sessions")
    sample = ["-f", "lavfi", "-i", "testsrc2=size=128x128:rate=24",
              "-frames:v", "3", "-pix_fmt", "yuv420p"]
    tail = ["-f", "h264", "pipe:1"]
    mode = ""
    stream = b""
    for candidate in ("quality", "bitrate"):
        stream = _try([*sample, *encoder_options(candidate, 18), *tail])
        if stream:
            mode = candidate
            break
    # Decode can be useful even on a machine which has no H.264 encoder.
    if not stream:
        stream = _try([*sample, "-c:v", "libx264", "-bf", "0", *tail])
    decoded = _try(["-hwaccel", "videotoolbox", "-f", "h264", "-i", "pipe:0",
                    "-frames:v", "3", "-pix_fmt", "yuv420p", "-f", "rawvideo", "pipe:1"], stream) if stream else b""
    decode = len(decoded) == 128 * 128 * 3 // 2 * 3
    caps = Capabilities(mode, decode, "VideoToolbox" if mode or decode else "Software (VideoToolbox probe unavailable)")
    note(description(caps))
    return caps


def capabilities():
    if disabled():
        return Capabilities(reason="Software (disabled by configuration)")
    if sys.platform != "darwin":
        return Capabilities()
    # Avoid parallel probes on the first threaded request.
    with _probe_lock:
        return _probe()


def description(caps=None):
    caps = caps or capabilities()
    if not caps.encode and not caps.decode:
        return caps.reason
    return ("VideoToolbox · " + ("H.264 hardware encode" if caps.encode else "software encode")
            + " · " + ("hardware decode available" if caps.decode else "software decode"))


_status_lock = threading.Lock()
_status_started = False


def status():
    # /api/me must remain responsive even with a busy/unavailable media engine.
    # The first real video operation can wait for the same bounded probe.
    global _status_started
    if sys.platform == "darwin" and not disabled() and not _probe.cache_info().currsize:
        with _status_lock:
            if not _status_started:
                _status_started = True
                threading.Thread(target=capabilities, daemon=True, name="videotoolbox-probe").start()
        if not _probe.cache_info().currsize:
            return {"encode": False, "decode": False, "qualityMode": None,
                    "label": "VideoToolbox · checking hardware", "fallback": "Automatic software fallback"}
    caps = capabilities()
    return {"encode": bool(caps.encode), "decode": caps.decode, "qualityMode": caps.encode or None,
            "label": description(caps), "fallback": "Automatic software fallback" if caps.encode or caps.decode else ""}


VIDEO_SUFFIXES = {".mp4", ".mov", ".m4v", ".mkv", ".webm", ".avi"}


@dataclass(frozen=True)
class Command:
    args: list
    encode: bool = False
    decode: bool = False


def _decode_inputs(args):
    # No decode is needed for stream-copy muxing, audio-only extraction, or
    # intentionally damaged MPEG-4 VOP streams used in Datamosh.
    if "-vn" in args or any(args[i] in ("-c:v", "-codec:v", "-vcodec") and args[i+1] == "copy"
                            for i in range(len(args)-1)):
        return []
    result = []
    begin = 0
    for i in range(len(args)-1):
        if args[i] != "-i":
            continue
        before = args[begin:i]
        path = args[i+1]
        fmt = next((before[j+1] for j in range(len(before)-2, -1, -1) if before[j] == "-f"), None)
        if (fmt == "concat" or (fmt is None and Path(path).suffix.lower() in VIDEO_SUFFIXES
                                and "://" not in path and not path.startswith("pipe:"))):
            result.append(i)
        begin = i+2
    return result


def _encoder(args):
    # Only our normal lossy H.264 profile. In particular, never change lossless
    # tests, MPEG-4 datamoshing, streams being copied, or resumable Annex-B bursts.
    positions = [i for i in range(len(args)-1) if args[i] == "-c:v" and args[i+1] == "libx264"]
    if len(positions) != 1 or any(args[i:i+2] == ["-f", "h264"] for i in range(len(args)-1)):
        return None
    i = positions[0]
    crfs = [j for j in range(i+2, len(args)-1) if args[j] == "-crf"]
    presets = [j for j in range(i+2, len(args)-1) if args[j] == "-preset"]
    if not crfs or len(presets) != 1 or args[presets[0]+1] != "veryfast":
        return None
    try:
        crf = int(args[crfs[-1]+1])
    except ValueError:
        return None
    if not 15 <= crf <= 18:
        return None
    return i, crf, set(crfs + presets)


def command(args, *, encode=True, decode=True):
    original = list(args)
    tokens = list(map(str, original))
    if not tokens or Path(tokens[0]).name != "ffmpeg" or disabled() or sys.platform != "darwin":
        return Command(original)
    enc = _encoder(tokens) if encode else None
    inputs = _decode_inputs(tokens) if decode else []
    if not enc and not inputs:
        return Command(original)
    caps = capabilities()
    enc = enc if caps.encode else None
    inputs = set(inputs if caps.decode else [])
    out = []
    remove = {k for j in enc[2] for k in (j, j+1)} if enc else set()
    for i, arg in enumerate(original):
        if i in inputs:
            out.extend(["-hwaccel", "videotoolbox"])
        if enc and i == enc[0]:
            out.extend(encoder_options(caps.encode, enc[1]))
            continue
        if (enc and i == enc[0]+1) or i in remove:
            continue
        out.append(arg)
    return Command(out, bool(enc), bool(inputs))
