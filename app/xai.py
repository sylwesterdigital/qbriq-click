"""Fixed-provider xAI integration. No automatic retry of billable POST requests."""
import math
import base64
from urllib.parse import quote, urlsplit

import requests
from model import check, Problem
import provider_checks

API = provider_checks.XAI
COMPAT_API = provider_checks.XAI_COMPAT
BASES = provider_checks.XAI_BASES
IMAGE = "grok-imagine-image-2.0"
LEGACY_IMAGE = "grok-imagine-image"
LITE = "grok-imagine-video-1.5-lite"
VIDEO = "grok-imagine-video-1.5"
MODELS = (IMAGE, LEGACY_IMAGE, LITE, VIDEO)


def video(model):
    return model in (LITE, VIDEO)


def price(model, quality, shots):
    if model == LEGACY_IMAGE:
        return len(shots) * 2
    if model == IMAGE:
        return len(shots) * (4 if quality == "preview" else 8)
    if video(model):
        rate = (2 if quality == "preview" else 3) if model == LITE else (8 if quality == "preview" else 14)
        return sum(s["seconds"] * rate for s in shots)
    return len(shots)


class Client:
    def __init__(self, token):
        self.headers = {"Authorization": "Bearer " + token}
        self.token = token
        self.base = API

    def prepare(self, model, prefer=None):
        access = provider_checks.generation_access(self.token, model, prefer)
        if access["state"] != "ok":
            raise Problem("xAI model preflight · " + access["message"] +
                          " No generation submitted.")
        self.base = access["base"]
        return self.base

    def request(self, method, path, timeout=(10, 90), **kwargs):
        check(self.base in BASES, "Invalid xAI API endpoint.")
        response = requests.request(method, self.base + path, headers=self.headers,
                                    timeout=timeout, allow_redirects=False, **kwargs)
        if response.status_code >= 300:
            if method == "GET" and (response.status_code == 429 or response.status_code >= 500):
                response.raise_for_status()
            status = response.status_code
            # Do not echo arbitrary upstream JSON (it may contain prompts or credentials).
            try:
                obj = response.json()
                err = obj.get("error", "") if isinstance(obj, dict) else ""
                detail = str(err.get("message", "")) if isinstance(err, dict) else str(err)
                detail = detail.lower()[:2000]
            except (ValueError, TypeError):
                detail = ""
            if status == 404:
                if method == "GET":
                    msg = "Saved request or endpoint unavailable; the provider may have expired the result."
                elif "model" in detail and any(w in detail for w in ("access", "exist", "not found", "unavailable")):
                    msg = "Selected model unavailable or denied for this key."
                else:
                    msg = "Generation endpoint or selected model not found. Check access; explicit resume will recheck compatibility."
            elif status in (401, 403):
                msg = "Check API key and model permissions."
            elif status == 402:
                msg = "Insufficient credits or billing problem."
            elif status == 429:
                msg = "Provider rate limit reached."
            elif status == 400:
                msg = "Provider rejected request parameters or content."
            elif status >= 500:
                msg = "Provider server error. Check activity before retrying."
            else:
                msg = "Request rejected. Check xAI Console."
            host = urlsplit(self.base).hostname
            # For polls don't expose the saved request ID in the diagnostic path.
            route = path if method == "POST" else path.rsplit("/", 1)[0] + "/{request_id}"
            raise Problem(f"xAI HTTP {status} · {method} {host}/v1{route} · {msg}")
        try:
            data = response.json()
        except ValueError as exc:
            raise Problem("Invalid xAI response. Check the provider console before retrying.") from exc
        check(isinstance(data, dict), "Invalid xAI response.")
        return data

    def submit(self, model, quality, ratio, prompt, seconds=None, standard=True, references=()):
        check(model in MODELS, "Unsupported xAI model.")
        body = dict(model=model, prompt=prompt, aspect_ratio=ratio)
        if video(model):
            check(type(seconds) is int and 1 <= seconds <= 15, "xAI video duration must be 1–15 seconds.")
            body.update(duration=seconds, resolution="480p" if quality=="preview" else "720p", generate_audio=False)
            route="/videos/generations"
        else:
            body.update(n=1, resolution="1k" if quality=="preview" else "2k",
                        response_format="url")
            if model == IMAGE:
                body["quality"] = "low" if quality=="preview" else "medium"
            # Image generation is synchronous: deferred image IDs cannot reliably
            # be retrieved through GET /images/{request_id}.
            if not standard:
                body["deferred"] = True
            route="/images/generations"
        if references:
            check(model == IMAGE and 1 <= len(references) <= 5 and standard, "Grok image edits require Imagine 2.0 and up to five references.")
            images = []
            for path in references:
                check(path.stat().st_size <= 20*1024**2, "Reference image exceeds 20 MiB.")
                images.append({"type":"image_url", "url":"data:image/jpeg;base64,"+base64.b64encode(path.read_bytes()).decode("ascii")})
            body["image" if len(images)==1 else "images"] = images[0] if len(images)==1 else images
            route = "/images/edits"
        reply=self.request("POST",route,json=body,timeout=(10,180) if standard and not video(model) else (10,90))
        # The standard image endpoint can return media in the original response.
        # Accept that documented shape, even if a server ignores deferred mode.
        if not video(model) and isinstance(reply.get("data"), list) and reply["data"]:
            entry = reply["data"][0]
            check(isinstance(entry, dict) and entry.get("respect_moderation") is not False,
                  "xAI did not return an approved media result.")
            url = entry.get("url")
            self.validate_media_url(url)
            return {"url": url}
        if not video(model) and standard:
            raise Problem("xAI returned no synchronous image URL. Check provider activity before retrying; no image polling will be attempted.")
        ident=reply.get("request_id")
        check(isinstance(ident,str) and 0<len(ident)<=512, "xAI did not return a request ID. Check its console before retrying.")
        return ident

    def poll(self, model, ident):
        route="/videos/" if video(model) else "/images/"
        return self.request("GET",route+quote(ident,safe=""))

    @staticmethod
    def validate_media_url(url):
        # Only provider-hosted HTTPS result URLs, never arbitrary or redirected hosts.
        check(isinstance(url,str) and len(url) <= 8192, "xAI returned no media URL.")
        parsed=urlsplit(url)
        host=(parsed.hostname or "").lower()
        check(parsed.scheme=="https" and parsed.port in (None,443) and
              not parsed.username and not parsed.password and
              (host.endswith(".x.ai") or host.endswith(".grok.com")),
              "Unexpected xAI media host; check the provider console.")

    def download(self, url, path, model):
        self.validate_media_url(url)
        # The API bearer token is NEVER sent to the media URL.
        limit=(256 if video(model) else 32)*1024**2
        with requests.request("GET",url,timeout=(10,120),stream=True,allow_redirects=False) as response:
            check(response.status_code==200, "Could not download xAI media. Retry the saved request.")
            with path.open("wb") as stream:
                for block in response.iter_content(256*1024):
                    if not block:
                        continue
                    check(stream.tell()+len(block)<=limit,"xAI result exceeds media size limit.")
                    stream.write(block)
        check(path.stat().st_size>0, "xAI returned empty media.")
