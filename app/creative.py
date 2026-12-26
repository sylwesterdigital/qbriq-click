"""Deterministic, bounded, audio-reactive finishing for timeline MP4 exports."""
import array
import math
import random
import sys

FPS = 24
RATE = 12000
FLAGS = ("drift", "pulse", "shake", "colour", "glitch", "bassBoost", "compress", "echo")
GRADES = ("original", "warm", "cyberpunk", "matrix", "noir", "redline")
SCANS = ("off", "auto", "rows", "columns", "wave", "radial", "fluid")
TRANSITIONS = ("none", "fade", "random", "wipe", "slide")
NAMES = dict(clean="Clean", drift="Cinematic drift", pulse="Pulse", kinetic="Kinetic",
             spectral="Spectral", redline="Redline", datamosh="Datamosh", custom="Custom")


def preset(strength, **opts):
    return dict({key: False for key in FLAGS}, strength=strength, grade="original",
                scan="off", scanDepth=16, scanRate=100, engine="standard", resolution="720p", transition="none", transitionSeconds=.65) | opts


PRESETS = {
    "clean": preset(0),
    "drift": preset(25, drift=True, transition="fade"),
    "pulse": preset(50, pulse=True, transition="fade"),
    "kinetic": preset(75, pulse=True, transition="fade", grade="warm"),
    "spectral": preset(100, pulse=True, colour=True, glitch=True,
                       transition="fade", grade="cyberpunk"),
    "datamosh": preset(75, resolution="1080p"),
    "redline": preset(135, colour=True, glitch=True, engine="redline",
                      resolution="1080p", grade="redline", scan="auto"),
}
ART_NAMES = {"art_bitplane":"Bitplane", "art_echo":"Temporal echo", "art_lag":"Lag trails", "art_jet":"Jet colour", "art_pseudo":"Pseudocolour", "art_difference":"Temporal difference", "art_xor":"Temporal XOR", "art_rainbow":"Rainbow trails", "art_color":"Channel remix"}
NAMES.update(ART_NAMES)
PRESETS.update({name:preset(75,resolution="1080p") for name in ART_NAMES})

CONTINUUM_NAMES = {"continuum_flow":"Liquid Continuum", "continuum_loom":"Time Loom", "continuum_trace":"Contour Imprint"}
NAMES.update(CONTINUUM_NAMES)
PRESETS.update({name:preset(100,resolution="1080p",memory=1.5,motion=1.0,fidelity=35,reactivity=65)
                for name in CONTINUUM_NAMES})

def continuous(style):
    return bool(style and style.get("preset") in CONTINUUM_NAMES)

def art_filters(style):
    name=style["preset"]
    k=min(1.,style["strength"]/150)
    bit=2**max(0,min(7,round(7*k)))
    return {
        "art_bitplane":[f"lutyuv=y='if(bitand(val,{bit}),235,16)':u='if(bitand(val,{bit}),240,16)':v='if(bitand(val,{bit}),240,16)'"],
        "art_echo":[f"tmix=frames={2+round(14*k)}"],
        "art_lag":[f"lagfun=decay={.80+.195*k:.4f}"],
        "art_jet":[f"pseudocolor=preset=turbo:opacity={k:.4f}"],
        "art_pseudo":[f"pseudocolor=preset=plasma:opacity={k:.4f}"],
        "art_difference":["format=yuv444p","tblend=all_mode=difference",f"lutyuv=y='clip(16+val*{1+7*k:.4f},16,235)':u=128:v=128","tpad=start=1:start_mode=add:color=black"],
        "art_xor":[f"tblend=all_mode=xor:all_opacity={k:.4f}","tpad=start=1:start_mode=clone"],
        "art_rainbow":["hue=h='n*5'",f"tmix=frames={2+round(12*k)}"],
        "art_color":[f"colorchannelmixer=rr={1-k:.4f}:rg={k:.4f}:gg={1-k:.4f}:gb={k:.4f}:bb={1-k:.4f}:br={k:.4f}"],
    }.get(name,[])

DEFAULT = dict(PRESETS["clean"], preset="clean", seed=42)


def normalize(raw):
    from model import check
    check(isinstance(raw, dict), "Invalid creative export settings.")
    name = raw.get("preset", "clean")
    check(isinstance(name, str) and name in NAMES, "Choose a creative export preset.")
    result = dict(PRESETS["pulse"] if name == "custom" else PRESETS[name], preset=name, seed=42)
    for key, lo, hi in (("seed", 0, 4294967295), ("strength", 10, 150)):
        if key == "strength" and name == "clean":
            continue
        value = raw.get(key, result[key])
        check(type(value) is int and lo <= value <= hi, "Creative export value is out of range.")
        result[key] = value
    if name == "custom":
        for key in FLAGS:
            value = raw.get(key, result[key])
            check(type(value) is bool, "Invalid creative effect option.")
            result[key] = value
        for key, allowed in (("grade", GRADES), ("scan", SCANS), ("transition", TRANSITIONS),
                             ("engine", ("standard", "redline"))):
            value = raw.get(key, result[key])
            check(isinstance(value, str) and value in allowed, "Invalid creative effect choice.")
            result[key] = value
    if name != "clean":
        for key, lo, hi in (("scanDepth", 1, 32), ("scanRate", 0, 100)):
            value = raw.get(key, result[key])
            check(type(value) is int and lo <= value <= hi, "Invalid slit-scan setting.")
            result[key] = value
        resolution = raw.get("resolution", result["resolution"])
        check(resolution in ("720p", "1080p"), "Choose 720p or 1080p creative resolution.")
        result["resolution"] = resolution
        value = raw.get("transitionSeconds", result["transitionSeconds"])
        check(type(value) in (int, float) and math.isfinite(value) and .15 <= value <= 1.5,
              "Transition duration must be 0.15–1.5 seconds.")
        result["transitionSeconds"] = value
    if continuous(result):
        for key, lo, hi in (("memory", .25, 3.), ("motion", .25, 2.), ("fidelity", 0, 100), ("reactivity", 0, 100)):
            value = raw.get(key, result[key])
            check(type(value) in (int, float) and math.isfinite(value) and lo <= value <= hi
                  and (key not in ("fidelity","reactivity") or type(value) is int),
                  "Continuous composition setting is out of range.")
            result[key] = value
    if name == "custom":
        from metal_fx import POST_KEYS
        for key in POST_KEYS:
            value = raw.get(key, 0)
            check(type(value) is int and 0 <= value <= 100, "Metal effect intensity must be 0–100.")
            result[key] = value
    if result["pulse"]:
        result.update(drift=False, shake=False)
    return result


def reference(style):
    return bool(style and (style["engine"] == "redline" or style["grade"] == "redline"))


def native_scan(style):
    return bool(style and (reference(style) or style["scan"] != "off"))


def dimensions(style, ratio):
    from media import SIZES
    if style and style["resolution"] == "1080p":
        return {"16:9": (1920,1080), "9:16": (1080,1920), "4:3": (1440,1080),
                "3:4": (1080,1440), "1:1": (1080,1080), "21:9": (1890,810)}[ratio]
    return SIZES[ratio]


def post_style(style):
    """Only the non-native effects remain for the final FFmpeg filtergraph."""
    if not native_scan(style):
        return style
    out = dict(style, scan="off")
    if reference(style):
        out.update(glitch=False)
        if out["grade"] in ("redline","matrix","cyberpunk"):
            out["colour"] = False
        if out["grade"] == "redline":
            out["grade"] = "original"
    return out


def visual(style):
    return bool(style and (continuous(style) or reference(style) or style["preset"] in ART_NAMES or style["resolution"] == "1080p" or any(style[k] for k in FLAGS[:5]) or style["grade"] != "original"
                           or style["scan"] != "off" or style["transition"] != "none"))


def reactive(style):
    return bool(style and (continuous(style) or reference(style) or any(style[k] for k in ("pulse", "shake", "colour", "glitch"))
                           or style["scan"] != "off"))


def audio_filters(style):
    if not style:
        return []
    gain = style["strength"] / 100
    filters = []
    if style["bassBoost"]:
        filters.append(f"bass=f=95:g={min(9,3.5*gain):.3f}")
    if style["compress"]:
        filters.append(f"acompressor=threshold=0.125:ratio={1+2.5*gain:.3f}:attack=15:release=180:makeup=1")
    if style["echo"]:
        filters.append(f"aecho=0.85:0.9:90|180:{.14*gain:.3f}|{.07*gain:.3f}")
    if filters:
        filters.append("alimiter=limit=0.94:level=0:latency=1")
    return filters


def check_filters(style):
    """Fail clearly if the host FFmpeg lacks a selected filter; never install packages."""
    import media
    available = media.run(["ffmpeg", "-hide_banner", "-filters"], 20).decode(errors="replace")
    names = {parts[1] for line in available.splitlines() if len(parts := line.split()) >= 3}
    if native_scan(style):
        bsfs = media.run(["ffmpeg","-hide_banner","-bsfs"],20).decode(errors="replace").splitlines()
        if "h264_metadata" not in [v.strip() for v in bsfs]:
            raise media.MediaError("REDLINE requires FFmpeg's h264_metadata bitstream filter for correct colour tags.")
    original_style = style
    style = post_style(style)
    needed = {f.split("=",1)[0] for f in art_filters(style)}
    if any(style[k] for k in ("drift","pulse","shake")):
        needed.add("perspective")
    if style["colour"] or style["grade"] == "noir":
        needed.add("hue")
    if style["grade"] not in ("original","noir"):
        needed.add("colorbalance")
    if style["grade"] != "original":
        needed.add("eq")
    if style["glitch"]:
        needed.update(("chromashift","drawgrid"))
    if style["transition"] != "none":
        needed.add("xfade")
    if reactive(original_style):
        needed.add("aresample")
        if continuous(style) or any(style[k] for k in ("pulse","shake","colour","glitch")):
            needed.update(("lowpass","highpass"))
    if style["bassBoost"]:
        needed.add("bass")
    if style["compress"]:
        needed.add("acompressor")
    if style["echo"]:
        needed.add("aecho")
    if audio_filters(style):
        needed.add("alimiter")
    missing = sorted(needed-names)
    if missing:
        raise media.MediaError("This FFmpeg lacks creative filters: " + ", ".join(missing) +
                               ". Disable those effects or choose Clean.")
    

def analyse(path, frames):
    """Measure per-frame RMS loudness and three actual frequency bands, stereo."""
    import media
    bands = ("anull", "lowpass=f=180", "highpass=f=180,lowpass=f=2800", "highpass=f=2800")
    features = []
    step = RATE // FPS * 2
    for band in bands:
        raw = media.ff("-i", path, "-vn", "-af", "aresample=12000," + band,
                       "-ac", 2, "-ar", RATE, "-f", "s16le", "-")
        samples = array.array("h", raw)
        del raw
        if sys.byteorder != "little":
            samples.byteswap()
        db = []
        for n in range(frames):
            part = samples[n*step:(n+1)*step]
            rms = math.sqrt(sum(v*v for v in part) / max(1, step)) / 32768
            db.append(20 * math.log10(max(1e-8, rms)))
        del samples
        ordered = sorted(db)
        hi = max(-55., ordered[int(.95 * (len(db)-1))])
        lo = min(hi-8., max(hi-30., ordered[int(.15 * (len(db)-1))]))
        features.append([max(0., min(1., (x-lo)/(hi-lo))) for x in db])
    level, bass, mid, top = features
    accents = [0.] * frames
    for n in range(frames):
        p = max(0, n-2)
        accents[n] = min(1., 1.2*max(0., bass[n]-bass[p]) + .75*max(0., level[n]-level[p])
                         + .52*max(0., mid[n]-mid[p]) + .48*max(0., top[n]-top[p]))
    # Fast attack / natural release; no smoothing ahead of the timeline audio.
    for values in features:
        previous = 0.
        for n, value in enumerate(values):
            previous += (value-previous) * (.65 if value > previous else .19)
            values[n] = previous
    return dict(zip(("level", "bass", "mid", "top", "accent"), features + [accents]))


def curve(values, variable="on", stride=4):
    """A balanced, piecewise-linear expression; O(log n) evaluation per frame.

    Sent as a local filtergraph file, never in the OS command-line environment.
    """
    if len(values) <= 1:
        return f"{values[0] if values else 0.:.5f}"
    points = list(range(0, len(values)-1, stride)) + [len(values)-1]
    def leaf(i):
        a,b = points[i:i+2]
        v = values[a]
        slope = (values[b]-v)/(b-a)
        return f"({v:.5f}+({slope:.7f})*({variable}-{a}))"
    def tree(a,b):
        if b-a == 1:
            return leaf(a)
        pivot = (a+b)//2
        return f"if(lt({variable},{points[pivot]}),{tree(a,pivot)},{tree(pivot,b)})"
    return tree(0,len(points)-1)


def gate_expression(gates):
    spans = []
    for i,value in enumerate(gates):
        if value and (i == 0 or not gates[i-1]):
            spans.append([i,i])
        elif value:
            spans[-1][1] = i
    def tree(a,b):
        if b-a == 1:
            lo,hi = spans[a]
            return f"between(n,{lo},{hi})"
        mid = (a+b)//2
        return f"if(lt(n,{spans[mid][0]}),{tree(a,mid)},{tree(mid,b)})"
    return tree(0,len(spans)) if spans else "0"


def rng_for(style, shot, salt=0):
    return random.Random(style["seed"] ^ ((shot+1)*0x9e3779b9) ^ salt)


def transition_for(style, shot, previous, count):
    mode = style["transition"]
    frames = min(round(style["transitionSeconds"]*FPS), count-1, previous-1)
    if mode == "none" or frames < 3:
        return None
    if mode == "random":
        mode = rng_for(style, shot, 0x72).choice(("fade", "wipe", "slide", "smooth", "circle"))
    if mode == "wipe":
        mode = rng_for(style, shot, 0x17).choice(("wipeleft", "wiperight", "wipeup", "wipedown"))
    if mode == "slide":
        mode = rng_for(style, shot, 0x19).choice(("slideleft", "slideright", "slideup", "slidedown"))
    if mode == "smooth":
        mode = rng_for(style, shot, 0x20).choice(("smoothleft", "smoothright"))
    if mode == "circle":
        mode = "circleopen"
    return mode, frames


def grade_filters(style):
    k = style["strength"]/100
    mode = style["grade"]
    if mode in ("original","redline"):
        return []
    if reference(style) and mode == "matrix":
        return ["colorbalance=rs=-0.60:gs=0.55:bs=-0.60:rm=-0.55:gm=0.45:bm=-0.55:rh=-0.50:gh=0.55:bh=-0.50",
                "eq=saturation=1.65:contrast=1.24:brightness=-0.035"]
    if reference(style) and mode == "cyberpunk":
        return ["colorbalance=rs=-0.35:gs=0.12:bs=0.35:rm=-0.20:gm=0.08:bm=0.25:rh=-0.15:gh=0.12:bh=0.25",
                "eq=saturation=1.55:contrast=1.12"]
    if mode == "noir":
        return [f"hue=s=0", f"eq=contrast={1+.14*k:.4f}:brightness={-.02*k:.4f}"]
    coefficients = {"warm": (.17, .025, -.16), "cyberpunk": (-.17, .08, .19),
                    "matrix": (-.20, .28, -.16)}[mode]
    r,g,b = [x*k for x in coefficients]
    return [f"colorbalance=rs={r:.4f}:gs={g:.4f}:bs={b:.4f}:rm={r*.7:.4f}:gm={g*.7:.4f}:bm={b*.7:.4f}",
            f"eq=contrast={1+.09*k:.4f}:saturation={1+.20*k:.4f}"]


# Smooth only the camera envelope, not the other audio-reactive effects.
# At 24 fps a 3-frame Gaussian sigma suppresses frame-to-frame bass flutter
# while still following musical beats. Read across shot boundaries so cuts
# don't artificially reset the envelope.
_PULSE_RADIUS = 9
_PULSE_WEIGHTS = [math.exp(-.5*(offset/3)**2)
                  for offset in range(-_PULSE_RADIUS, _PULSE_RADIUS+1)]
_PULSE_WEIGHT_SUM = sum(_PULSE_WEIGHTS)


def pulse_envelope(features, start, count):
    """Soft, bounded bass/volume zoom gain from the mixed soundtrack."""
    bass, level = features.get("bass", []), features.get("level", [])
    def sample(values, n):
        return values[max(0, min(n, len(values)-1))] if values else 0.
    return [sum(weight*(.065*sample(bass,n+offset)+.020*sample(level,n+offset))
                for offset,weight in zip(range(-_PULSE_RADIUS, _PULSE_RADIUS+1), _PULSE_WEIGHTS))
            / _PULSE_WEIGHT_SUM for n in range(start,start+count)]


def motion_filter(style, env, phase):
    """Inverse affine mapping with fractional source coordinates.

    zoompan quantizes crop dimensions/positions to integer pixels (and to
    chroma sample boundaries). Even oversampling makes slow moves stair-step.
    Perspective's frame-evaluated cubic sampler maps each output pixel back
    into the source at fractional coordinates. All four corners describe
    an axis-aligned rectangle, so there is no perspective distortion.
    """
    k = style["strength"]/100
    z = ["1.0"]
    if style["drift"] and not style["pulse"]:
        z.append(f"{.034*k:.7f}*(1.5+sin((in-1)*0.025+{phase:.7f}))")
    if style["pulse"]:
        z.append(f"{k:.7f}*({env('zoom','(in-1)',stride=1)})")
    if style["shake"] and not style["pulse"]:
        z.append(f"{.027*k:.7f}")
    x = ["0.5"]
    y = ["0.5"]
    # A zoom always has a fixed optical centre. Independent x/y oscillators
    # created oval/figure-eight motion, especially when bass changed the crop.
    # Translation is reserved for the explicitly selected shake effect.
    if style["shake"] and not style["pulse"]:
        shake = env("top", "(in-1)")
        x.append(f"{.15*min(1,k):.7f}*({shake})*sin((in-1)*1.41+{phase:.7f})")
        y.append(f"{.13*min(1,k):.7f}*({shake})*cos((in-1)*1.77+{phase:.7f})")
    # Crop fractions in the same continuous overscan rectangle. Clamp the
    # subpixel sampling window to the image, with no black border or snapping.
    inverse = f"(1/({'+'.join(z)}))"
    fx, fy = f"({'+'.join(x)})", f"({'+'.join(y)})"
    x0, y0 = f"(W-1)*(1-{inverse})*{fx}", f"(H-1)*(1-{inverse})*{fy}"
    x1, y1 = f"({x0})+W*{inverse}", f"({y0})+H*{inverse}"
    return ("format=yuv444p,perspective="
            f"x0='{x0}':y0='{y0}':x1='{x1}':y1='{y0}':"
            f"x2='{x0}':y2='{y1}':x3='{x1}':y3='{y1}':"
            "sense=source:eval=frame:interpolation=cubic")


def graph(style, features, start, count, shot, dimensions, base, transition=None, ass=False, hold=False):
    """Fixed-resolution per-shot render; all numeric expressions are generated."""
    w,h = dimensions
    k = style["strength"]/100
    data = {key: values[start:start+count] for key,values in features.items()}
    if style["pulse"]:
        data["zoom"] = pulse_envelope(features, start, count)
    def values(key):
        return data.get(key) or [0.]
    def env(key, variable="on", stride=4):
        return curve(values(key), variable, stride)
    rng = rng_for(style, shot)
    phase = rng.uniform(0, 6.283)
    filters = [base, f"trim=end_frame={count}", "setpts=PTS-STARTPTS"]
    moving = style["drift"] or style["pulse"] or style["shake"]
    if moving:
        filters.append(motion_filter(style, env, phase))
    filters.extend(grade_filters(style))
    filters.extend(art_filters(style))
    if style["colour"]:
        hue = f"{12*k:.4f}*sin(n*.022+{phase:.5f})+{21*k:.4f}*({env('mid','n')})"
        filters.append(f"hue=h='{hue}'")
    if style["glitch"]:
        # Short audio-accent-triggered chromatic tears, no strobe or full-frame flash.
        a, t, l = values("accent"), values("top"), values("level")
        gates = [0.] * count
        cooldown = 0
        for n in range(count):
            if n < cooldown:
                continue
            at = min(n,len(a)-1)
            energy = max(a[at], .65*t[at]+.35*l[at])
            if energy > max(.39,.73-.20*k) and rng.random() < .28+.12*min(k,1):
                span = rng.randint(3, max(3,round(5*k)))
                for i in range(n,min(count,n+span)):
                    gates[i] = 1.
                cooldown = n+max(12,span+8)
        if any(gates):
            gate = gate_expression(gates)
            shift = max(2,round(9*k))
            filters.extend([f"chromashift=cbh={shift}:crh={-shift}:enable='{gate}'",
                            f"drawgrid=w=iw:h={max(4,round(8/k))}:t=1:c=black@0.25:enable='{gate}'"])
    # Temporal scans are rendered by the streaming reference core before this
    # graph. Never silently degrade wave/radial/fluid to a stack of six bands.
    if style["scan"] != "off":
        raise ValueError("Temporal scan must be rendered by the reference core.")
    filters.append("format=yuv420p")
    chains = ["[0:v]"+",".join(filters)+"[motion]"]
    label = "motion"
    if transition:
        name, duration = transition
        chains.extend([f"[{label}]format=yuv444p,setsar=1,setpts=PTS-STARTPTS,fps=24[incoming]",
                       f"[1:v]trim=end_frame={duration+1},format=yuv444p,setsar=1,setpts=PTS-STARTPTS,fps=24[outgoing]",
                       f"[outgoing][incoming]xfade=transition={name}:duration={duration/24:.8f}:offset=0,format=yuv420p[transition]"])
        label = "transition"
    # Save the final *picture* frame for the following boundary, before
    # subtitles, so the prior caption cannot ghost into a new shot.
    chains.append(f"[{label}]trim=end_frame={count},settb=1/24,setpts=N[bounded]")
    label = "bounded"
    if hold:
        chains.append(f"[{label}]split=2[picture][last]")
        chains.append(f"[last]select='eq(n,{count-1})'[hold]")
        label = "picture"
    chains.append(f"[{label}]"+("ass=filename=captions.ass," if ass else "")+"format=yuv420p[v]")
    return ";\n".join(chains)+"\n"
