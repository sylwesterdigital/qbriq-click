"""Local DreamShaper image bursts. Encode each generated still once, then remux
the committed H.264 prefix into one growing, browser-readable MP4 asset."""
import json
import math
import secrets
import shutil
import time
from fractions import Fraction
from pathlib import Path

import dreamshaper
import media
import storyboard
from model import check, dumps, mapping, media_add, normalize, number, record, uid

MAX_IMAGES = 2400
FPS_CHOICES = (24, 30, 48, 60, 120, 240)


def ceil(value):
    return -(-value.numerator // value.denominator)


def frequency(raw):
    value = raw.get("frequency")
    unit = raw.get("unit")
    check(type(value) in (int, float) and math.isfinite(value) and value > 0 and
          unit in ("fps", "interval"), "Choose images per second or seconds per image.")
    rate = Fraction(str(value)) if unit == "fps" else 1 / Fraction(str(value))
    # Frequency is a timeline cadence, not a promise about inference throughput.
    check(Fraction(1, 50) <= rate <= 240, "Choose between one image per 50 seconds and 240 images per second.")
    return rate


def rate_for(task):
    return Fraction(task["rateNumerator"], task["rateDenominator"])


def recipe(task, generated=0):
    """Editable settings without media IDs; also works for older saved burst jobs."""
    return dict(prompt=task["prompt"], model=dreamshaper.MODEL, quality=task["quality"],
                frequency=float(rate_for(task)), unit="fps", continuity=task["continuity"],
                seed=(task["seed"]+generated)%2**32, **storyboard.local_settings(task,legacy=True))


def enqueue(state, assets, obj, pid):
    check(normalize({"shots": obj.get("timeline")}, assets)["shots"] == state["shots"],
          "Picture track changed. Reopen Burst.", 409)
    start = number(obj.get("start"), 0, 1200)
    duration = number(obj.get("duration"), .1, 1200)
    storyboard.playhead_placement(state["shots"], assets, start, duration)
    reference = obj.get("reference")
    check(isinstance(reference, str) and reference in assets and assets[reference]["kind"] == "image"
          and assets[reference].get("origin") != "timeline-gap", "Choose a source image for the burst.")
    prompt = obj.get("prompt")
    check(isinstance(prompt, str) and 0 < len(prompt.strip()) <= storyboard.MAX_IMAGE_PROMPT,
          "Enter a burst prompt.")
    quality = obj.get("quality", "preview")
    check(quality in ("preview", "hd"), "Choose preview or HD quality.")
    continuity = obj.get("continuity", "anchor")
    check(continuity in ("anchor", "previous"), "Choose fixed source or evolving reference.")
    rate = frequency(obj)
    count = ceil(Fraction(str(duration)) * rate)
    check(1 <= count <= MAX_IMAGES, f"This range needs {count} images. Reduce the range or frequency (maximum {MAX_IMAGES} per burst).")
    fps = next(f for f in FPS_CHOICES if f >= rate)
    seed = obj.get("seed")
    check(seed is None or type(seed) is int and 0 <= seed <= 4294967295, "Use a seed between 0 and 4294967295.")
    task = dict(project=pid, start=start, duration=duration, timeline=state["shots"],
                music=media.soundtrack(state, assets), ratio=state["ratio"], reference=reference,
                prompt=prompt.strip(), quality=quality, continuity=continuity,
                rateNumerator=rate.numerator, rateDenominator=rate.denominator, count=count, fps=fps,
                totalFrames=ceil(Fraction(str(duration)) * fps),
                seed=secrets.randbits(32) if seed is None else seed, **storyboard.local_settings(obj))
    # Frequent updates for sparse bursts; bounded checkpoint frequency for dense ones.
    task["checkpoint"] = 1 if rate <= 1 else max(1, ceil(rate / 10), math.ceil(count / 120))
    state["burstTask"] = task
    state["burstResult"] = dict(generated=0, encodedFrames=0, published=0, duration=0)
    return task


def require_space(store, db, owner, task):
    # Estimate compressed output conservatively; actual size is checked each publication.
    estimate = task["count"] * (400_000 if task["quality"] == "preview" else 800_000) + math.ceil(task["duration"] * 60_000) + 8 * 1024**2
    store.require_space(db, owner, estimate)
    store.require_disk(3 * estimate + 32 * 1024**2)


def workdir(store, jid):
    # IDs originate from validated jobs, never user-controlled path components.
    check(isinstance(jid, str) and len(jid) == 32 and all(c in "0123456789abcdef" for c in jid), "Invalid burst ID.")
    return store.root / "burst-work" / jid


def frame_path(folder, index):
    return folder / f"frame-{index:05d}.webp"


def part_path(folder, index):
    return folder / f"part-{index:05d}.h264"


def boundary(task, count):
    return min(task["totalFrames"], ceil(Fraction(count * task["fps"], 1) / rate_for(task)))


def encode_frame(source, dest, frames, task):
    check(frames > 0, "Invalid burst frame duration.")
    # All segments have matching dimensions, frame rate and AVC settings. Each
    # begins with an IDR, with no B frames; the raw stream can be remuxed losslessly.
    media.ff("-loop", "1", "-framerate", str(task["fps"]), "-i", source,
             "-an", "-frames:v", str(frames), "-vf", "setsar=1",
             *media.CODEC, "-bf", "0", "-g", str(task["fps"]),
             "-f", "h264", dest, timeout=180)


def cancelled(worker, ident):
    with worker.store.db() as db:
        row = db.execute("SELECT cancel_requested FROM jobs WHERE id=?", (ident,)).fetchone()
    return row is None or bool(row[0])


def preview_path(store, jid, state):
    n = state.get("burstResult", {}).get("generated", 0)
    return frame_path(workdir(store, jid), n-1) if n else None


def publish(worker, job, state, folder, final=False):
    """Stream-copy a checkpoint into the stable asset, never regenerate its prefix."""
    store, task, result = worker.store, state["burstTask"], state["burstResult"]
    n, frames, fps = result["generated"], result["encodedFrames"], task["fps"]
    if not n:
        return
    minimum = math.ceil(fps / 10)
    if frames < minimum and not final:
        return
    if result["published"] == n:
        return
    store.require_disk()
    # All completed parts are immutable and kept until finalization. Reassemble
    # without transcoding old generated frames. A stopped sub-0.1s prefix is
    # held to the minimum editor clip duration, without extra model requests.
    stream = folder / "checkpoint.h264"
    mp4 = folder / "checkpoint.mp4"
    extra = folder / "hold.h264"
    candidate = uid()
    info = None
    saved_result = result.copy()
    try:
        with stream.open("wb") as out:
            for i in range(n):
                with part_path(folder, i).open("rb") as part:
                    shutil.copyfileobj(part, out)
            if frames < minimum:
                encode_frame(frame_path(folder, n-1), extra, minimum-frames, task)
                with extra.open("rb") as part:
                    shutil.copyfileobj(part, out)
                frames = minimum
        media.ff("-fflags", "+genpts", "-framerate", str(fps), "-f", "h264", "-i", stream,
                 "-an", "-c:v", "copy", "-video_track_timescale", "240000",
                 "-movflags", "+faststart", mp4, timeout=180)
        info = media.ingest(mp4, "video", store.files, candidate, task["ratio"], native=True)
        # Codec/muxer timebase rounding is tiny; use the exact planned timeline length.
        duration = min(task["duration"], round(frames / fps, 3))
        check(info["duration"] + .003 >= duration, "The video checkpoint is shorter than its intended range.")
        output = job["output"] or candidate
        previous = None
        with store.db(True) as db:
            if output != candidate:
                row = db.execute("SELECT info FROM media WHERE id=? AND project=?", (output,job["project"])).fetchone()
                check(row, "The burst media is missing.")
                previous = json.loads(row[0])
            store.require_space(db, job["owner"], max(0, info["size"] - (previous["size"] if previous else 0)))
            info.update(id=output, file=output+".mp4", name="DreamShaper burst · "+str(task["count"])+" images",
                        origin="burst", provider="local", model=dreamshaper.MODEL,
                        burstFrames=n, burstFps=fps, burstRate=round(float(rate_for(task)),6), burstRecipe=recipe(task,n))
            if previous:
                # The old prefix is identical, so old timeline/undo snapshots remain valid.
                (store.files / (candidate+".mp4")).replace(store.files / info["file"])
                (store.files / (candidate+".thumb.jpg")).replace(store.files / (output+".thumb.jpg"))
                db.execute("UPDATE media SET info=? WHERE id=?", (dumps(info), output))
            else:
                media_add(db, job["project"], info)
            result.update(published=n, duration=duration)
            db.execute("UPDATE jobs SET output=?,state=?,updated=? WHERE id=?",
                       (output,dumps(state),time.time(),job["id"]))
        worker.event(job["id"], "Burst checkpoint saved", f"{n}/{task['count']} images · {duration:.3f}s · {fps} fps")
    except Exception:
        result.clear();result.update(saved_result)
        # Never remove the existing playable asset when a new checkpoint fails.
        if job["output"] != candidate:
            (store.files/(candidate+".mp4")).unlink(missing_ok=True)
            (store.files/(candidate+".thumb.jpg")).unlink(missing_ok=True)
        raise
    finally:
        for p in (stream, mp4, extra):
            p.unlink(missing_ok=True)


def finish(worker, job, state, folder, reason=None):
    result, task = state["burstResult"], state["burstTask"]
    ident = job["id"]
    # Refresh output after earlier publications in this worker step.
    with worker.store.db() as db:
        job = db.execute("SELECT j.*,p.owner FROM jobs j JOIN projects p ON p.id=j.project WHERE j.id=?", (ident,)).fetchone()
    try:
        if result["generated"] > result["published"]:
            worker.change(ident,status="rendering",message="Finalising completed burst frames…")
            publish(worker,job,state,folder,final=True)
    except Exception as exc:
        # Keep committed private segments for an explicit finalization retry.
        message = "Burst stopped; saved video and completed frames retained. Finalize saved frames in Jobs. " + str(exc)[:150]
        worker.change(ident,status="failed",message=message[:420],state=dumps(state))
        worker.event(ident,"Burst finalization stopped",message[:200])
        return
    n = result["generated"]
    stopped = reason is not None
    message = (("Burst stopped" if stopped else "Burst complete") + f" · {n}/{task['count']} images")
    if reason:
        message += " · " + reason
    # Terminal completed with a partial output is normal on a requested stop.
    status = "completed" if n or not reason or reason in ("Stop requested","Current inference interrupted") else "failed"
    result["stopped"] = stopped
    worker.change(ident,status=status,message=message[:420],state=dumps(state))
    worker.event(ident,"Burst stopped" if stopped else "Burst complete",f"{n}/{task['count']} images retained")
    with worker.store.db(True) as db:
        record(db,job["project"],message[:180])
    shutil.rmtree(folder,ignore_errors=True)


def step(client, worker, job, state, assets):
    task, result = state["burstTask"], state["burstResult"]
    ident = job["id"]
    folder = workdir(worker.store,ident)
    folder.mkdir(parents=True,exist_ok=True,mode=0o700)
    if cancelled(worker,ident):
        finish(worker,job,state,folder,"Stop requested")
        return
    i = result["generated"]
    if i >= task["count"]:
        finish(worker,job,state,folder)
        return
    try:
        check(dreamshaper.status(worker.store.public)["available"], "Local DreamShaper model is unavailable.")
        with worker.store.db() as db:
            worker.store.require_space(db,job["owner"])
        worker.store.require_disk()
        ref = (frame_path(folder,i-1) if i and task["continuity"]=="previous" else worker.store.files/assets[task["reference"]]["file"])
        client.quality=task["quality"]
        client.local_settings=storyboard.local_settings(task,legacy=True)
        image = frame_path(folder,i)
        pending = folder / "pending.webp"
        pending.unlink(missing_ok=True)
        worker.change(ident,status="rendering",message=f"DreamShaper burst · generating {i+1}/{task['count']} · {i} saved")
        worker.event(ident,"Burst generation",f"image {i+1}/{task['count']} · seed {(task['seed']+i)%2**32}")
        client.generate_image(task["prompt"],dreamshaper.size_for(task["quality"],task["ratio"]),
                              job["owner"],[client.upload(ref)],pending,
                              seed=(task["seed"]+i)%2**32,cancel=lambda:cancelled(worker,ident))
        pending.replace(image)
        part = part_path(folder,i)
        part.unlink(missing_ok=True)
        target = boundary(task,i+1)
        encode_frame(image,part,target-result["encodedFrames"],task)
        result.update(generated=i+1,encodedFrames=target)
        worker.change(ident,state=dumps(state),status="waiting",due=time.time(),
                      message=f"DreamShaper burst · {i+1}/{task['count']} images ready")
        if i:
            frame_path(folder,i-1).unlink(missing_ok=True)
        if cancelled(worker,ident):
            finish(worker,job,state,folder,"Stop requested")
        elif i+1 == task["count"]:
            finish(worker,job,state,folder)
        elif target >= math.ceil(task["fps"]/10) and (result["published"] == 0 or i+1-result["published"] >= task["checkpoint"]):
            publish(worker,job,state,folder)
    except dreamshaper.GenerationInterrupted:
        finish(worker,job,state,folder,"Current inference interrupted")
    except Exception as exc:
        # A failed inference must never discard the already committed prefix. A
        # useful partial video is retained even if the next image fails.
        from model import Problem
        reason = str(exc) if isinstance(exc,(Problem,media.MediaError)) else "Local render error; check watcher output"
        worker.event(ident,"Burst interrupted",reason[:160])
        finish(worker,job,state,folder,reason[:200])
