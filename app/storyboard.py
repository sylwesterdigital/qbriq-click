"""Lyrics storyboard planning and provider integration. Includes optional local image generation."""

import json
import math
import time
import tempfile
import subprocess
import sys
from pathlib import Path

import media
import xai
import openai_images
import dreamshaper
from model import Problem, check, dumps, mapping, media_add, normalize, number, record, uid

KINDS = ("caption", "align", "storyboard")
MAX_CAPTIONS = 600
MAX_TEXT = 600
MAX_IMAGE_PROMPT = 10000
PREVIEW_SIZES = {
    "16:9": (768, 432), "9:16": (432, 768), "4:3": (640, 480),
    "3:4": (480, 640), "1:1": (512, 512), "21:9": (896, 384),
}
DEFAULT_STYLE = "Photorealistic cinematic music video, consistent characters, visual world, palette and lighting."


def music(state, assets):
    return media.soundtrack(state, assets)


def length(clips):
    return round(sum(c["duration"] for c in clips), 3)


def captions(raw, duration):
    check(isinstance(raw, list) and len(raw) <= MAX_CAPTIONS, "Use up to 600 captions.")
    rows, previous = [], 0
    for row in raw:
        check(isinstance(row, dict), "Invalid caption.")
        start = number(row.get("start"), 0, duration)
        end = number(row.get("end"), 0, duration)
        text = row.get("text")
        check(start >= previous - 0.00001 and end >= start + 0.049,
              "Caption times must be in order, without overlap, and at least 0.05 seconds long.")
        check(isinstance(text, str) and 0 < len(text.strip()) <= MAX_TEXT,
              "Each caption needs text of up to 600 characters.")
        rows.append(dict(start=start, end=end, text=text.strip(), estimated=row.get("estimated") is True))
        previous = end
    return rows


def local_settings(raw, legacy=False):
    try:
        return dreamshaper.settings(raw, legacy=legacy)
    except ValueError as exc:
        raise Problem(str(exc)) from exc


def normalize_draft(raw, assets):
    check(isinstance(raw, dict), "Invalid storyboard.")
    # Reuse the ordinary timeline validator for the saved soundtrack snapshot.
    check(isinstance(raw.get("source"), list), "Missing storyboard audio source.")
    source = normalize({"music": raw["source"]}, assets)["music"]
    duration = length(source)
    group = raw.get("group", 1)
    quality = raw.get("quality", "hd")
    style = raw.get("style", DEFAULT_STYLE)
    lyrics = raw.get("lyrics", "")
    check(type(group) is int and 1 <= group <= 60, "Choose 1–60 captions per image.")
    check(quality in ("preview", "hd"), "Choose a storyboard resolution.")
    check(isinstance(style, str) and len(style.strip()) <= 2500, "Visual direction is limited to 2,500 characters.")
    check(isinstance(lyrics, str) and len(lyrics) <= 24000, "Lyrics are limited to 24,000 characters.")
    model = raw.get("model", "meta")
    check(model in ("meta",) + xai.MODELS + openai_images.MODELS + (dreamshaper.MODEL,), "Unsupported storyboard model.")
    return dict(**({"model": model} if model != "meta" else {}), source=source, captions=captions(raw.get("captions", []), duration), group=group,
                quality=quality, style=style.strip(), lyrics=lyrics, refs=model in ("meta", xai.IMAGE, dreamshaper.MODEL) and raw.get("refs") is True,
                continuity=model in ("meta", xai.IMAGE, dreamshaper.MODEL) and raw.get("continuity") is True,
                **(local_settings(raw) if model == dreamshaper.MODEL else {}))


def plan(draft):
    """One contiguous image clip per group; first image covers intro, final covers outro."""
    rows, count, duration = draft["captions"], draft["group"], length(draft["source"])
    groups = [rows[i:i+count] for i in range(0, len(rows), count)]
    check(0 < len(groups) <= 180, "Choose a caption grouping that produces 1–180 images.")
    shots = []
    for index, group in enumerate(groups):
        start = groups[index][0]["start"] if index else 0
        end = groups[index+1][0]["start"] if index+1 < len(groups) else duration
        check(end-start >= 0.09999, "Image cuts must be at least 0.1 seconds apart. Group more captions.")
        shots.append(dict(start=start, duration=round(end-start, 3),
                          text="\n".join(c["text"] for c in group)[:6000]))
    if xai.video(draft.get("model")):
        # Match each caption group to 1–15 second generated clips. Longer spans
        # become successive clips, while fractional timeline spans are trimmed.
        segments=[]
        for shot in shots:
            consumed=0
            while consumed < shot["duration"] - .00001:
                duration=round(min(15, shot["duration"]-consumed),3)
                # Avoid an unplaceable sub-0.1s tail by splitting the prior span.
                if 0 < shot["duration"]-consumed-15 < .09999:
                    duration=round(shot["duration"]-consumed-.1,3)
                segments.append(dict(start=round(shot["start"]+consumed,3),duration=duration,
                                     text=shot["text"],seconds=max(1,math.ceil(duration-1e-8))))
                consumed=round(consumed+duration,3)
        check(len(segments)<=180,"Group fewer cuts or shorten the soundtrack: at most 180 video clips.")
        return segments
    return shots


def batch_price(draft, shots):
    if draft.get("model") == dreamshaper.MODEL:
        return 0
    if draft.get("model") in openai_images.MODELS:
        return None  # variable token billing, never represent as free
    return xai.price(draft.get("model","meta"), draft["quality"], shots)


def price_for_caption(source):
    # $0.18/hour; round up when representing the estimate in integer USD cents.
    return math.ceil(length(source) / 200)


def playhead_placement(shots, assets, start, duration):
    """Prepare a contiguous picture edit without moving any existing footage."""
    start_ms, duration_ms = round(start * 1000), round(duration * 1000)
    end_ms = start_ms + duration_ms
    total_ms = sum(round(c["duration"] * 1000) for c in shots)
    check(0 <= start_ms and duration_ms >= 100 and end_ms <= 1200000,
          "Choose a range of at least 0.1 seconds inside the 20-minute timeline.")
    out = []

    def preserve(lo, hi):
        cursor = 0
        for clip in shots:
            finish = cursor + round(clip["duration"] * 1000)
            a, b = max(lo, cursor), min(hi, finish)
            if b > a:
                still = assets[clip["id"]]["kind"] == "image"
                offset = 0 if still else round(clip["start"] + (a - cursor) / 1000 * clip.get("speed", 1), 3)
                out.append(dict(clip, start=offset, duration=(b-a)/1000))
            cursor = finish
            if cursor >= hi:
                break

    preserve(0, min(start_ms, total_ms))
    if start_ms > total_ms:
        out.append(dict(slot="gap", start=0, duration=(start_ms-total_ms)/1000))
    index = len(out)
    out.append(dict(slot="generated", start=0, duration=duration_ms/1000))
    preserve(end_ms, total_ms)
    check(len(out) <= 1200 and all(c["duration"] >= .1 for c in out),
          "This range leaves a clip or gap shorter than 0.1 seconds or exceeds 1200 shots. Adjust the playhead or duration.")
    return out, index


def timeline_gap_asset(store, pid, owner):
    """Provide one project-owned black spacer for gaps, including across reloads."""
    info = None
    try:
        with store.db(True) as db:
            row = db.execute("SELECT state FROM projects WHERE id=? AND owner=?", (pid, owner)).fetchone()
            check(row, "Project unavailable.", 404)
            for item in mapping(db, pid).values():
                if (item.get("origin") == "timeline-gap" and item.get("kind") == "image"
                        and (store.files/item["file"]).is_file()
                        and (store.files/(item["id"]+".thumb.jpg")).is_file()):
                    return item
            store.require_space(db, owner)
            with tempfile.TemporaryDirectory(dir=store.root) as folder:
                path = Path(folder)/"black.png"
                # Small solid black source; the existing trusted ingestion path creates both JPEGs.
                media.ff("-f", "lavfi", "-i", "color=c=black:s=32x32", "-frames:v", "1", path)
                info = media.ingest(path, "image", store.files, uid(), json.loads(row["state"])["ratio"])
            info.update(name="Black timeline gap", origin="timeline-gap")
            store.require_space(db, owner, info["size"])
            media_add(db, pid, info)
            record(db, pid, "Created black timeline gap")
        return info
    except Exception:
        if info:
            (store.files/info["file"]).unlink(missing_ok=True)
            (store.files/(info["id"]+".thumb.jpg")).unlink(missing_ok=True)
        raise


def direct_image_task(plan):
    return bool(plan and (plan[0].get("clipImage") or plan[0].get("playheadImage")))


def enqueue_task(kind, state, assets, obj):
    source = music(state, assets)
    if kind == "storyboard" and ("clipImage" in obj or "playheadImage" in obj):
        check(not ("clipImage" in obj and "playheadImage" in obj), "Choose one image placement.")
        at_head = "playheadImage" in obj
        target = obj["playheadImage"] if at_head else obj["clipImage"]
        check(isinstance(target, dict), "Invalid image placement.")
        if at_head or "timeline" in target:
            check(normalize({"shots": target.get("timeline")}, assets)["shots"] == state["shots"],
                  "The picture track changed. Select the placement again.", 409)
        if at_head:
            start = number(target.get("start"), 0, 1200)
            duration = number(target.get("duration"), .1, 1200)
            placement, index = playhead_placement(state["shots"], assets, start, duration)
            target_data = dict(playheadImage=dict(timeline=state["shots"], project=obj.get("project"),
                                                  placement=placement, index=index))
        else:
            index = target.get("index")
            check(type(index) is int and 0 <= index < len(state["shots"]), "Select an image clip.")
            clip = state["shots"][index]
            check(clip["id"] == target.get("id") and assets[clip["id"]]["kind"] == "image", "Image clip changed.")
            start = round(sum(c["duration"] for c in state["shots"][:index]),3)
            duration = clip["duration"]
            target_data = dict(clipImage=dict(index=index, clip=clip.copy(), timeline=state["shots"], project=obj.get("project")))
        model = obj.get("model", "meta")
        check(model in ("meta",) + xai.MODELS + openai_images.MODELS + (dreamshaper.MODEL,) and not xai.video(model), "Choose an image model.")
        prompt = obj.get("imagePrompt")
        check(isinstance(prompt, str) and 0 < len(prompt.strip()) <= MAX_IMAGE_PROMPT, f"Enter an image prompt (up to {MAX_IMAGE_PROMPT} characters).")
        quality = obj.get("quality", "hd")
        check(quality in ("preview", "hd"), "Invalid quality.")
        refs = obj.get("imageRefs", [])
        check(isinstance(refs, list) and len(refs) <= 10 and all(isinstance(i,str) and i in assets and assets[i]["kind"] == "image" for i in refs), "Invalid image references.")
        check(not refs or (model in ("meta", xai.IMAGE, dreamshaper.MODEL) and len(refs) <= (1 if model == dreamshaper.MODEL else 5 if model == xai.IMAGE else 10)), "Use one source image for DreamShaper, up to five for Grok Imagine 2.0, or up to ten for Meta.")
        state["refs"] = list(dict.fromkeys(refs))
        draft = dict(model=model, source=source, captions=[], group=1, quality=quality, style=prompt.strip(), lyrics="", refs=bool(refs), continuity=False,
                     **(local_settings(obj) if model == dreamshaper.MODEL else {}))
        state["storyboard"] = draft
        shots = [dict(start=start, duration=duration, text=prompt.strip(), **target_data)]
        state["storyboardTask"] = {"plan": shots}
        state["storyboardResult"] = {"images": []}
        return batch_price(draft, shots)
    check(length(source) >= 0.1, "Add a soundtrack to the timeline first.")
    if kind == "caption":
        engine = obj.get("engine", "meta")
        check(engine in ("meta", "whisper"), "Choose a caption engine.")
        language = obj.get("language", "auto")
        check(language in ("auto", "pl", "en", "de", "fr", "es"), "Choose a caption language.")
        state["storyboardTask"] = dict(engine=engine, language=language)
        return 0 if engine == "whisper" else price_for_caption(source)
    draft = state.get("storyboard")
    check(draft and draft["captions"], "Review and save some captions first.")
    check(draft["source"] == source, "The soundtrack changed. Transcribe again or review caption timing.")
    if kind == "align":
        lyrics = obj.get("lyrics")
        check(isinstance(lyrics, str) and 0 < len(lyrics.strip()) <= 24000,
              "Paste or import up to 24,000 characters of source lyrics.")
        state["storyboardTask"] = {"lyrics": lyrics.strip()}
        return None  # token-billed, never display as free
    single = obj.get("captionIndex")
    if single is not None:
        check(type(single) is int and 0 <= single < len(draft["captions"]), "Invalid caption selection.")
        check(not xai.video(draft.get("model")), "Choose an image model for a single caption.")
        row = draft["captions"][single]
        check(row["end"] - row["start"] >= .09999, "Caption must last at least 0.1 seconds.")
        shots = [dict(start=row["start"], duration=round(row["end"]-row["start"],3), text=row["text"], singleCaption=single)]
    else:
        shots = plan(draft)
    if draft["refs"]:
        images = [i for i in state["refs"] if assets[i]["kind"] == "image"]
        check(len(images) <= (1 if draft.get("model") == dreamshaper.MODEL else (5 if draft.get("model") == xai.IMAGE else 10) - int(draft["continuity"])),
              "Too many references for the selected model and continuity setting.")
    state["storyboardTask"] = {"plan": shots}
    state["storyboardResult"] = {"images": []}
    return batch_price(draft, shots)


def turn_captions(turns, offset, duration):
    """Retain detected turn timestamps. Split long turns into estimated phrase timings."""
    check(isinstance(turns, list), "Caption engine returned no timestamped transcription.")
    items = []
    for turn in turns:
        if not isinstance(turn, dict):
            continue
        start, end, text = turn.get("startMs"), turn.get("endMs"), turn.get("transcript")
        if type(start) not in (int, float) or type(end) not in (int, float) or not (
            math.isfinite(start) and math.isfinite(end)
        ) or not isinstance(text, str) or not text.strip():
            continue
        start = round(max(0, min(duration, start / 1000)), 3)
        end = round(max(0, min(duration, end / 1000)), 3)
        if end - start < .05:
            continue
        items.append((start, end, text.strip()))
    items.sort(key=lambda x: x[0])
    rows, last = [], 0
    for start, end, text in items:
        start = max(start, last)
        if end - start < .05:
            continue
        words = text.split()
        # Turn-level timestamps cannot accurately time every lyric line.
        # For especially long turns use estimated subphrases and mark them for review.
        parts = [words[i:i+12] for i in range(0, len(words), 12)] if end-start > 8 and len(words) > 12 else [words]
        for i, part in enumerate(parts):
            a = start + (end-start) * i / len(parts)
            b = start + (end-start) * (i+1) / len(parts)
            if b-a < .05:
                break
            rows.append(dict(start=round(offset+a, 3), end=round(offset+b, 3),
                             text=" ".join(part)[:MAX_TEXT], estimated=len(parts) > 1))
        last = end
    return rows


def whisper_transcribe(wav, tmp, language):
    from motion_stage.personas.speech import executable
    cli = executable()
    if not cli:
        # Provision in the managed Python environment only when explicitly requested.
        try:
            subprocess.run([sys.executable, "-m", "pip", "install", "--disable-pip-version-check",
                            "openai-whisper==20250625"], check=True, timeout=900)
        except (subprocess.SubprocessError, OSError) as exc:
            raise Problem("Local Whisper provisioning failed. Check runtime logs; no Meta request sent.") from exc
        cli = executable()
    check(cli, "Local Whisper runtime unavailable; no Meta request sent.")
    cmd = [cli, str(wav), "--model", "base", "--device", "cpu", "--fp16", "False",
           "--task", "transcribe", "--output_format", "json", "--output_dir", str(tmp),
           "--verbose", "False", "--condition_on_previous_text", "False"]
    if language != "auto":
        cmd += ["--language", language]
    try:
        subprocess.run(cmd, check=True, timeout=1800)
        data = json.loads((tmp / (wav.stem + ".json")).read_text())
        return [{"startMs": r["start"]*1000, "endMs": r["end"]*1000, "transcript": r["text"]}
                for r in data["segments"]]
    except (subprocess.SubprocessError, OSError, ValueError, KeyError, TypeError) as exc:
        raise Problem("Local Whisper transcription failed. Check runtime logs; no Meta request sent.") from exc


def transcribe_step(client, worker, job, state, assets, tmp):
    source = music(state, assets)
    duration = length(source)
    # 540s at 16kHz mono PCM is below the 32 MB and 10 minute API limits.
    result = state.setdefault("storyboardResult", {"captions": [], "parts": 0})
    n = result["parts"]
    local = state.get("storyboardTask", {}).get("engine") == "whisper"
    chunk = 180 if local else 540
    steps = math.ceil(duration / chunk)
    check(n < steps, "Transcription has already completed.")
    start = n*chunk
    seconds = min(chunk, duration-start)
    worker.event(job["id"], "Preparing soundtrack", f"part {n+1}/{steps}")
    worker.change(job["id"], status="preparing", message=f"Mixing soundtrack · part {n+1}/{steps}")
    mixed, wav = tmp / "mix.wav", tmp / "speech.wav"
    media.write_audio(source, assets, worker.store.files, mixed, start, seconds)
    media.ff("-i", mixed, "-ac", 1, "-ar", 16000, "-c:a", "pcm_s16le", "-map_metadata", "-1", wav)
    worker.event(job["id"], "Transcribing with local Whisper" if local else "Transcribing with Muse Voice", f"part {n+1}/{steps}")
    worker.change(job["id"], status="preparing" if local else "submitting", message=f"Transcribing with {'Local Whisper' if local else 'Muse Voice'} · part {n+1}/{steps}")
    response = {"turns": whisper_transcribe(wav, tmp, state["storyboardTask"]["language"])} if local else client.transcribe(wav)
    rows = result["captions"] + turn_captions(response.get("turns"), start, seconds)
    check(len(rows) <= MAX_CAPTIONS, "More than 600 captions detected. Use a shorter soundtrack.")
    result["captions"] = captions(rows, duration)
    result["parts"] = n+1
    result["totalParts"] = steps
    done = n+1 == steps
    check(not done or rows, "No timestamped vocals detected. Import SRT/VTT or enter captions manually.")
    worker.change(job["id"], state=dumps(state), status="completed" if done else "waiting",
                  due=time.time(), message=f"{len(rows)} captions ready" if done else f"Transcribed part {n+1}/{steps}")
    worker.event(job["id"], "Transcription saved", f"part {n+1}/{steps} · {len(rows)} captions")


def align(client, state):
    rows = state["storyboard"]["captions"]
    reply = client.correct_lyrics(rows, state["storyboardTask"]["lyrics"])
    check(isinstance(reply, list) and len(reply) == len(rows),
          "Muse Spark did not return one correction per caption. The original captions are unchanged.")
    fixed = [dict(row, text=text) for row, text in zip(rows, reply)]
    return {"captions": captions(fixed, length(state["storyboard"]["source"]))}


def size_for(draft, ratio):
    if draft.get("model") == dreamshaper.MODEL:
        return dreamshaper.size_for(draft["quality"], ratio)
    if draft.get("model") in openai_images.MODELS:
        return openai_images.SIZES[ratio]
    w, h = PREVIEW_SIZES[ratio] if draft["quality"] == "preview" else media.SIZES[ratio]
    return f"{w}x{h}"


def image_prompt(draft, shots, index, references, previous):
    p = shots[index]
    if draft.get("model") == dreamshaper.MODEL:
        # CLIP has a short context; foreground the actual scene rather than generic instructions.
        return draft["style"] if p.get("clipImage") or p.get("playheadImage") else p["text"] + ". " + (draft["style"] or DEFAULT_STYLE)
    text = (draft["style"] or DEFAULT_STYLE) + "\n"
    if p.get("clipImage") or p.get("playheadImage"):
        return text + ("Use " + ", ".join(f"@Image{i+1}" for i in range(references)) + " as visual references." if references else "")
    if references:
        text += "Use " + ", ".join(f"@Image{i+1}" for i in range(references)) + " as visual direction for the world and characters.\n"
    if previous:
        text += f"Use @Image{references+1} to maintain visual continuity from the previous scene, with a new composition for this scene.\n"
    text += (f"Create one distinct cinematic still for scene {index+1} of {len(shots)}. "
             "Interpret the following lyric fragment visually. Compose an image for a music video, avoiding captions or printed lyrics.\n"
             f"Lyric fragment:\n{p['text']}")
    return text


def image_generation(draft, shots, index, refs=(), previous=None, submitted=None):
    """Keep the editable creative prompt separate from automatically added reference instructions."""
    prompt = draft["style"] if shots[index].get("clipImage") or shots[index].get("playheadImage") else image_prompt(draft, shots, index, 0, False).strip()
    if submitted is None:
        submitted = image_prompt(draft, shots, index, len(refs), bool(previous))
        if draft.get("model") == xai.IMAGE and (refs or previous):
            submitted = submitted.replace("@Image", "source image ")
    return dict(prompt=prompt, submittedPrompt=submitted, model=draft.get("model", "meta"),
                quality=draft["quality"], references=list(refs) + ([previous] if previous else []),
                **(local_settings(draft, legacy=True) if draft.get("model") == dreamshaper.MODEL else {}))


def restore_image_generations(db, pid, assets):
    """Recover pre-v0.2.63 prompts from project-owned job snapshots, without new provider calls."""
    missing = {i for i, a in assets.items() if a.get("kind") == "image" and
               a.get("origin") == "storyboard" and not a.get("imageGeneration")}
    if not missing:
        return assets
    for row in db.execute("SELECT state FROM jobs WHERE project=? AND kind='storyboard' ORDER BY created DESC", (pid,)):
        state = json.loads(row["state"])
        ids = state.get("storyboardResult", {}).get("images", [])
        if not missing.intersection(ids):
            continue
        draft = state.get("storyboard")
        shots = state.get("storyboardTask", {}).get("plan", [])
        if not draft or xai.video(draft.get("model")):
            continue
        refs = [i for i in state.get("refs", []) if assets.get(i, {}).get("kind") == "image"] if draft.get("refs") else []
        for index, ident in enumerate(ids):
            if ident not in missing or index >= len(shots):
                continue
            previous = ids[index-1] if draft.get("continuity") and index else None
            assets[ident]["imageGeneration"] = image_generation(draft, shots, index, [] if previous and draft.get("model") == dreamshaper.MODEL else refs, previous)
            missing.remove(ident)
        if not missing:
            break
    return assets


def image_step(client, worker, job, state, assets, tmp):
    """One request per step; commit each image before scheduling the next."""
    draft = state["storyboard"]
    shots = state["storyboardTask"]["plan"]
    result = state["storyboardResult"]
    ids = result["images"]
    index = len(ids)
    check(index < len(shots), "Storyboard has already completed.")
    with worker.store.db() as db:
        worker.store.require_space(db, job["owner"])
    user_images = [i for i in state["refs"] if assets[i]["kind"] == "image"] if draft["refs"] else []
    handles = json.loads(job["files"] or "[]")
    worker.change(job["id"], status="preparing", message=f"Preparing image {index+1}/{len(shots)}")
    if not handles and user_images:
        handles = [client.upload(worker.store.files / assets[i]["file"]) for i in user_images]
        worker.change(job["id"], files=dumps(handles))
    use_previous = draft["continuity"] and bool(ids)
    inputs = list(handles)
    if use_previous:
        previous_handle = client.upload(worker.store.files / assets[ids[-1]]["file"])
        if draft.get("model") == dreamshaper.MODEL:
            inputs = [previous_handle]
            user_images = []
        else:
            inputs.append(previous_handle)
    prompt = image_prompt(draft, shots, index, len(handles), use_previous)
    worker.event(job["id"], draft.get("model", "Muse Image 2"), f"image {index+1}/{len(shots)} · {size_for(draft, state['ratio'])}")
    worker.change(job["id"], status="submitting", message=f"Generating image {index+1}/{len(shots)}")
    output = tmp / "storyboard.webp"
    client.generate_image(prompt, size_for(draft, state["ratio"]), job["owner"], inputs, output)
    info = media.ingest(output, "image", worker.store.files, uid(), state["ratio"])
    info.update(imageGeneration=image_generation(draft, shots, index, user_images, ids[-1] if use_previous else None, prompt),
                origin="storyboard", provider="local" if draft.get("model") == dreamshaper.MODEL else "openai" if draft.get("model") in openai_images.MODELS else "meta", model=draft.get("model", "meta"), name=f"Storyboard {index+1:03d} · " + shots[index]["text"].replace("\n", " ")[:56])
    try:
        with worker.store.db(True) as db:
            worker.store.require_space(db, job["owner"], info["size"])
            media_add(db, job["project"], info)
            ids.append(info["id"])
            done = len(ids) == len(shots)
            db.execute(
                "UPDATE jobs SET state=?,status=?,output=?,message=?,due=?,updated=? WHERE id=?",
                (dumps(state), "completed" if done else "waiting", info["id"],
                 f"{len(ids)}/{len(shots)} images ready" if done else f"Saved {len(ids)}/{len(shots)} images",
                 time.time(), time.time(), job["id"]),
            )
            if done:
                record(db, job["project"], f"Generated {len(ids)} storyboard images")
    except Exception:
        (worker.store.files / info["file"]).unlink(missing_ok=True)
        (worker.store.files / (info["id"]+".thumb.jpg")).unlink(missing_ok=True)
        raise
    worker.event(job["id"], "Storyboard image saved", f"{len(ids)}/{len(shots)}")


def run(client, worker, job, state, assets, tmp):
    # A synchronous billable POST might have succeeded just before a crash.
    check(job["status"] != "submitting",
          "Request interrupted. Check Meta before retrying to avoid another charge.")
    if job["kind"] == "storyboard":
        image_step(client, worker, job, state, assets, tmp)
        return
    if job["kind"] == "caption":
        transcribe_step(client, worker, job, state, assets, tmp)
        return
    worker.event(job["id"], "Aligning lyrics with Muse Spark")
    worker.change(job["id"], status="submitting", message="Correcting captions with lyrics")
    result = align(client, state)
    state["storyboardResult"] = result
    worker.change(job["id"], state=dumps(state), status="completed",
                  message=f"{len(result['captions'])} captions ready")
    worker.event(job["id"], "Captions ready", f"{len(result['captions'])} captions")


def xai_step(client, worker, job, state, assets, tmp):
    draft=state["storyboard"]
    model=draft["model"]
    shots=state["storyboardTask"]["plan"]
    ids=state["storyboardResult"]["images"]
    index=len(ids)
    check(index < len(shots), "Storyboard already complete.")
    shot=shots[index]
    is_video=xai.video(model)
    label="video" if is_video else "image"
    task=state["storyboardTask"]
    remote=job["remote"]
    ready=task.get("xaiReady")
    if remote or ready:
        # Old jobs used the documented global endpoint. New jobs persist the
        # verified base so a paid request is never polled or replayed elsewhere.
        client.base=task.get("xaiBase",xai.API)
    if not remote and not ready:
        check(job["status"]!="submitting","Submission interrupted. Check xAI Console before retrying to avoid another charge.")
        with worker.store.db() as db:
            worker.store.require_space(db,job["owner"])
        base=task.get("xaiBase")
        if base not in xai.BASES:
            worker.change(job["id"],status="preparing",message=f"Checking xAI model access · {model}")
            worker.event(job["id"],"Checking xAI model access",model)
            base=client.prepare(model,task.get("xaiPrefer"))
            check(base in xai.BASES, "Invalid xAI API endpoint.")
            task["xaiBase"]=base
            worker.change(job["id"],state=dumps(state))
            worker.event(job["id"],"xAI model verified",f"{model} · {base}")
        client.base=base
        refs = [i for i in state["refs"] if assets[i]["kind"] == "image"] if draft["refs"] else []
        previous = model == xai.IMAGE and draft["continuity"] and bool(ids)
        ref_ids = refs + ([ids[-1]] if previous else [])
        check(all(i in assets and assets[i]["kind"] == "image" for i in ref_ids), "A reference image is no longer available. Restore it before resuming.")
        paths = [worker.store.files / assets[i]["file"] for i in ref_ids]
        check(all(path.is_file() for path in paths), "A reference image file is missing. Restore it before resuming.")
        prompt=image_prompt(draft,shots,index,len(refs),previous)
        if paths:
            prompt = prompt.replace("@Image", "source image ")
        if is_video:
            prompt=prompt.replace("one distinct cinematic still","one distinct cinematic moving shot").replace("Compose an image","Compose a video")
            prompt+="\nNatural continuous motion and a coherent camera shot; no printed text."
        worker.change(job["id"],status="submitting",message=f"Submitting xAI {label} {index+1}/{len(shots)}")
        standard=not is_video
        worker.event(job["id"],"Submitting xAI",f"{model} · {index+1}/{len(shots)} · {base} · {'standard' if standard else 'deferred'}")
        args=(model,draft["quality"],state["ratio"],prompt,shot.get("seconds"))
        submitted=client.submit(*args,standard=True,references=paths) if paths else (client.submit(*args,standard=True) if standard else client.submit(*args))
        if isinstance(submitted,dict):
            # Persist the paid synchronous result before download/import. A resume
            # can save it without another generation even if the import fails.
            task["xaiReady"]=submitted
            worker.change(job["id"],state=dumps(state),status="queued",due=time.time(),
                          message=f"xAI {label} {index+1}/{len(shots)} ready to download",attempts=0)
        else:
            worker.change(job["id"],remote=submitted,status="queued",due=time.time()+5,
                          message=f"xAI {label} {index+1}/{len(shots)} queued",attempts=0)
        return
    response={"status":"done","data":[ready]} if ready else client.poll(model,remote)
    status=response.get("status")
    if status in ("pending","queued","in_progress","processing"):
        worker.change(job["id"],status="in_progress",due=time.time()+5,
                      message=f"xAI rendering {label} {index+1}/{len(shots)}",attempts=0)
        return
    if status=="failed":
        worker.change(job["id"],remote=None)
        raise Problem("xAI reported generation failure. Review the provider console before resuming.")
    check(status=="done","Unexpected xAI status. Resume the saved request rather than submitting again.")
    with worker.store.db() as db:
        worker.store.require_space(db,job["owner"])
    entry=response.get("video") if is_video else (response.get("data") or [{}])[0]
    check(isinstance(entry,dict), "xAI returned no media.")
    check(entry.get("respect_moderation") is not False,"xAI did not return an approved media result.")
    output=tmp/("story.mp4" if is_video else "story.jpg")
    worker.change(job["id"],status="downloading",message=f"Downloading xAI {label} {index+1}/{len(shots)}")
    client.download(entry.get("url"),output,model)
    if is_video:
        v,a,d=media.probe(output)
        check(v and d>0,"xAI returned an invalid video.")
        if d<shot["duration"]:
            # Keep all requested timeline duration even if provider is a frame short.
            extended=tmp/"extended.mp4"
            media.ff("-i",output,"-vf",f"tpad=stop_mode=clone:stop_duration={shot['duration']-d+.1:.6f}",
                     "-an","-t",f"{shot['duration']+.042:.6f}",*media.CODEC,extended)
            output=extended
    info=media.ingest(output,label,worker.store.files,uid(),state["ratio"],native=is_video)
    if not is_video:
        refs = [i for i in state["refs"] if assets[i]["kind"] == "image"] if draft["refs"] else []
        previous = ids[-1] if draft["continuity"] and ids else None
        info["imageGeneration"] = image_generation(draft, shots, index, refs, previous)
    info.update(origin="storyboard",provider="xai",model=model,
                name=f"Storyboard {index+1:03d} · "+shot["text"].replace("\n"," ")[:56])
    try:
        with worker.store.db(True) as db:
            worker.store.require_space(db,job["owner"],info["size"])
            media_add(db,job["project"],info)
            ids.append(info["id"])
            task.pop("xaiReady",None)
            done=len(ids)==len(shots)
            db.execute("""UPDATE jobs SET state=?,status=?,output=?,message=?,remote=NULL,due=?,updated=?,attempts=0
                          WHERE id=?""",(dumps(state),"completed" if done else "waiting",info["id"],
                          f"{len(ids)}/{len(shots)} {label} clips ready",time.time(),time.time(),job["id"]))
            if done:
                record(db,job["project"],f"Generated {len(ids)} xAI storyboard {label} clips")
    except Exception:
        (worker.store.files/info["file"]).unlink(missing_ok=True)
        (worker.store.files/(info["id"]+".thumb.jpg")).unlink(missing_ok=True)
        raise
    worker.event(job["id"],"Storyboard result saved",f"{len(ids)}/{len(shots)}")
