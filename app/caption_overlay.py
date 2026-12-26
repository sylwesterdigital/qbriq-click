"""Validated caption styling, deterministic kinetic typography and safe ASS rendering."""
import math
import re
from bisect import bisect_right

DEFAULTS = dict(visible=True, burnIn=False, size=4.5, color="#ffffff",
                family="sans", bold=True, italic=False, outline=1.5,
                outlineColor="#000000", backgroundColor="#000000", backgroundOpacity=55,
                mode="line", accentColor="#baff66", entrance="none", entranceMs=240,
                x=50, y=94, pulse=0, wander=0, rotation=0, scaleJitter=0, seed=42)
FAMILIES = {"sans": "sans-serif", "serif": "serif", "mono": "monospace"}
MODES = ("line", "word", "karaoke", "build", "build_left")
ENTRANCES = ("none", "fade", "pop", "rise", "slide", "spin")
RANGES = (("size", 2, 12), ("outline", 0, 6), ("backgroundOpacity", 0, 100),
          ("entranceMs", 80, 800), ("x", 8, 92), ("y", 12, 96),
          ("pulse", 0, 100), ("wander", 0, 40), ("rotation", 0, 90), ("scaleJitter", 0, 100))
MOTION_KEYS = ("pulse", "wander", "rotation", "scaleJitter")


def normalize_style(raw):
    from model import check
    check(isinstance(raw, dict), "Invalid caption appearance.")
    result = dict(DEFAULTS)
    for key in ("visible", "burnIn", "bold", "italic"):
        if key in raw:
            check(type(raw[key]) is bool, "Invalid caption option.")
            result[key] = raw[key]
    for key, low, high in RANGES:
        value = raw.get(key, result[key])
        check(type(value) in (int, float) and math.isfinite(value) and low <= value <= high,
              "Caption appearance is out of range.")
        result[key] = value
    for key in ("color", "outlineColor", "backgroundColor", "accentColor"):
        value = raw.get(key, result[key])
        check(isinstance(value, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", value), "Invalid caption colour.")
        result[key] = value.lower()
    for key, choices in (("family", FAMILIES), ("mode", MODES), ("entrance", ENTRANCES)):
        v = raw.get(key, result[key])
        check(isinstance(v, str) and v in choices, "Choose a supported caption option.")
        result[key] = v
    seed = raw.get("seed", result["seed"])
    check(type(seed) is int and 0 <= seed <= 4294967295, "Enter a valid caption motion seed.")
    result["seed"] = seed
    return result


def current_rows(state, assets):
    """Only use caption timings that belong to this edited soundtrack."""
    from media import soundtrack
    draft = state.get("storyboard") or {}
    return draft.get("captions", []) if draft.get("source") == soundtrack(state, assets) else []


def clamp(x, low=0, high=1):
    return max(low, min(high, x))


def ease(x):
    q = clamp(x)
    return q*q*(3-2*q)


def random_unit(seed, row_ms, index, channel):
    # Integer hash, identical to browser Math.imul and independent of seek order.
    x = (seed ^ (row_ms*0x9e3779b1) ^ ((index+2)*0x85ebca6b) ^ ((channel+1)*0xc2b2ae35)) & 0xffffffff
    x = ((x ^ (x >> 16))*0x7feb352d)&0xffffffff
    x = ((x ^ (x >> 15))*0x846ca68b)&0xffffffff
    return ((x ^ (x >> 16))/4294967296)*2-1


def volume_sampler(clips, assets):
    """Same measured, per-source normalized peak envelope as the timeline waveform.
    Interpolate source positions after slips/speed changes and smooth on timeline time.
    This avoids a second audio decode and matches the browser even during scrubbing.
    """
    end = 0
    ends, starts = [], []
    for clip in clips:
        starts.append(end)
        end += clip["duration"]
        ends.append(end)

    def peak(t):
        i = bisect_right(ends, t)
        if t < 0 or i >= len(clips):
            return 0.
        clip = clips[i]
        asset = assets.get(clip["id"], {})
        values = asset.get("peaks") or []
        duration = asset.get("duration", 0)
        if not values or not duration or not asset.get("sound", False):
            return 0.
        time = clip["start"]+(t-starts[i])*clip.get("speed", 1)
        k = clamp(time/duration*len(values)-.5, 0, len(values)-1)
        j = int(k)
        return clamp((values[j]+(values[min(j+1,len(values)-1)]-values[j])*(k-j))/100)

    return lambda t: sum(weight*peak(t-i/24) for i,weight in enumerate((.4,.25,.16,.1,.06,.03)))


def styled_position(style):
    return (style["mode"] == "build_left" or style["x"] != 50 or style["y"] != 94 or style["entrance"] != "none"
            or any(style[k] for k in MOTION_KEYS))


def dynamic(style):
    return style["mode"] != "line" or styled_position(style)


def caption_frame(row, frame, style, volume=0.):
    """The shared timeline-time typography model, evaluated at a 24 fps frame."""
    t = frame/24
    words = re.findall(r"\S+|\s+", row["text"])
    n = sum(not w.isspace() for w in words) or 1
    fraction = clamp((t-row["start"])/max(.001,row["end"]-row["start"]))
    word = min(n-1, int(fraction*n))
    word_progress = clamp(fraction*n-word)
    mode = style["mode"]
    segments = []
    if mode == "line":
        segments = [(row["text"], False)]
    else:
        index = -1
        for token in words:
            if not token.isspace():
                index += 1
                if mode == "word" and index == word:
                    segments = [(token, False)]
                    break
                if mode in ("build", "build_left") and index > word:
                    break
                if mode != "word":
                    segments.append((token, index == word))
            elif mode != "word" and not (mode in ("build", "build_left") and index >= word):
                segments.append((token, False))
    suffix = row["text"][len("".join(s for s,_ in segments)):] if mode == "build_left" else ""
    # Random targets change at word boundaries, but are eased rather than flickering per frame.
    row_ms = math.floor(row["start"]*1000+.5)
    interpolation = ease(word_progress/.48)
    def target(channel):
        a = random_unit(style["seed"],row_ms,word-1,channel)
        b = random_unit(style["seed"],row_ms,word,channel)
        return a+(b-a)*interpolation
    v = clamp(volume)
    energy = .18+.82*v
    x = style["x"]+style["wander"]*energy*target(0)
    y = style["y"]+style["wander"]*energy*target(1)
    rotation = style["rotation"]*energy*target(2)
    scale = (1+style["pulse"]/100*.9*v)*(1+style["scaleJitter"]/100*.55*energy*target(3))
    opacity = 1.
    onset = row["start"] if mode in ("line","karaoke","build_left") else row["start"]+(row["end"]-row["start"])*word/n
    # Short words get a shorter entrance, so every visible word can become fully opaque.
    duration = (row["end"]-row["start"])/(n if mode in ("word","build") else 1)
    p = clamp((t-onset+1/24)/min(style["entranceMs"]/1000,max(1/24,duration*.7)))
    eased = ease(p)
    entrance = style["entrance"]
    if entrance == "fade":
        opacity = eased
    elif entrance == "pop":
        scale *= .55+.45*eased+.27*math.sin(math.pi*p)*(1-p)
        opacity = min(1,p*3)
    elif entrance == "rise":
        y += 8*(1-eased)
        opacity = min(1,p*2)
    elif entrance == "slide":
        x -= 15*(1-eased)
        opacity = min(1,p*2)
    elif entrance == "spin":
        rotation += 55*(1-eased)
        scale *= .65+.35*eased
        opacity = min(1,p*2)
    return dict(segments=segments, suffix=suffix, word=word, x=clamp(x,5,95), y=clamp(y,8,97),
                scale=clamp(scale,.35,2.65), rotation=rotation, opacity=opacity)


def ass_color(hex_color, opacity=100):
    r, g, b = hex_color[1:3], hex_color[3:5], hex_color[5:7]
    return f"&H{round(255*(1-opacity/100)):02X}{b}{g}{r}&".upper()


def ass_time(frame):
    cs = frame * 100 // 24
    return f"{cs//360000}:{cs//6000%60:02}:{cs//100%60:02}.{cs%100:02}"


def ass_text(text):
    # Text, including imported captions, never becomes ASS commands.
    text = text.replace("\\", "＼").replace("{", "｛").replace("}", "｝")
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    return "".join(c for c in text if c == "\n" or ord(c) >= 32).replace("\n", r"\N")


def frame_payload(data, style, w, h):
    """Quantized ASS transforms, smooth at 24fps; CSS uses the same values."""
    tags = ""
    if styled_position(style):
        scale = round(data["scale"]*100)
        # CSS positive angles are clockwise; ASS uses counter-clockwise.
        fixed = style["mode"] == "build_left"
        x = data["x"]
        tags = ((r"{\an1\pos(" if fixed else r"{\an2\pos(") + f'{x*w/100:.1f},{data["y"]*h/100:.1f})'
                + rf'\fscx{scale}\fscy{scale}\frz{-data["rotation"]:.1f}' + "}")
    opacity = data["opacity"]
    alpha = round((1-opacity)*255)
    box_alpha = round(255*(1-opacity*style["backgroundOpacity"]/100))
    # ASS's Box style uses the outline channel for its background fill.
    caption_alpha = rf"{{\1a&H{alpha:02X}&\3a&H{alpha:02X}&}}" if alpha else ""
    bg_alpha = rf"{{\3a&H{box_alpha:02X}&}}" if alpha else ""
    plain = "".join(ass_text(s) for s,_ in data["segments"])
    coloured = []
    accent, base = (ass_color(style[k]) for k in ("accentColor","color"))
    for s,active in data["segments"]:
        if active:
            coloured.append(r"{\1c"+accent[:2]+accent[4:]+"}"+ass_text(s)
                            +r"{\1c"+base[:2]+base[4:]+"}")
        else:
            coloured.append(ass_text(s))
    if data.get("suffix"):
        suffix = ass_text(data["suffix"])
        plain += suffix
        coloured.append(r"{\alpha&HFF&}"+suffix)
    return tags+bg_alpha+plain, tags+caption_alpha+"".join(coloured)


def write_ass(path, rows, style, width, height, left, right, volume=None):
    """Absolute frame timings ensure no restart at picture cuts or test IN."""
    # Preserve backwards compatibility for direct calls using pre-animation settings.
    style = dict(DEFAULTS, **style)
    unit = min(width, height) / 720
    size = min(width, height) * style["size"] / 100
    outline = style["outline"] * unit
    margin = round(width * .055)
    bottom = round(height * .06)
    font = FAMILIES[style["family"]]
    primary = ass_color(style["color"])
    edge = ass_color(style["outlineColor"])
    bg = ass_color(style["backgroundColor"], style["backgroundOpacity"])
    bold, italic = -int(style["bold"]), -int(style["italic"])

    def line(name, colour, border, thickness, outline_colour):
        return (f"Style: {name},{font},{size:.3f},{colour},{colour},{outline_colour},&H00000000,"
                f"{bold},{italic},0,0,100,100,0,0,{border},{thickness:.3f},0,2,{margin},{margin},{bottom},1\n")

    events = []
    def add(first, last, payload):
        timing = f"{ass_time(first-left)},{ass_time(last-left)}"
        if style["backgroundOpacity"]:
            events.append(f"Dialogue: 0,{timing},Box,,0,0,0,,{payload[0]}\n")
        events.append(f"Dialogue: 1,{timing},Caption,,0,0,0,,{payload[1]}\n")

    for row in rows:
        first = max(left, math.ceil(row["start"]*24 - 1e-7))
        last = min(right, math.ceil(row["end"]*24 - 1e-7))
        if first >= last:
            continue
        if not dynamic(style):
            text = ass_text(row["text"])
            add(first,last,(text,text))
            continue
        payload, begin = None, first
        react = bool(volume and any(style[k] for k in MOTION_KEYS))
        for frame in range(first,last):
            data = caption_frame(row,frame,style,volume(frame/24) if react else 0.)
            new = frame_payload(data,style,width,height)
            if new != payload:
                if payload is not None:
                    add(begin,frame,payload)
                begin,payload = frame,new
        if payload is not None:
            add(begin,last,payload)
    if not events:
        return False
    path.write_text(
        f"[Script Info]\nScriptType: v4.00+\nPlayResX: {width}\nPlayResY: {height}\n"
        "WrapStyle: 0\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour,"
        " Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow,"
        " Alignment, MarginL, MarginR, MarginV, Encoding\n"
        + line("Box", "&HFFFFFFFF", 3, max(size*.14, outline+1), bg)
        + line("Caption", primary, 1, outline, edge)
        + "\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
        + "".join(events), encoding="utf-8")
    return True
