"""Local media ingest and render. Only raw uploads go through the restricted demuxers."""

import array
from contextvars import ContextVar
from functools import wraps
import json
import math
from pathlib import Path
import subprocess
import sys
import tempfile

import video_accel

SIZES = {
    "16:9": (1280, 720),
    "9:16": (720, 1280),
    "4:3": (960, 720),
    "3:4": (720, 960),
    "1:1": (720, 720),
    "21:9": (1680, 720),
}
FORMATS = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,wav,flac,ogg,aac,aiff,image2,jpeg_pipe,png_pipe,webp_pipe,gif"
EXT = {
    "jpg": "image",
    "jpeg": "image",
    "png": "image",
    "webp": "image",
    "gif": "image",
    "mov": "video",
    "mp4": "video",
    "webm": "video",
    "m4v": "video",
    "mkv": "video",
    "wav": "audio",
    "mp3": "audio",
    "m4a": "audio",
    "ogg": "audio",
    "flac": "audio",
    "aac": "audio",
    "aif": "audio",
    "aiff": "audio",
    "oga": "audio",
}
LIMITS = {"image": 24, "audio": 128, "video": 250}


class MediaError(ValueError):
    pass


def run(args, timeout=240, cwd=None):
    try:
        return subprocess.run(
            [str(x) for x in args], capture_output=True, check=True, timeout=timeout, cwd=cwd
        ).stdout
    except FileNotFoundError as exc:
        raise MediaError("FFmpeg and ffprobe are required.") from exc
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
        stderr = exc.stderr or b""
        if isinstance(stderr, bytes):
            stderr = stderr.decode("utf-8", "replace")
        if any(message in stderr.lower() for message in ("no space left on device", "disk quota exceeded")):
            raise MediaError("Physical disk or filesystem quota exhausted while processing media.") from exc
        if isinstance(exc, subprocess.TimeoutExpired):
            raise MediaError(f"Media processing timed out after {timeout} seconds.") from exc
        raise MediaError(
            "Could not process this media. Check its format, length and file size."
        ) from exc


def source(path):
    return ["-protocol_whitelist", "file,pipe", "-format_whitelist", FORMATS, "-i", path]


def probe(path):
    raw = run(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "stream=codec_type,width,height,duration,avg_frame_rate:stream_disposition=attached_pic:stream_side_data=rotation:format=duration",
            "-of",
            "json",
            *source(path),
        ],
        20,
    )
    info = json.loads(raw)
    streams = [s for s in info.get("streams", []) if not s.get("disposition", {}).get("attached_pic")]
    v = next((s for s in streams if s.get("codec_type") == "video"), {})
    a = any(s.get("codec_type") == "audio" for s in streams)
    try:
        d = float(v.get("duration") or info.get("format", {}).get("duration") or 0)
    except ValueError:
        d = 0
    if not math.isfinite(d) or v.get("width", 0) * v.get("height", 0) > 36000000:
        raise MediaError("Media is too large or has an invalid duration.")
    return v, a, d


def last_visible_frame(src, end, dest):
    """Extract the decoded frame immediately BEFORE the exclusive source out point.
    Use real presentation timestamps, not the project/export's 24 fps cadence.
    """
    meta = json.loads(run(["ffprobe","-v","error","-show_entries","format=start_time",
                           "-of","json",*source(src)],20))
    try:
        origin=float(meta.get("format",{}).get("start_time",0))
    except (ValueError,TypeError):
        origin=0.0
    if not math.isfinite(origin):
        origin=0.0
    target=origin+end
    # Start near the out point and permit decoder look-ahead for reordered frames.
    # Seeking lands at an earlier keyframe; compare actual PTS after decoding.
    for seconds in (1,5,30):
        first=max(origin,target-seconds)
        data=json.loads(run(["ffprobe","-v","error","-select_streams","v:0",
            "-read_intervals",f"{first:.6f}%{target+2:.6f}","-show_frames",
            "-show_entries","frame=best_effort_timestamp_time","-of","json",*source(src)],60))
        times=[]
        for frame in data.get("frames",[]):
            try:
                pts=float(frame["best_effort_timestamp_time"])
                if math.isfinite(pts) and pts < target-0.0000001:
                    times.append(pts)
            except (KeyError,ValueError,TypeError):
                continue
        if times:
            actual=max(times)
            # Keep source timestamps for the selection; don't round to 24 fps.
            ff("-ss",f"{max(0,actual-origin-.25):.6f}","-copyts",*source(src),
               "-map","0:v:0","-vf",f"select=gte(t\\,{actual-.000001:.6f})",
               "-frames:v","1","-fps_mode","vfr",dest,timeout=90)
            if not dest.is_file() or dest.stat().st_size==0:
                raise MediaError("Could not decode the final visible frame.")
            return round(max(0,actual-origin),6)
    raise MediaError("No decoded video frame exists before the clip's out point.")


class RetryVideoSoftware(MediaError):
    """Retry an entire segment group without hardware encoding."""


# No mixed hardware/software H.264 fragments in one stream-copy assembly.
# A ContextVar keeps independent HTTP requests/jobs isolated.
_video_group = ContextVar("video_group", default=None)


def consistent_video(fn):
    @wraps(fn)
    def wrapped(*args, **kwargs):
        if _video_group.get() is not None:
            return fn(*args, **kwargs)
        group = {"software": False, "hardware": False, "software_decode": False}
        token = _video_group.set(group)
        try:
            try:
                return fn(*args, **kwargs)
            except RetryVideoSoftware:
                group.update(software=True, hardware=False, software_decode=False)
                video_accel.note(f"{fn.__name__} · restarting with software H.264 to keep every segment compatible")
                return fn(*args, **kwargs)
        finally:
            _video_group.reset(token)
    return wrapped


def _can_retry(exc):
    # Disk exhaustion and time limits should not start another expensive run.
    detail = str(exc).lower()
    return not any(term in detail for term in ("physical disk", "quota exhausted", "no space left", "timed out", "timeout"))


def _with_video_accel(commands, execute):
    group = _video_group.get()
    allow_encode = not (group and group["software"])
    allow_decode = not (group and group["software_decode"])
    planned = [video_accel.command(c, encode=allow_encode, decode=allow_decode) for c in commands]
    attempts_encode = any(p.encode for p in planned)
    attempts_decode = any(p.decode for p in planned)
    if not attempts_encode and not attempts_decode:
        return execute(commands)
    try:
        result = execute([p.args for p in planned])
    except MediaError as exc:
        if not _can_retry(exc):
            raise
        if attempts_decode:
            # A codec/size unsupported by the hardware decoder must not force
            # the entire render onto the CPU. Keep the selected encoder first.
            video_accel.note("VideoToolbox decode attempt failed · retrying with software decode")
            if group:
                group["software_decode"] = True
            planned = [video_accel.command(c, encode=allow_encode, decode=False) for c in commands]
            try:
                result = execute([p.args for p in planned])
            except MediaError as encode_error:
                if not attempts_encode or not _can_retry(encode_error):
                    raise
                if group:
                    raise RetryVideoSoftware("VideoToolbox H.264 encode failed") from encode_error
                video_accel.note("VideoToolbox encode attempt failed · retrying with software H.264")
                return execute(commands)
        elif attempts_encode:
            if group:
                raise RetryVideoSoftware("VideoToolbox H.264 encode failed") from exc
            video_accel.note("VideoToolbox encode attempt failed · retrying with software H.264")
            return execute(commands)
        else:
            raise
    if attempts_encode and group:
        group["hardware"] = True
    return result


def accelerated_pipeline(execute, decode, effect, encode, *args, **kwargs):
    """Retry a bounded, reaped pipeline from the beginning, never a partial stream."""
    return _with_video_accel([decode, encode],
                             lambda commands: execute(commands[0], effect, commands[1], *args, **kwargs))


def ff(*args, timeout=240, cwd=None):
    command = ["ffmpeg", "-nostdin", "-y", "-hide_banner", "-loglevel", "error",
               "-filter_threads", "2", "-threads", "2", *args]
    return _with_video_accel([command], lambda commands: run(commands[0], timeout, cwd=cwd))


def validate_video_parts(folder, parts):
    """Some VideoToolbox versions produce different AVC parameter sets between
    sessions. Never publish a joined track with differing stream descriptions.
    Check actual frame counts too; the software renderer remains the fallback.
    """
    group = _video_group.get()
    if not group or not group["hardware"]:
        return
    first = None
    for name, expected_frames in parts:
        try:
            raw = run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_data",
                       "-show_entries", "stream=codec_name,width,height,pix_fmt,time_base,extradata,nb_frames",
                       "-of", "json", folder / name], 20)
            stream = json.loads(raw)["streams"][0]
            frames = int(stream.pop("nb_frames"))
            if frames != expected_frames or not stream.get("extradata") or (first is not None and stream != first):
                raise ValueError("Inconsistent encoded segments")
            first = stream
        except (MediaError, ValueError, KeyError, IndexError, TypeError) as exc:
            if isinstance(exc, MediaError) and not _can_retry(exc):
                raise
            raise RetryVideoSoftware("VideoToolbox segment parameters or frame count differ") from exc


def fit(ratio, dimensions=None, pixel_format="yuv420p", framing="contain"):
    w, h = dimensions or SIZES[ratio]
    if framing == "cover":
        # Crop excess source area before scaling: avoids huge intermediates for
        # panoramic images. A second centered crop removes rounding overshoot.
        return (
            f"crop=w='min(iw,max(2,ih*{w}/{h}))':h='min(ih,max(2,iw*{h}/{w}))':exact=1,"
            f"scale={w}:{h}:force_original_aspect_ratio=increase:force_divisible_by=2,"
            f"crop={w}:{h}:(iw-ow)/2:(ih-oh)/2,setsar=1,fps=24,format={pixel_format}"
        )
    return (
        f"scale={w}:{h}:force_original_aspect_ratio=decrease:force_divisible_by=2,"
        f"pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24,format={pixel_format}"
    )


CODEC = [
    "-c:v",
    "libx264",
    "-threads",
    "3",
    "-preset",
    "veryfast",
    "-crf",
    "18",
    "-pix_fmt",
    "yuv420p",
]
AAC = ["-c:a", "aac", "-ar", "48000", "-ac", "2", "-b:a", "192k"]
CLEAN = ["-map_metadata", "-1", "-map_chapters", "-1", "-sn", "-dn"]


def waveform(path):
    raw = ff("-i", path, "-vn", "-ac", "1", "-ar", "4000", "-f", "s16le", "pipe:1")
    samples = array.array("h", raw)
    if sys.byteorder == "big":
        samples.byteswap()
    size = max(1, len(samples) // 1000)
    peaks = [max(map(abs, samples[i : i + size])) for i in range(0, len(samples), size)]
    peak = max([1, *peaks])
    return [int(100 * (x / peak) ** 0.64) for x in peaks]


def ingest(path, kind, folder, ident, ratio, native=False, progress=lambda stage: None, silent=False):
    """Never serve original untrusted files. Re-encode to browser-friendly formats."""
    progress("Inspecting media format and duration")
    v, a, d = probe(path)
    if kind == "video" and not v and a and not silent:
        kind = "audio"
    if (kind == "audio" and not a) or (kind != "audio" and not v):
        raise MediaError("File contents do not match this media type.")
    if kind == "video" and not native and d > 300.1:
        raise MediaError("Trim video uploads to 5 minutes or less.")
    ext = {"image": "jpg", "video": "mp4", "audio": "mp3"}[kind]
    if kind == "audio" and path.suffix.lower() == ".wav":
        ext = "wav"
    dest = folder / f"{ident}.{ext}"
    thumb = folder / f"{ident}.thumb.jpg"
    try:
        progress("Converting media to browser-compatible format")
        if kind == "image":
            ff(
                *source(path),
                *CLEAN,
                "-vf",
                "scale='min(2560,iw)':'min(2560,ih)':force_original_aspect_ratio=decrease",
                "-frames:v",
                "1",
                "-q:v",
                "2",
                dest,
            )
        elif kind == "video":
            if native:  # keep the MP4 downloaded from Meta or built by our exporter
                path.replace(dest)
            else:
                progress("Converting video · " + video_accel.description())
                w, h = v["width"], v["height"]
                if any(abs(x.get("rotation", 0)) % 180 == 90 for x in v.get("side_data_list", [])):
                    w, h = h, w
                ratio = min(
                    SIZES, key=lambda key: abs(math.log((w / h) / (SIZES[key][0] / SIZES[key][1])))
                )
                ff(
                    *source(path),
                    *CLEAN,
                    "-t",
                    "300",
                    "-map",
                    "0:V:0",
                    *(["-an"] if silent else ["-map", "0:a:0?"]),
                    "-vf",
                    fit(ratio),
                    *CODEC,
                    *([] if silent else AAC),
                    "-movflags",
                    "+faststart",
                    dest,
                    timeout=420,
                )
        else:
            if ext == "wav":
                audio = ["-c:a", "pcm_s16le", "-ar", "48000", "-ac", "2"]
            elif path.suffix.lower() == ".mp3":
                audio = ["-c:a", "copy"]
            else:
                audio = ["-c:a", "libmp3lame", "-b:a", "256k", "-ar", "48000", "-ac", "2"]
            # Rebuild timestamps from decoded samples for re-encoded audio. Raw AAC
            # demuxer timestamps can drift with bitrate or malformed timing metadata.
            timing = [] if "copy" in audio else ["-af", "asetpts=N/SR/TB"]
            ff(*source(path), *CLEAN, "-vn", "-map", "0:a:0", *timing,
               "-t", "1201", *audio, dest, timeout=420)
        progress("Validating converted media")
        video, sound, duration = probe(dest)
        # Raw AAC duration estimates can be wrong for variable bitrate audio.
        # Validate the converted stream, with a bounded one-second overflow sentinel.
        if kind == "audio" and duration > 1200.1:
            raise MediaError(f"Audio uploads can be up to 20 minutes (v0.2.104: converted duration {duration:.3f}s; input estimate {d:.3f}s).")
        if kind != "image" and duration < 0.08:
            raise MediaError("This recording is empty.")
        if kind != "audio":
            progress("Generating thumbnail")
            ff(
                "-i",
                dest,
                "-vf",
                "scale=400:300:force_original_aspect_ratio=decrease",
                "-frames:v",
                "1",
                "-q:v",
                "3",
                thumb,
            )
        progress("Generating waveform" if kind == "audio" else "Finalising media")
        return dict(
            id=ident,
            kind=kind,
            file=dest.name,
            duration=round(duration, 3) if kind != "image" else 0,
            width=video.get("width", 0),
            height=video.get("height", 0),
            sound=sound,
            peaks=waveform(dest) if kind == "audio" else [],
            size=dest.stat().st_size,
        )
    except Exception:
        dest.unlink(missing_ok=True)
        thumb.unlink(missing_ok=True)
        raise


RATES = (0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4)


def conform(path, ratio, dest):
    ff("-i", path, *CLEAN, "-map", "0:V:0", "-map", "0:a:0?", "-vf", fit(ratio), *CODEC, *AAC, dest)



@consistent_video
def prepare_muse_video(path, ratio, dest, seconds):
    """Build a CFR, frame-exact reference before a paid Muse submission.

    Container/audio timestamps must not imply more frames than the video has.
    """
    video, sound, duration = probe(path)
    if not video or duration < 0.08:
        raise MediaError("Reference video is missing or empty.")
    frames = round(min(float(seconds), duration) * 24)
    if frames < 4 * 24:
        raise MediaError("Muse reference video must contain at least four seconds.")
    length = frames / 24
    # Reset video timestamps, and bound both streams to the same exact duration.
    args = ["-i", path, *CLEAN, "-map", "0:V:0"]
    if sound:
        args += ["-map", "0:a:0?"]
    args += ["-vf", fit(ratio) + ",setpts=N/(24*TB),tpad=stop_mode=clone:stop_duration=1", 
             "-frames:v", str(frames), "-r", "24", "-fps_mode", "cfr", "-video_track_timescale", "24000", *CODEC]
    if sound:
        args += ["-af", f"aresample=48000:first_pts=0,apad,atrim=duration={length:.6f},asetpts=PTS-STARTPTS", *AAC]
    else:
        args += ["-an"]
    args += ["-movflags", "+faststart", dest]
    ff(*args, timeout=420)
    try:
        validate_muse_frames(dest, frames)
    except MediaError as exc:
        if _video_group.get()["hardware"] and _can_retry(exc):
            raise RetryVideoSoftware("VideoToolbox reference validation failed") from exc
        raise
    return dest


def validate_muse_frames(dest, frames):
    length = frames / 24
    raw = run(["ffprobe", "-v", "error", "-count_frames", "-select_streams", "v:0",
               "-show_entries", "stream=nb_read_frames,duration,avg_frame_rate:format=duration",
               "-of", "json", dest], 30)
    info = json.loads(raw)
    streams = info.get("streams", [])
    if not streams or int(streams[0].get("nb_read_frames") or -1) != frames:
        raise MediaError("Muse reference frame validation failed; request not submitted.")
    actual = float(info.get("format", {}).get("duration") or 0)
    if abs(actual - length) > 0.025:
        raise MediaError("Muse reference duration validation failed; request not submitted.")
    return dest


def soundtrack(state, assets):
    if "music" in state:
        return state["music"]
    ident = state["song"]
    if not ident:
        return []
    start = state["offset"]
    return [dict(id=ident, start=start, duration=assets[ident]["duration"] - start)]


def tempo(speed):
    # Keep each stage in the pitch-preserving range, including on older FFmpeg builds.
    if speed < 0.5:
        return f"atempo=0.5,atempo={speed * 2}"
    if speed > 2:
        return f"atempo=2,atempo={speed / 2}"
    return f"atempo={speed}" if speed != 1 else "anull"


def write_audio(clips, assets, folder, dest, start, duration, pad=True):
    """Assemble one PCM stream. Apply the same timeline offsets to exports and Muse cues."""
    import wave
    import shutil

    hz, frame = 48000, 4
    end = start + duration
    time = 0
    with tempfile.TemporaryDirectory(dir=dest.parent) as temp:
        raw = Path(temp) / "track.pcm"
        part = Path(temp) / "part.pcm"
        with raw.open("wb") as track:
            for clip in clips:
                t0, t1 = time, time + clip["duration"]
                time = t1
                left, right = max(t0, start), min(t1, end)
                if right <= left:
                    continue
                asset = assets[clip["id"]]
                speed = clip.get("speed", 1)
                # Place segments by absolute sample number. No AAC delay at cuts.
                if asset["sound"]:
                    seek = clip["start"] + (left - t0) * speed
                    ff(
                        "-ss",
                        f"{seek:.6f}",
                        "-t",
                        f"{(right-left)*speed:.6f}",
                        "-i",
                        folder / asset["file"],
                        "-vn",
                        "-map",
                        "0:a:0",
                        "-af",
                        tempo(speed),
                        "-ar",
                        hz,
                        "-ac",
                        "2",
                        "-f",
                        "s16le",
                        part,
                    )
                    track.seek(round((left - start) * hz) * frame)
                    with part.open("rb") as data:
                        shutil.copyfileobj(data, track)
                track.truncate(round((right - start) * hz) * frame)
                if right >= end:
                    break
            if pad:
                track.truncate(round(duration * hz) * frame)
        with wave.open(str(dest), "wb") as out, raw.open("rb") as stream:
            out.setparams((2, 2, hz, raw.stat().st_size // frame, "NONE", "not compressed"))
            while block := stream.read(256 * 1024):
                out.writeframesraw(block)


@consistent_video
def reverse_video(path, start, duration, sound, dest):
    """Reverse only the marked range, buffering up to two seconds of frames per pass."""
    frames = max(2, math.ceil((duration - 0.00051) * 24))
    first = int(start * 24 + 0.00001)
    length = frames / 24
    with tempfile.TemporaryDirectory(dir=dest.parent) as temp:
        tmp = Path(temp)
        pieces = []
        part_counts = []
        for n in range(0, frames, 48):
            count = min(frames - n, 48)
            name = f"{n}.mp4"
            ff(
                "-ss",
                f"{max(0,(first+n)/24-0.00001):.6f}",
                "-t",
                f"{count/24:.6f}",
                "-i",
                path,
                "-map",
                "0:v:0",
                "-an",
                "-vf",
                f"fps=24,tpad=stop_mode=clone:stop_duration=1,trim=end_frame={count},reverse,setpts=N",
                *CODEC,
                "-r",
                "24",
                tmp / name,
            )
            pieces.append(name)
            part_counts.append((name,count))
        validate_video_parts(tmp, part_counts)
        playlist = tmp / "list.txt"
        playlist.write_text("".join(f"file '{p}'\n" for p in reversed(pieces)))
        args = ["-f", "concat", "-safe", "1", "-i", playlist]
        if sound:
            args += [
                "-ss",
                start,
                "-t",
                duration,
                "-i",
                path,
                "-map",
                "0:v:0",
                "-map",
                "1:a:0",
                "-af",
                f"aresample=48000,aformat=channel_layouts=stereo,apad,atrim=duration={length:.6f},areverse,asetpts=PTS-STARTPTS",
                *AAC,
            ]
        ff(*args, "-c:v", "copy", "-t", f"{length:.6f}", "-movflags", "+faststart", dest)


@consistent_video
def render(state, assets, folder, dest, progress, window=None, burn_captions=False, creative_style=None, phase=None, output_dimensions=None):
    """Render a full cut or a frame-aligned timeline range, with its matching soundtrack."""
    from caption_overlay import current_rows, normalize_style, write_ass, volume_sampler
    import creative
    finish_style = creative.normalize(creative_style) if creative_style else None
    import metal_fx
    metal_post = metal_fx.post_enabled(finish_style)
    if metal_post and not metal_fx.available():
        raise MediaError("Metal export effects require a local macOS Metal renderer.")
    continuous = creative.continuous(finish_style)
    mosh = bool(finish_style and finish_style["preset"] == "datamosh")
    visual = creative.visual(finish_style) and not continuous
    audio_fx = creative.audio_filters(finish_style)
    native = creative.native_scan(finish_style)
    dimensions = output_dimensions or creative.dimensions(finish_style, state["ratio"])
    if phase:
        phase("Video codec · " + ("Software H.264 (retry)" if _video_group.get()["software"] else video_accel.description()))
    post_style = creative.post_style(finish_style) if visual else None
    if native:
        import redline
    if visual or audio_fx or continuous:
        creative.check_filters(finish_style)
    folder, dest = Path(folder).resolve(), Path(dest).resolve()
    rows = current_rows(state, assets) if burn_captions else []
    style = normalize_style(state.get("captionStyle", {})) if rows else None
    if rows and b" ass " not in run(["ffmpeg", "-hide_banner", "-filters"], 20):
        raise MediaError("Caption export requires FFmpeg with libass subtitle support. Clean MP4 export is still available.")
    score = soundtrack(state, assets)
    caption_volume = volume_sampler(score, assets) if rows else None
    if rows and phase:
        phase("Preparing caption timing and typography")
    elapsed = cursor = frames = 0
    start = window["start"] if window else 0
    end = start + window["frames"] if window else round(sum(c["duration"] for c in state["shots"]) * 24)
    if not 0 <= start < end <= round(sum(c["duration"] for c in state["shots"]) * 24):
        raise MediaError("Invalid timeline reference range.")
    with tempfile.TemporaryDirectory(dir=dest.parent) as t:
        tmp = Path(t)
        parts = []
        features = {}
        music = tmp / "mix.wav"
        if visual or audio_fx or continuous:
            if phase:
                phase("Mixing edited soundtrack")
            write_audio(score or state["shots"], assets, folder, music, start / 24, (end-start) / 24)
            if any(post_style and post_style[k] for k in ("pulse","shake","colour","glitch")):
                if phase:
                    phase("Measuring volume, bass, midrange and treble")
                features = creative.analyse(music, end-start)
        if native:
            if phase:
                phase("Preparing REDLINE reference renderer · spectrum and temporal maps")
            binary = redline.compile_core(tmp)
            redline_features = redline.analyse(binary, music, end-start, tmp)
        source_codec = CODEC.copy()
        if continuous:
            source_codec[source_codec.index("-crf")+1] = "15"
        previous_hold = None
        previous_count = 0
        for i, shot in enumerate(state["shots"]):
            item = assets[shot["id"]]
            elapsed += shot["duration"]
            finish = round(elapsed * 24)
            left, right = max(cursor, start), min(finish, end)
            offset = (left - cursor) / 24
            cursor = finish
            if right <= left:
                if cursor >= end:
                    break
                continue
            count = right - left
            frames += count
            picture = item["kind"] == "image"
            speed = shot.get("speed", 1)
            # Use the frame under the in point. A raw -ss between frames seeks forward.
            frame_time = max(0, int((shot["start"] + offset * speed) * 24 + 0.00001) / 24 - 0.00001)
            seek = ["-loop", "1", "-framerate", "24"] if picture else ["-ss", f"{frame_time:.6f}"]
            effects = f"settb=AVTB,setpts=(PTS-STARTPTS)/{speed},tpad=stop_mode=clone:stop_duration=1,"
            filters = effects + fit(state["ratio"], dimensions, "rgb24" if native else "yuv420p", shot.get("fit", "contain"))
            # A separate trusted file per shot keeps captions synchronized through
            # picture cuts. Use a fixed relative path with subprocess cwd, never
            # interpolate a user path or text into the FFmpeg filter graph.
            ass = bool(not continuous and not mosh and rows and write_ass(tmp / "captions.ass", rows, style, *dimensions, left, right, caption_volume))
            if visual:
                if phase:
                    phase(f"Creative render · shot {i+1}/{len(state['shots'])} · {count/24:.1f} s")
                transition = creative.transition_for(finish_style, i, previous_count, count) if previous_hold else None
                extra = ["-loop", "1", "-framerate", "24", "-i", previous_hold] if transition else []
                hold = finish_style["transition"] != "none" and cursor < end
                following_hold = tmp / f"hold-{i}.png"
                script = tmp / "creative.ffgraph"
                base_filter = ("scale=out_color_matrix=bt709:out_range=tv,format=yuv444p,setsar=1,fps=24"
                               if native else filters)
                script.write_text(creative.graph(post_style, features, left-start, count, i,
                                  dimensions, base_filter, transition, ass, hold), encoding="utf-8")
                # Keep fine fractional-pixel changes through H.264 quantization.
                # Leave the original Clean encoder and static-grade exports alone.
                codec = CODEC.copy()
                if native or any(finish_style[k] for k in ("drift", "pulse", "shake")):
                    codec[codec.index("-crf") + 1] = "16"
                colour_tags = ["-colorspace","bt709","-color_trc","bt709","-color_primaries","bt709","-color_range","tv"] if native else []
                source_args = (["-f","rawvideo","-pixel_format","rgb24","-video_size",f"{dimensions[0]}x{dimensions[1]}",
                                "-framerate","24","-i","pipe:0"] if native else [*seek,"-i",folder / item["file"]])
                args = [*source_args, *extra,
                        "-filter_complex_threads", "2", "-filter_complex_script", script,
                        "-map", "[v]", "-an", *codec, *colour_tags, "-r", "24", "-frames:v", count, tmp / f"{i}.mp4"]
                if hold:
                    args += ["-map", "[hold]", "-an", "-frames:v", 1, "-c:v", "png", "-threads", "1", "-update", "1", following_hold]
                timeout=min(3600, max(240, count/24*12))
                if native:
                    ffbase=["ffmpeg","-nostdin","-y","-hide_banner","-loglevel","error","-filter_threads","2","-threads","2"]
                    decode=[*ffbase,*seek,"-i",folder/item["file"],"-map","0:v:0","-an",
                            "-vf",filters,"-frames:v",count,"-c:v","rawvideo","-threads:v","1",
                            "-pix_fmt","rgb24","-f","rawvideo","pipe:1"]
                    redline.pipeline(decode, redline.render_args(binary,finish_style,dimensions,count,left-start,i,redline_features),
                                     [*ffbase,*args],tmp,timeout)
                else:
                    ff(*args, cwd=tmp, timeout=timeout)
                if previous_hold:
                    previous_hold.unlink(missing_ok=True)
                previous_hold = following_hold if hold else None
                previous_count = count
            else:
                if ass:
                    filters += ",ass=filename=captions.ass"
                ff(
                    *seek,
                    "-i",
                    folder / item["file"],
                    "-map",
                    "0:v:0",
                    "-an",
                    "-vf",
                    filters,
                    *source_codec,
                    "-r",
                    "24",
                    "-frames:v",
                    count,
                    tmp / f"{i}.mp4",
                    cwd=tmp,
                )
            parts.append((f"{i}.mp4", count))
            progress(i + 1, len(state["shots"]))
            if cursor >= end:
                break
        validate_video_parts(tmp, parts)
        index = tmp / "parts.txt"
        index.write_text("".join(f"file '{name}'\nduration {count / 24:.9f}\n" for name, count in parts))
        if mosh:
            import datamosh
            if phase: phase("DATAMOSH · transferring predictive motion across cuts")
            mosh_video = datamosh.render(index, tmp, [count for _, count in parts], finish_style)
            if rows and write_ass(tmp / "mosh-captions.ass", rows, style, *dimensions, start, end, caption_volume):
                if phase: phase("Compositing captions over DATAMOSH")
                caption_video = tmp / "mosh-captioned.mp4"
                ff("-i",mosh_video,"-map","0:v:0","-an","-vf","ass=filename=mosh-captions.ass",
                   *CODEC,"-crf","16","-frames:v",frames,caption_video,cwd=tmp,
                   timeout=max(240,min(3600,frames/24*12)))
                mosh_video = caption_video
        if not music.exists():
            write_audio(score or state["shots"], assets, folder, music, start / 24, frames / 24)
        if continuous:
            import continuum
            final_ass = bool(rows and write_ass(tmp / "continuum.ass", rows, style, *dimensions, start, end, caption_volume))
            continuous_video = continuum.render(index, music, tmp, dimensions, frames, finish_style, phase, final_ass, [count for _, count in parts])
        video_input = (["-i", continuous_video] if continuous else ["-i", mosh_video] if mosh else ["-f", "concat", "-safe", "1", "-i", index])
        if metal_post:
            import procedural
            if phase: phase("Metal post-processing · entire selected range")
            w, h = dimensions
            feature_file = tmp / "metal-export-features.txt"
            feature_file.write_text("0 0 0 0 0\n" * frames, encoding="ascii")
            base = ["ffmpeg", "-nostdin", "-y", "-hide_banner", "-loglevel", "error", "-filter_threads", "2", "-threads", "2"]
            decode = [*base, *video_input, "-map", "0:v:0", "-an", "-frames:v", frames, "-c:v", "rawvideo", "-threads:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"]
            processed = tmp / "metal-export.mp4"
            encode = [*base, "-f", "rawvideo", "-pixel_format", "rgb24", "-video_size", f"{w}x{h}", "-framerate", "24", "-i", "pipe:0", "-an", "-vf", "format=yuv420p", *CODEC, "-frames:v", frames, processed]
            procedural.pipeline(decode, metal_fx.export_command(finish_style,w,h,frames,feature_file), encode, tmp, frames, phase or (lambda _: None), "Metal export")
            validate_video_parts(tmp, [(processed.name, frames)])
            video_input = ["-i", processed]
        if phase:
            phase("Muxing video and soundtrack")
        ff(
            *video_input,
            "-i",
            music,
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            *AAC,
            *(["-af", ",".join(audio_fx)] if audio_fx else []),
            "-c:v",
            "copy",
            *(["-bsf:v","h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0"] if native else []),
            "-video_track_timescale", "24000",
            "-t",
            f"{frames/24:.6f}",
            "-movflags",
            "+faststart+write_colr" if native or continuous else "+faststart",
            dest,
        )
        validate_video_parts(dest.parent, [(dest.name, frames)])
