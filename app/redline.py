"""Reference REDLINE optical renderer; streams decoded frames through a bounded C++ reel."""
import shutil
import subprocess
import time
from pathlib import Path

import media

SOURCE = Path(__file__).with_name("redline_core.txt")


def compile_core(folder):
    compiler = shutil.which("c++") or shutil.which("g++") or shutil.which("clang++")
    if not compiler:
        raise media.MediaError("REDLINE / temporal slit-scan requires a C++17 compiler. "
                               "On macOS install Command Line Tools (xcode-select --install).")
    binary = folder / "redline-core"
    try:
        subprocess.run([compiler, "-std=c++17", "-O3", "-x", "c++", str(SOURCE), "-o", str(binary)],
                       capture_output=True, check=True, timeout=90)
    except (OSError, subprocess.SubprocessError) as exc:
        raise media.MediaError("Could not compile the local REDLINE reference renderer. Check C++17 support.") from exc
    return binary


def analyse(binary, music, count, folder):
    pcm = folder / "redline.f32"
    features = folder / "redline-features.txt"
    media.ff("-i", music, "-vn", "-ac", 2, "-ar", 48000, "-f", "f32le", pcm)
    try:
        media.run([binary, "analyse", pcm, str(count), features], 120)
    finally:
        pcm.unlink(missing_ok=True)
    return features


def render_args(binary, style, size, count, start, shot, features):
    reference = style["engine"] == "redline" or style["grade"] == "redline"
    grade = reference and style["grade"] in ("redline", "matrix", "cyberpunk")
    return [str(binary), "render", str(size[0]), str(size[1]), str(count), str(start),
            str((style["seed"] ^ ((shot+1)*0x9e3779b9)) & 0xffffffff),
            str(style["strength"]/100), style["scan"], str(style["scanDepth"]),
            str(style["scanRate"]/100), str(int(reference)), str(int(grade)),
            str(int(style["colour"])), "0", "0",
            str(int(style["glitch"])), str(features)]


def pipeline(decode, effect, encode, folder, timeout):
    return media.accelerated_pipeline(_pipeline, decode, effect, encode, folder, timeout)


def _pipeline(decode, effect, encode, folder, timeout):
    """Bounded three-process pipe, no shell, no raw video written to disk.

    Stderr goes to job-local files instead of backpressure-prone pipes.
    Every child is reaped on failure or timeout.
    """
    processes = []
    deadline = time.monotonic() + timeout
    try:
        with (folder / "decode.log").open("wb") as dlog, (folder / "redline.log").open("wb") as rlog, (folder / "encode.log").open("wb") as elog:
            decoder = subprocess.Popen([str(x) for x in decode], cwd=folder, stdin=subprocess.DEVNULL,
                                       stdout=subprocess.PIPE, stderr=dlog)
            processes.append(decoder)
            try:
                renderer = subprocess.Popen([str(x) for x in effect], cwd=folder, stdin=decoder.stdout,
                                            stdout=subprocess.PIPE, stderr=rlog)
                processes.append(renderer)
            finally:
                decoder.stdout.close()
            try:
                encoder = subprocess.Popen([str(x) for x in encode], cwd=folder, stdin=renderer.stdout,
                                           stdout=subprocess.DEVNULL, stderr=elog)
                processes.append(encoder)
            finally:
                renderer.stdout.close()
            for child in reversed(processes):
                child.wait(timeout=max(.1, deadline-time.monotonic()))
            if any(child.returncode for child in processes):
                # No arbitrary path/prompt from upstream stderr reaches the UI.
                for name in ("decode.log","redline.log","encode.log"):
                    detail=(folder/name).read_text(errors="replace").lower()
                    if "no space left on device" in detail or "disk quota exceeded" in detail:
                        raise media.MediaError("Physical disk or filesystem quota exhausted while processing REDLINE media.")
                raise media.MediaError("REDLINE reference render failed while decoding, processing or encoding. "
                                       "Check source media, disk space and FFmpeg.")
    except subprocess.TimeoutExpired as exc:
        raise media.MediaError("REDLINE reference render timed out. Try a shorter range or 720p.") from exc
    except OSError as exc:
        if getattr(exc, "errno", None) in (28, 69, 122):
            raise media.MediaError("Physical disk or filesystem quota exhausted while processing REDLINE media.") from exc
        raise media.MediaError("REDLINE reference render could not finish. Check disk space and source media.") from exc
    finally:
        for child in processes:
            if child.poll() is None:
                child.kill()
        for child in processes:
            child.wait()
