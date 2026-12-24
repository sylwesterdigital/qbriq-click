"""Optional, keyless DreamShaper v7 LCM inference for a local Apple Silicon Mac."""
import hashlib
import json
import os
import platform
import queue
import shutil
import subprocess
import sys
import threading
from pathlib import Path

MODEL = "local-dreamshaper-7-lcm"
REPO = "SimianLuo/LCM_Dreamshaper_v7"
REVISION = "a85df6a8bd976cdd08b4fd8f3b73f229c9e54df5"
BASE = Path(__file__).resolve().parent
REQUIREMENTS = BASE / "requirements-dreamshaper.txt"
FILES = (
    "model_index.json", "feature_extractor/preprocessor_config.json",
    "safety_checker/config.json", "safety_checker/model.safetensors",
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
                # The initial checkpoint is ~5.5 GB; HF resumes incomplete downloads.
                if shutil.disk_usage(root).free < 7_000_000_000:
                    raise RuntimeError("Insufficient disk space for DreamShaper checkpoint (allow at least 7 GB free).")
                progress(root, "downloading", "Downloading DreamShaper 7 LCM weights (~5.5 GB, one time)")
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
    from diffusers import LatentConsistencyModelPipeline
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
        str(root_path() / "model"), torch_dtype=torch.float16,
        use_safetensors=True, local_files_only=True)
    if pipe.safety_checker is None:
        raise RuntimeError("Safety checker unavailable.")
    pipe.to("mps")
    pipe.enable_attention_slicing()
    return pipe


def validate():
    load_pipeline()


def serve():
    # All subsequent generation is offline. No custom model code or pickle files.
    os.environ.update(offline_env())
    import contextlib
    import torch
    from diffusers import LatentConsistencyModelPipeline
    out = sys.stdout
    def reply(obj):
        print(json.dumps(obj), file=out, flush=True)
    with contextlib.redirect_stdout(sys.stderr):
        try:
            print("[LOCAL ] DreamShaper · loading cached checkpoint into Apple MPS", flush=True)
            pipe = load_pipeline()
            reply({"ready": True})
        except Exception as exc:
            print("[LOCAL ] DreamShaper model load failed · " + type(exc).__name__, flush=True)
            reply({"error": "Could not load DreamShaper into Apple MPS; check the local runtime and available memory."})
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
                generator = torch.Generator(device="cpu").manual_seed(job["seed"])
                print(f"[LOCAL ] DreamShaper · MPS {width}x{height} · {steps} LCM steps", flush=True)
                with torch.inference_mode():
                    result = pipe(prompt=job["prompt"], width=width, height=height,
                                  num_inference_steps=steps, guidance_scale=8.0, generator=generator)
                if result.nsfw_content_detected is None or any(result.nsfw_content_detected):
                    reply({"error": "DreamShaper safety check rejected the image; revise the prompt."})
                    continue
                result.images[0].save(job["output"], format="WEBP", quality=95)
                reply({"ok": True})
            except Exception as exc:
                print("[LOCAL ] DreamShaper inference failed · " + type(exc).__name__, flush=True)
                reply({"error": "Local inference failed. Check Mac memory and the watcher output, then retry."})


class Client:
    """One warm isolated model process per Studio worker, with bounded waits."""
    def __init__(self):
        self.proc = None
        self.responses = None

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

    def _receive(self, timeout):
        from model import Problem
        try:
            raw = self.responses.get(timeout=timeout)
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

    def _start(self):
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
            if self._receive(300).get("ready") is not True:
                raise RuntimeError("Invalid model readiness")
        except Exception:
            self.close()
            raise

    def generate_image(self, prompt, size, owner, refs, output):
        from model import Problem, check
        import secrets
        check(not refs, "DreamShaper is a text-to-image model.")
        check(status().get("available"), "The local DreamShaper model is not ready.")
        self._start()
        width, height = map(int, size.split("x"))
        # Quality is set by worker; size alone is not an unambiguous step count.
        steps = 4 if self.quality == "preview" else 8
        try:
            self.proc.stdin.write(json.dumps(dict(prompt=prompt, width=width, height=height,
                steps=steps, seed=secrets.randbits(63), output=str(output))) + "\n")
            self.proc.stdin.flush()
        except OSError:
            self.close()
            raise Problem("Local model stopped; retry generation.")
        check(self._receive(600).get("ok") is True and output.is_file(), "Local model did not save an image.")


if __name__ == "__main__":
    if not supported(os.getenv("QBRIQ_PUBLIC") == "1"):
        raise SystemExit("Local model runtime is available only on native Apple Silicon macOS.")
    {"install": install, "probe": probe, "download": download, "validate": validate, "serve": serve}[sys.argv[1]]()
