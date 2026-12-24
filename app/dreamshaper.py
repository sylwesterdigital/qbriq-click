"""Optional, keyless DreamShaper v7 LCM inference for a local Apple Silicon Mac."""
import hashlib
import json
import math
import os
import platform
import queue
import shutil
import subprocess
import sys
import threading
import time
import warnings
from pathlib import Path

MODEL = "local-dreamshaper-7-lcm"
# Existing queued jobs without these fields retain their original settings.
REFERENCE_STRENGTH = 0.75
PROMPT_GUIDANCE = 8.0
DEFAULT_STRENGTH = 0.35
DEFAULT_GUIDANCE = 5.0
MIN_STRENGTH, MAX_STRENGTH = 0.10, 0.90
MIN_GUIDANCE, MAX_GUIDANCE = 3.0, 13.0
REPO = "SimianLuo/LCM_Dreamshaper_v7"
REVISION = "a85df6a8bd976cdd08b4fd8f3b73f229c9e54df5"
BASE = Path(__file__).resolve().parent
REQUIREMENTS = BASE / "requirements-dreamshaper.txt"
FILES = (
    "model_index.json",
    "scheduler/scheduler_config.json", "text_encoder/config.json", "text_encoder/model.safetensors",
    "tokenizer/merges.txt", "tokenizer/special_tokens_map.json", "tokenizer/tokenizer_config.json",
    "tokenizer/vocab.json", "unet/config.json", "unet/diffusion_pytorch_model.safetensors",
    "vae/config.json", "vae/diffusion_pytorch_model.safetensors",
)
SIZES = {
    "preview": {"16:9": (768,432), "9:16": (432,768), "4:3": (640,480),
                "3:4": (480,640), "1:1": (512,512), "21:9": (896,384)},
    "hd": {"16:9": (1024,576), "9:16": (576,1024), "4:3": (768,576),
           "3:4": (576,768), "1:1": (768,768), "21:9": (1120,480)},
}


def settings(raw, legacy=False):
    """Validate the only two inference knobs accepted from a project or job."""
    strength = raw.get("localStrength", REFERENCE_STRENGTH if legacy else DEFAULT_STRENGTH)
    guidance = raw.get("localGuidance", PROMPT_GUIDANCE if legacy else DEFAULT_GUIDANCE)
    if type(strength) not in (int, float) or not math.isfinite(strength) or not MIN_STRENGTH <= strength <= MAX_STRENGTH:
        raise ValueError("DreamShaper image influence must be between 10% and 90%.")
    if type(guidance) not in (int, float) or not math.isfinite(guidance) or not MIN_GUIDANCE <= guidance <= MAX_GUIDANCE:
        raise ValueError("DreamShaper prompt guidance must be between 3 and 13.")
    return {"localStrength": round(strength, 3), "localGuidance": round(guidance, 2)}


def supported(public=False):
    return not public and sys.platform == "darwin" and platform.machine() == "arm64"


def root_path():
    return Path(os.environ.get("QBRIQ_DREAMSHAPER_ROOT", BASE.parent / ".qbriq/dreamshaper")).resolve()


def signature():
    return hashlib.sha256(REQUIREMENTS.read_bytes()).hexdigest()


def read_json(path):
    try:
        value = json.loads(path.read_text())
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def write_json(path, value):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(value))
    tmp.replace(path)


def model_complete(root):
    try:
        return all((root / "model" / name).is_file() and
                   (root / "model" / name).stat().st_size > (100_000_000 if name.endswith(".safetensors") else 0)
                   for name in FILES)
    except OSError:
        return False


def ready(root):
    return (read_json(root / "ready.json") == {"revision": REVISION, "runtime": signature()}
            and os.access(root / "venv/bin/python", os.X_OK)
            and read_json(root / "model.json").get("revision") == REVISION
            and model_complete(root))


def status(public=False):
    if not supported(public):
        return {"supported": False, "available": False}
    root = root_path()
    if ready(root):
        return {"supported": True, "available": True, "state": "ready", "message": "DreamShaper ready · Apple MPS"}
    latest = read_json(root / "status.json")
    return {"supported": True, "available": False, "state": latest.get("state", "pending"),
            "message": latest.get("message", "Preparing local image model…")}


def progress(root, state, message):
    write_json(root / "status.json", {"state": state, "message": message})
    print("[LOCAL ] DreamShaper · " + message, flush=True)


def python_for_venv():
    candidates = [sys.executable] + [shutil.which("python" + v) for v in ("3.12","3.13","3.11","3.10","3")]
    for candidate in dict.fromkeys(candidates):
        if candidate and subprocess.run([candidate, "-c",
            "import sys,platform; assert (3,10)<=sys.version_info[:2]<=(3,13) and platform.machine()=='arm64'"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0:
            return candidate
    raise RuntimeError("Native ARM Python 3.10–3.13 required for local model runtime.")


def install():
    # Never install as part of offline tests, or on an Ubuntu/public service.
    if not supported(os.getenv("QBRIQ_PUBLIC") == "1"):
        return
    import fcntl
    root = root_path()
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    with (root / "install.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return
        if ready(root):
            print("[LOCAL ] DreamShaper · existing runtime and model verified", flush=True)
            return
        try:
            (root / "ready.json").unlink(missing_ok=True)
            # Leave the main app environment and all existing model downloads intact.
            python = root / "venv/bin/python"
            spec = {"runtime": signature()}
            usable = os.access(python, os.X_OK) and subprocess.run(
                [str(python), "-c", "import sys; assert (3,10)<=sys.version_info[:2]<=(3,13)"],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0
            if not usable or read_json(root / "runtime.json") != spec:
                progress(root, "installing", "Checking isolated Python runtime and installing missing dependencies")
                if not usable:
                    subprocess.run([python_for_venv(), "-m", "venv", "--clear", str(root / "venv")], check=True)
                subprocess.run([str(python), "-m", "pip", "install", "--disable-pip-version-check",
                                "-r", str(REQUIREMENTS)], check=True)
                subprocess.run([str(python), "-m", "pip", "check"], check=True)
                write_json(root / "runtime.json", spec)
            progress(root, "installing", "Checking Apple MPS and model runtime")
            subprocess.run([str(python), str(__file__), "probe"], check=True)
            if not model_complete(root) or read_json(root / "model.json").get("revision") != REVISION:
                # The initial checkpoint is ~4.3 GB; HF resumes incomplete downloads.
                if shutil.disk_usage(root).free < 7_000_000_000:
                    raise RuntimeError("Insufficient disk space for DreamShaper checkpoint (allow at least 7 GB free).")
                progress(root, "downloading", "Downloading DreamShaper 7 LCM weights (~4.3 GB, one time)")
                subprocess.run([str(python), str(__file__), "download"], check=True)
                if not model_complete(root):
                    raise RuntimeError("Model download incomplete.")
                write_json(root / "model.json", {"revision": REVISION})
            progress(root, "installing", "Verifying the complete checkpoint on Apple MPS")
            subprocess.run([str(python), str(__file__), "validate"], check=True, env=offline_env())
            write_json(root / "ready.json", {"revision": REVISION, **spec})
            progress(root, "ready", "Ready · Apple MPS · no API key or image credits")
        except Exception as exc:
            message = str(exc) if isinstance(exc, RuntimeError) else "Setup failed; see local watcher output. Retried at next launch."
            progress(root, "failed", message)
            print("[LOCAL ] DreamShaper setup failure · " + type(exc).__name__, flush=True)


def size_for(quality, ratio):
    return "%sx%s" % SIZES[quality][ratio]


def offline_env():
    return {**os.environ, "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1",
            "HF_HUB_DISABLE_IMPLICIT_TOKEN": "1", "PYTORCH_ENABLE_MPS_FALLBACK": "1",
            "HF_HUB_DISABLE_TELEMETRY": "1", "PYTHONDONTWRITEBYTECODE": "1"}


def probe():
    import torch
    from diffusers import LatentConsistencyModelPipeline, LatentConsistencyModelImg2ImgPipeline
    from transformers import CLIPTextModel
    if not torch.backends.mps.is_available():
        raise RuntimeError("Apple MPS unavailable. A supported native Apple Silicon macOS runtime is required.")
    torch.zeros(1, device="mps").cpu()


def download():
    from huggingface_hub import snapshot_download
    snapshot_download(repo_id=REPO, revision=REVISION, local_dir=root_path() / "model",
                      allow_patterns=list(FILES), token=False, endpoint="https://huggingface.co",
                      max_workers=2)


def load_pipeline():
    import torch
    from diffusers import LatentConsistencyModelPipeline
    probe()
    pipe = LatentConsistencyModelPipeline.from_pretrained(
        str(root_path() / "model"), torch_dtype=torch.float32,
        use_safetensors=True, local_files_only=True,
        safety_checker=None, feature_extractor=None, requires_safety_checker=False)
    pipe.enable_attention_slicing()
    pipe.enable_vae_tiling()
    try:
        pipe.to("mps")
    except RuntimeError as exc:
        if not mps_failure(exc):
            raise
        print("[LOCAL ] DreamShaper · MPS memory/runtime unavailable; using CPU float32", flush=True)
        pipe.to("cpu")
        torch.mps.empty_cache()
    return pipe


class BlankImage(RuntimeError):
    """Do not publish numerically invalid or effectively black images."""


def mps_failure(exc):
    text = str(exc).lower()
    return any(word in text for word in ("mps", "metal", "out of memory", "nan", "non-finite"))


def checked_image(image, width, height):
    if image.size != (width, height):
        raise BlankImage("Unexpected image dimensions.")
    rgb = image.convert("RGB")
    # Only reject pixels that are effectively all-zero, not normal dark artwork.
    if max(high for low, high in rgb.getextrema()) <= 2:
        raise BlankImage("DreamShaper produced an effectively black image.")
    return rgb


def validate():
    load_pipeline()


class Inference:
    """Share the pinned generation weights across text and image-to-image modes."""
    def __init__(self, pipe):
        self.pipe = pipe
        self.img_pipe = None

    def image_pipeline(self):
        from diffusers import LatentConsistencyModelImg2ImgPipeline, LCMScheduler
        if self.img_pipe is None:
            self.img_pipe = LatentConsistencyModelImg2ImgPipeline.from_pipe(
                self.pipe, scheduler=LCMScheduler.from_config(self.pipe.scheduler.config),
                safety_checker=None, feature_extractor=None, requires_safety_checker=False)
        return self.img_pipe

    def render(self, job):
        import torch
        width, height, steps = job["width"], job["height"], job["steps"]
        reference = job.get("reference")
        config = settings(job, legacy=True)
        strength, guidance = config["localStrength"], config["localGuidance"]
        source = None
        if reference:
            from PIL import Image, ImageOps
            with Image.open(reference) as original:
                # Match the actual requested project composition without stretching.
                source = ImageOps.fit(ImageOps.exif_transpose(original).convert("RGB"),
                                      (width, height), method=Image.Resampling.LANCZOS)
        pipeline = self.image_pipeline() if source is not None else self.pipe
        render_steps = steps
        if source is not None:
            # At very high source influence the LCM original schedule has fewer
            # than eight available timesteps. Never ask the scheduler for more.
            original_steps = getattr(pipeline.scheduler.config, "original_inference_steps", 50)
            if type(original_steps) is not int:
                original_steps = 50
            render_steps = min(steps, max(1, int(original_steps * strength)))
        def attempt():
            generator = torch.Generator(device="cpu").manual_seed(job["seed"])
            device = self.pipe.device.type
            mode = "image-to-image" if source is not None else "text-to-image"
            detail = f" · influence {round(100*(1-strength))}% (denoise {strength:.2f})" if source is not None else ""
            print(f"[LOCAL ] DreamShaper · {device.upper()} float32 · {mode} · {width}x{height} · {render_steps} LCM steps · guidance {guidance:g}{detail}", flush=True)
            args = dict(prompt=job["prompt"], num_inference_steps=render_steps,
                        guidance_scale=guidance, generator=generator, output_type="pil")
            if source is None:
                args.update(width=width, height=height)
            else:
                # LCMScheduler truncates its original 50-step schedule using
                # strength, then selects the requested 4/8 inference steps.
                # render_steps is capped to the available schedule above.
                args.update(image=source, strength=strength)
            try:
                with torch.inference_mode(), warnings.catch_warnings():
                    # Diffusers may convert invalid decoded pixels to zeros during uint8 conversion.
                    warnings.filterwarnings("error", message="invalid value encountered in cast", category=RuntimeWarning)
                    result = pipeline(**args)
                return checked_image(result.images[0], width, height)
            except RuntimeWarning as exc:
                raise BlankImage("Non-finite decoded pixels.") from exc
        try:
            return attempt()
        except RuntimeError as exc:
            if self.pipe.device.type != "mps" or not (isinstance(exc, BlankImage) or mps_failure(exc)):
                raise
            print("[LOCAL ] DreamShaper · invalid MPS output/runtime issue; retrying once on CPU float32 with identical seed (slower)", flush=True)
            # Both pipelines share the same components; no duplicate model or download.
            self.pipe.to("cpu")
            if self.img_pipe is not None:
                self.img_pipe.to("cpu")
            torch.mps.empty_cache()
        return attempt()


def serve():
    # All subsequent generation is offline. No custom model code or pickle files.
    os.environ.update(offline_env())
    import contextlib
    out = sys.stdout
    def reply(obj):
        print(json.dumps(obj), file=out, flush=True)
    with contextlib.redirect_stdout(sys.stderr):
        try:
            print("[LOCAL ] DreamShaper · loading cached checkpoint in float32", flush=True)
            inference = Inference(load_pipeline())
            reply({"ready": True})
        except Exception as exc:
            print("[LOCAL ] DreamShaper model load failed · " + type(exc).__name__, flush=True)
            reply({"error": "Could not load DreamShaper; check the local runtime and available memory."})
            return
        for line in sys.stdin:
            try:
                job = json.loads(line)
                width, height = job["width"], job["height"]
                steps = job["steps"]
                if (width, height) not in SIZES["preview"].values() and (width, height) not in SIZES["hd"].values():
                    raise ValueError("Invalid image size.")
                if steps not in (4, 8):
                    raise ValueError("Invalid steps.")
                image = inference.render(job)
                image.save(job["output"], format="WEBP", quality=95)
                reply({"ok": True})
            except BlankImage:
                print("[LOCAL ] DreamShaper · blank/invalid image rejected; timeline unchanged", flush=True)
                reply({"error": "DreamShaper returned a blank or invalid image. Nothing was placed; retry at preview quality."})
            except Exception as exc:
                print("[LOCAL ] DreamShaper inference failed · " + type(exc).__name__, flush=True)
                reply({"error": "Local inference failed. Check Mac memory and the watcher output, then retry."})


class GenerationInterrupted(RuntimeError):
    """A requested burst cancellation interrupted an uncommitted frame."""


class Client:
    """One warm isolated model process per Studio worker, with bounded waits."""
    def __init__(self):
        self.proc = None
        self.responses = None
        self.quality = "hd"
        self.local_settings = settings({}, legacy=True)

    def close(self):
        p, self.proc = self.proc, None
        if p is not None:
            if p.poll() is None:
                p.terminate()
                try:
                    p.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    p.kill()
                    p.wait()
            p.stdin.close()
            p.stdout.close()

    def _receive(self, timeout, cancel=None):
        from model import Problem
        try:
            if cancel is None:
                raw = self.responses.get(timeout=timeout)
            else:
                deadline = time.monotonic() + timeout
                stop_at = None
                while True:
                    now = time.monotonic()
                    if cancel() and stop_at is None:
                        stop_at = now + 10
                    if stop_at is not None and now >= stop_at:
                        self.close()
                        raise GenerationInterrupted("Burst stop requested.")
                    if now >= deadline:
                        raise queue.Empty()
                    try:
                        raw = self.responses.get(timeout=min(1, deadline-now))
                        break
                    except queue.Empty:
                        continue
            if raw is None:
                raise ValueError("Model process stopped")
            result = json.loads(raw)
            if not isinstance(result, dict):
                raise ValueError("Invalid response")
        except (ValueError, queue.Empty, OSError):
            self.close()
            raise Problem("Local model stopped or timed out; check the watcher output and retry.")
        if result.get("error"):
            raise Problem(result["error"])
        return result

    def _start(self, cancel=None):
        if self.proc is not None and self.proc.poll() is None:
            return
        self.close()
        self.responses = queue.Queue()
        responses = self.responses
        self.proc = subprocess.Popen([str(root_path() / "venv/bin/python"), str(__file__), "serve"],
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
                                     encoding="utf-8", bufsize=1, env=offline_env())
        p = self.proc
        def read():
            try:
                for line in p.stdout:
                    responses.put(line)
            finally:
                responses.put(None)
        threading.Thread(target=read, daemon=True).start()
        try:
            if (self._receive(300) if cancel is None else self._receive(300,cancel)).get("ready") is not True:
                raise RuntimeError("Invalid model readiness")
        except Exception:
            self.close()
            raise

    def upload(self, path):
        # Local-only reference: never sent to a network service.
        from model import check
        check(path.is_file(), "Reference image unavailable.")
        return str(path.resolve())

    def generate_image(self, prompt, size, owner, refs, output, *, seed=None, cancel=None):
        from model import Problem, check
        import secrets
        check(len(refs) <= 1, "DreamShaper accepts one source image.")
        check(status().get("available"), "The local DreamShaper model is not ready.")
        if cancel is not None and cancel():
            raise GenerationInterrupted("Burst stop requested.")
        self._start() if cancel is None else self._start(cancel)
        width, height = map(int, size.split("x"))
        # Quality is set by worker; size alone is not an unambiguous step count.
        steps = 4 if self.quality == "preview" else 8
        try:
            config = settings(self.local_settings, legacy=True)
        except ValueError as exc:
            raise Problem(str(exc)) from exc
        try:
            self.proc.stdin.write(json.dumps(dict(prompt=prompt, width=width, height=height,
                steps=steps, seed=secrets.randbits(63) if seed is None else seed, output=str(output), reference=refs[0] if refs else None, **config)) + "\n")
            self.proc.stdin.flush()
        except OSError:
            self.close()
            raise Problem("Local model stopped; retry generation.")
        check((self._receive(1500) if cancel is None else self._receive(1500,cancel)).get("ok") is True and output.is_file(), "Local model did not save an image.")


if __name__ == "__main__":
    if not supported(os.getenv("QBRIQ_PUBLIC") == "1"):
        raise SystemExit("Local model runtime is available only on native Apple Silicon macOS.")
    {"install": install, "probe": probe, "download": download, "validate": validate, "serve": serve}[sys.argv[1]]()
