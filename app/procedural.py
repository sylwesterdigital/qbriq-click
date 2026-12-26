"""Local audio-reactive graphics clips; private FFmpeg/C++ pipeline, no provider calls."""
import hashlib
import math
import re
import shutil
import subprocess
import time
import unicodedata
from pathlib import Path

import creative
import media
import metal_fx
from caption_overlay import current_rows
from model import check, number, normalize as normalize_state
from storyboard import playhead_placement

SHAPES = ("dot", "line", "square", "cross", "triangle", "diamond", "ascii", "mixed")
PATTERNS = ("spectrum", "ripple", "wave", "scatter")
REACTIONS = ("bands", "volume", "bass", "mid", "top", "accent")
DEFAULT = dict(paletteMode="procedural", paletteSize=8, paletteLock="yes", geometry="off", geoDepthSource="luminance", geoGrid=64, geoDepth=100, geoSize=80, geoX=25, geoY=-25, geoZ=0, geoOrbit=15, geoZoom=100, geoAudio=50, geoInvert="no", distortionStrength=100, htSize=100, htAngle=0, htRotation=0, htContrast=100, htThreshold=0, htSoftness=100, htMotion=0, htAudio=45, htOpacity=100, htExposure=0, htSaturation=100, htHue=0, htLow=0, htHigh=100, htPixel=1, htSharp=0, htInk="source", htBlend="normal", htInvert="no", htForeground="#000000", htBackground="#ffffff", engine="graphics", shader="fluid", halftone="off", halftonePitch=12, halftoneGrid="straight", speed=100, scale=100, turbulence=100, mode="generate", shape="dot", pattern="spectrum", reaction="bands", columns=24,
               size=70, sensitivity=100, opacity=85, foreground="#d7ff85", accent="#ff466f",
               background="#101115", resolution="720p", seed=42, captions=True, alphabet="QB RIQ 0123456789 +-*")
MAX_SECONDS = 120
SOURCE = Path(__file__).with_name("procedural_core.txt")


def normalize(raw):
    check(isinstance(raw, dict), "Invalid procedural graphics settings.")
    out = dict(DEFAULT)
    for key, options in (("paletteMode", metal_fx.PALETTES), ("paletteLock", ("yes","no")), ("geometry", metal_fx.GEOMETRIES), ("geoDepthSource", metal_fx.DEPTHS), ("geoInvert", ("no","yes")), ('htInk', ('source', 'custom', 'mono')), ('htBlend', ('normal', 'multiply', 'screen')), ('htInvert', ('no', 'yes')), ("engine", ("graphics", "metal")), ("shader", metal_fx.SHADERS), ("halftone", metal_fx.HALFTONES), ("halftoneGrid", ("straight", "offset")), ("mode", ("generate", "overlay", "distort")), ("shape", SHAPES),
                         ("pattern", PATTERNS), ("reaction", REACTIONS), ("resolution", ("720p", "1080p"))):
        v = raw.get(key, out[key])
        check(isinstance(v, str) and v in options, "Choose a valid procedural graphics option.")
        out[key] = v
    for key, lo, hi in (("paletteSize",2,32),("geoGrid",8,128),("geoDepth",0,300),("geoSize",5,100),("geoX",-180,180),("geoY",-180,180),("geoZ",-180,180),("geoOrbit",-180,180),("geoZoom",25,200),("geoAudio",0,200), ("distortionStrength", 0, 300), ('htSize', 0, 200), ('htAngle', -180, 180), ('htRotation', -180, 180), ('htContrast', 0, 300), ('htThreshold', 0, 100), ('htSoftness', 0, 400), ('htMotion', -360, 360), ('htAudio', 0, 200), ('htOpacity', 0, 100), ('htExposure', -300, 300), ('htSaturation', 0, 300), ('htHue', -180, 180), ('htLow', 0, 99), ('htHigh', 1, 100), ('htPixel', 1, 80), ('htSharp', 0, 400), ("halftonePitch", 2, 80), ("speed", 0, 400), ("scale", 10, 400), ("turbulence", 0, 400), ("columns", 4, 64), ("size", 10, 100), ("sensitivity", 0, 200),
                        ("opacity", 10, 100), ("seed", 0, 4294967295)):
        v = raw.get(key, out[key])
        check(type(v) is int and lo <= v <= hi, f"Procedural {key} is out of range.")
        out[key] = v
    for key in ("foreground", "accent", "background", "htForeground", "htBackground"):
        v = raw.get(key, out[key])
        check(isinstance(v, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", v), "Choose valid RGB colours.")
        out[key] = v.lower()
    v = raw.get("captions", True)
    check(type(v) is bool, "Invalid caption reaction setting.")
    out["captions"] = v
    v = raw.get("alphabet", out["alphabet"])
    check(isinstance(v, str) and 1 <= len(v) <= 120 and bool(v.strip()), "Enter 1–120 ASCII characters.")
    out["alphabet"] = ascii_text(v) or DEFAULT["alphabet"]
    for key in metal_fx.POST_KEYS:
        v = raw.get(key, 0)
        check(type(v) is int and 0 <= v <= 100, "Invalid post effect strength.")
        out[key] = v if out["engine"] == "metal" else 0
    check(out["htLow"] < out["htHigh"], "Colour range low must be below high.")
    check(out["shader"] != "source" or (out["engine"] == "metal" and out["mode"] != "generate" and (out["halftone"] != "off" or out["geometry"] != "off" or any(out[k] for k in metal_fx.POST_KEYS))), "Source halftone needs footage and a mark shape.")
    check(out["mode"] != "distort" or out["engine"] == "metal", "Distortion requires Metal.")
    check(out["geometry"] == "off" or (out["engine"] == "metal" and out["mode"] != "generate"), "3D geometry requires Metal and source footage.")
    if out["engine"] == "metal":
        out["captions"] = False
    return out


def ascii_text(text):
    normalized = unicodedata.normalize("NFKD", text.upper()).encode("ascii", "ignore").decode()
    return "".join(c for c in normalized if 32 <= ord(c) <= 126).strip()


def enqueue(state, assets, obj, pid):
    settings = normalize(obj.get("settings", {}))
    check(settings["engine"] != "metal" or metal_fx.available(), "Metal renderer unavailable on this host.", 503)
    start = number(obj.get("start"), 0, 1200)
    duration = number(obj.get("duration"), .1, MAX_SECONDS)
    check(start + duration <= 1200.00001, "The procedural range exceeds the 20-minute timeline.")
    check(normalize_state(dict(shots=obj.get("timeline")), assets)["shots"] == state["shots"],
          "Picture track changed. Open Procedural FX again.", 409)
    if settings["mode"] != "generate":
        check(start + duration <= round(sum(c["duration"] for c in state["shots"]), 3) + .00001,
              "Overlay requires picture footage across the entire range. Choose Generate for empty footage.")
    placement, index = playhead_placement(state["shots"], assets, start, duration)
    state["proceduralTask"] = dict(project=pid, start=start, duration=duration, settings=settings,
        placement=placement, index=index, timeline=state["shots"], music=media.soundtrack(state, assets), ratio=state["ratio"],
        captions=current_rows(state, assets) if settings["captions"] else [])
    return state["proceduralTask"]


def require_space(store, db, owner, task):
    # No raw video is stored; allow for encoded base, output and PCM analysis.
    estimate = math.ceil(task["duration"] * (2_000_000 if task["settings"]["resolution"] == "1080p" else 1_250_000)) + 8*1024**2
    store.require_space(db, owner, estimate)
    store.require_disk(estimate * 3 + 32*1024**2)


def caption_frames(rows, start, count, alphabet):
    """Words advance proportionally inside each actual caption time, not guessed transcription."""
    i = 0
    for n in range(count):
        t = start + n / 24
        while i < len(rows) and rows[i]["end"] <= t:
            i += 1
        word = ""
        if i < len(rows) and rows[i]["start"] <= t < rows[i]["end"]:
            row = rows[i]
            words = row["text"].split()
            if words:
                word = words[min(len(words)-1, int((t-row["start"])/max(.001,row["end"]-row["start"])*len(words)))]
        token = int.from_bytes(hashlib.sha256(word.encode()).digest()[:4], "little") if word else 0
        glyphs = ascii_text(word) or alphabet
        yield token, glyphs[:120]


def compile_core(folder):
    cxx = shutil.which("c++") or shutil.which("clang++") or shutil.which("g++")
    if not cxx:
        raise media.MediaError("Procedural FX requires the existing C++17 renderer toolchain.")
    binary = folder / "procedural-core"
    try:
        subprocess.run([cxx, "-std=c++17", "-O3", "-x", "c++", str(SOURCE), "-o", str(binary)],
                       check=True, capture_output=True, timeout=90)
    except (OSError, subprocess.SubprocessError) as exc:
        raise media.MediaError("Could not compile the procedural graphics renderer.") from exc
    return binary


def pipeline(decode, effect, encode, folder, count, progress, label="Procedural graphics"):
    return media.accelerated_pipeline(_pipeline, decode, effect, encode, folder, count, progress, label)


def _pipeline(decode, effect, encode, folder, count, progress, label="Procedural graphics"):
    processes = []
    logs = [folder / name for name in ("procedural-decode.log", "procedural-frames.log", "procedural-encode.log")]
    deadline = time.monotonic() + max(240, count/24*20)
    try:
        with logs[0].open("wb") as d, logs[1].open("wb") as f, logs[2].open("wb") as e:
            dec = subprocess.Popen(list(map(str,decode)), cwd=folder, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=d)
            processes.append(dec)
            try:
                fx = subprocess.Popen(list(map(str,effect)), cwd=folder, stdin=dec.stdout, stdout=subprocess.PIPE, stderr=f)
                processes.append(fx)
            finally:
                dec.stdout.close()
            try:
                enc = subprocess.Popen(list(map(str,encode)), cwd=folder, stdin=fx.stdout, stdout=subprocess.DEVNULL, stderr=e)
                processes.append(enc)
            finally:
                fx.stdout.close()
            last = -1
            while any(p.poll() is None for p in processes):
                if any(p.returncode not in (None,0) for p in processes):
                    break
                if time.monotonic() >= deadline:
                    raise media.MediaError(f"{label} render timed out. Try a shorter range or 720p.")
                lines = logs[1].read_text(errors="replace").splitlines()
                if lines and re.fullmatch(r"FRAME \d+",lines[-1]):
                    n = int(lines[-1].split()[1])
                    if n != last:
                        last = n
                        progress(f"{label} · {min(100,round(n/count*100))}%")
                time.sleep(.25)
            if any(p.poll() != 0 for p in processes):
                for log in logs:
                    detail = log.read_text(errors="replace").lower()
                    if "no space left on device" in detail or "disk quota exceeded" in detail:
                        raise media.MediaError(f"Physical disk or filesystem quota exhausted while processing {label} media.")
                raise media.MediaError(f"{label} pipeline failed. Check FFmpeg, source media and disk space.")
    except OSError as exc:
        if getattr(exc, "errno", None) in (28, 69, 122):
            raise media.MediaError(f"Physical disk or filesystem quota exhausted while processing {label} media.") from exc
        raise media.MediaError(f"Could not start the {label} renderer.") from exc
    finally:
        for child in processes:
            if child.poll() is None:
                child.kill()
        for child in processes:
            child.wait()


@media.consistent_video
def render(state, assets, folder, dest, progress):
    task = state["proceduralTask"]
    s = normalize(task["settings"])
    start, length = task["start"], task["duration"]
    count = max(3, math.ceil(length * 24 - 1e-7))
    w,h = creative.dimensions(s, state["ratio"])
    if task.get("preview"):
        factor = min(1, 480/max(w,h))
        w,h = max(2,round(w*factor/2)*2),max(2,round(h*factor/2)*2)
    tmp = dest.parent
    music = tmp / "procedural-audio.wav"
    score = media.soundtrack(state, assets)
    progress("Video codec · " + ("Software H.264 (retry)" if media._video_group.get()["software"] else media.video_accel.description()))
    progress("Mixing the selected soundtrack range")
    media.write_audio(score or state["shots"], assets, folder, music, start, count/24)
    progress("Measuring volume, bass, midrange, treble and transients")
    features = creative.analyse(music, count)
    inputs = tmp / "procedural-features.txt"
    with inputs.open("w", encoding="ascii") as out:
        for n, (word,glyphs) in enumerate(caption_frames(task["captions"], start, count, s["alphabet"])):
            values = [features[key][n] for key in ("level","bass","mid","top","accent")]
            out.write(" ".join(f"{v:.5f}" for v in values) + f" {word} {glyphs.encode('ascii').hex()}\n")
    progress("Preparing local graphics renderer")
    is_metal = s["engine"] == "metal"
    if is_metal and not metal_fx.available():
        raise media.MediaError("Metal renderer unavailable on this host.")
    binary = None if is_metal else compile_core(tmp)
    base = ["ffmpeg","-nostdin","-y","-hide_banner","-loglevel","error","-filter_threads","2","-threads","2"]
    if s["mode"] != "generate":
        progress("Preparing source pictures in the selected range")
        source = tmp / "procedural-source.mp4"
        a = round(start*24)
        b = min(round(sum(c["duration"] for c in state["shots"])*24), max(a+1,round((start+length)*24)))
        if b <= a:
            raise media.MediaError("The overlay range contains no video frames.")
        style = dict(creative.preset(10), preset="custom", resolution=s["resolution"])
        media.render(state, assets, folder, source, lambda i,n: progress(f"Preparing source picture {i}/{n}"),
                     window={"start":a,"frames":b-a}, creative_style=style, output_dimensions=(w,h) if task.get("preview") else None)
        source_args = ["-i",source,"-vf",media.fit(state["ratio"],(w,h),"rgb24")+",tpad=stop_mode=clone:stop_duration=1"]
    else:
        source_args = ["-f","lavfi","-i",f"color=c=0x{s['background'][1:]}:s={w}x{h}:r=24","-vf","format=rgb24"]
    decode = [*base,*source_args,"-map","0:v:0","-an","-frames:v",count,"-c:v","rawvideo","-threads:v","1","-pix_fmt","rgb24","-f","rawvideo","pipe:1"]
    args = [binary,w,h,count,s["shape"],s["pattern"],s["reaction"],s["columns"],s["size"],s["sensitivity"],
            100 if s["mode"]=="generate" else s["opacity"],s["foreground"][1:],s["accent"][1:],s["seed"],inputs]
    if is_metal:
        args = metal_fx.command(s,w,h,count,inputs)
    # A score stays independently editable. If there is no score, preserve the source clip audio mix.
    retain_audio = not score and any(assets[c["id"]]["sound"] for c in state["shots"])
    encode = [*base,"-f","rawvideo","-pixel_format","rgb24","-video_size",f"{w}x{h}","-framerate","24","-i","pipe:0",
              *(["-i",music] if retain_audio else []),"-map","0:v:0",
              *(["-map","1:a:0",*media.AAC] if retain_audio else ["-an"]),
              "-vf","scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",*media.CODEC,
              "-color_primaries","bt709","-color_trc","bt709","-colorspace","bt709","-color_range","tv",
              "-video_track_timescale","24000","-movflags","+faststart",dest]
    progress("Rendering procedural graphics · 0%")
    pipeline(decode,args,encode,tmp,count,progress, "Metal shaders" if is_metal else "Procedural graphics")
    progress("Validating generated clip")
    media.validate_video_parts(dest.parent, [(dest.name, count)])


def preview(state, assets, folder, settings, start, duration):
    """Render a bounded opening sample with the same pipeline and output resolution."""
    import base64
    import tempfile
    length = min(duration, .75)
    if settings["mode"] != "generate":
        check(start + duration <= sum(c["duration"] for c in state["shots"]) + .00001,
              "Preview requires existing pictures across the range.")
    state = dict(state, proceduralTask=dict(settings=settings, start=start, duration=length, preview=True,
                 captions=current_rows(state, assets) if settings["captions"] else []))
    with tempfile.TemporaryDirectory(prefix="qbriq-fx-preview-") as temp:
        path = Path(temp) / "sample.mp4"
        render(state, assets, folder, path, lambda _: None)
        return {"video": base64.b64encode(path.read_bytes()).decode("ascii"), "seconds": length}
