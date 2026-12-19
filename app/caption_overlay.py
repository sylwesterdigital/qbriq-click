"""Validated caption styling and safe FFmpeg/ASS subtitle rendering."""
import math
import re

DEFAULTS = dict(visible=True, burnIn=False, size=4.5, color="#ffffff",
                family="sans", bold=True, italic=False, outline=1.5,
                outlineColor="#000000", backgroundColor="#000000", backgroundOpacity=55)
FAMILIES = {"sans": "sans-serif", "serif": "serif", "mono": "monospace"}


def normalize_style(raw):
    from model import check
    check(isinstance(raw, dict), "Invalid caption appearance.")
    result = dict(DEFAULTS)
    for key in ("visible", "burnIn", "bold", "italic"):
        if key in raw:
            check(type(raw[key]) is bool, "Invalid caption option.")
            result[key] = raw[key]
    for key, low, high in (("size", 2, 9), ("outline", 0, 6), ("backgroundOpacity", 0, 100)):
        value = raw.get(key, result[key])
        check(type(value) in (int, float) and math.isfinite(value) and low <= value <= high,
              "Caption appearance is out of range.")
        result[key] = value
    for key in ("color", "outlineColor", "backgroundColor"):
        value = raw.get(key, result[key])
        check(isinstance(value, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", value), "Invalid caption colour.")
        result[key] = value.lower()
    family = raw.get("family", result["family"])
    check(isinstance(family, str) and family in FAMILIES, "Choose a supported caption font.")
    result["family"] = family
    return result


def current_rows(state, assets):
    """Only use caption timings that belong to this edited soundtrack."""
    from media import soundtrack
    draft = state.get("storyboard") or {}
    return draft.get("captions", []) if draft.get("source") == soundtrack(state, assets) else []


def ass_color(hex_color, opacity=100):
    r, g, b = hex_color[1:3], hex_color[3:5], hex_color[5:7]
    return f"&H{round(255*(1-opacity/100)):02X}{b}{g}{r}".upper()


def ass_time(frame):
    # Floor the centisecond timestamp for a frame boundary. The previous 24fps
    # frame is more than 1 centisecond away, so no frame changes ownership.
    cs = frame * 100 // 24
    return f"{cs//360000}:{cs//6000%60:02}:{cs//100%60:02}.{cs%100:02}"


def ass_text(text):
    # User text is not ASS markup. Neutralize override braces and backslash
    # commands before introducing our own line break sequences.
    text = text.replace("\\", "＼").replace("{", "｛").replace("}", "｝")
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    return "".join(c for c in text if c == "\n" or ord(c) >= 32).replace("\n", r"\N")


def write_ass(path, rows, style, width, height, left, right):
    """Produce a per-shot subtitle file. Times are absolute frame indices."""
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
    for row in rows:
        # Half-open intervals, matching the preview's start <= playhead < end.
        first = max(left, math.ceil(row["start"]*24 - 1e-7))
        last = min(right, math.ceil(row["end"]*24 - 1e-7))
        if first >= last:
            continue
        timing = f"{ass_time(first-left)},{ass_time(last-left)}"
        text = ass_text(row["text"])
        if style["backgroundOpacity"]:
            events.append(f"Dialogue: 0,{timing},Box,,0,0,0,,{text}\n")
        events.append(f"Dialogue: 1,{timing},Caption,,0,0,0,,{text}\n")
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
