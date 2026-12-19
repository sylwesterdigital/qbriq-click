"""Fixed-provider xAI integration. No automatic retry of billable POST requests."""
import math
from urllib.parse import quote, urlsplit

import requests
from model import check, Problem

API = "https://api.grok.com/v1"
IMAGE = "grok-imagine-image-2.0"
LITE = "grok-imagine-video-1.5-lite"
VIDEO = "grok-imagine-video-1.5"
MODELS = (IMAGE, LITE, VIDEO)


def video(model):
    return model in (LITE, VIDEO)


def price(model, quality, shots):
    if model == IMAGE:
        return len(shots) * (4 if quality == "preview" else 8)
    if video(model):
        rate = (2 if quality == "preview" else 3) if model == LITE else (8 if quality == "preview" else 14)
        return sum(s["seconds"] * rate for s in shots)
    return len(shots)


class Client:
    def __init__(self, token):
        self.headers = {"Authorization": "Bearer " + token}

    def request(self, method, path, **kwargs):
        response = requests.request(method, API + path, headers=self.headers,
                                    timeout=(10, 90), allow_redirects=False, **kwargs)
        if response.status_code >= 300:
            if method == "GET" and (response.status_code == 429 or response.status_code >= 500):
                response.raise_for_status()
            msg = "Check xAI API key and model access." if response.status_code in (401,403) else (
                "Insufficient credits or billing problem." if response.status_code == 402 else "Request rejected. Check xAI Console.")
            raise Problem(f"xAI HTTP {response.status_code} · {msg}")
        try:
            data = response.json()
        except ValueError as exc:
            raise Problem("Invalid xAI response. Check the provider console before retrying.") from exc
        check(isinstance(data, dict), "Invalid xAI response.")
        return data

    def submit(self, model, quality, ratio, prompt, seconds=None):
        check(model in MODELS, "Unsupported xAI model.")
        body = dict(model=model, prompt=prompt, aspect_ratio=ratio)
        if video(model):
            check(type(seconds) is int and 1 <= seconds <= 15, "xAI video duration must be 1–15 seconds.")
            body.update(duration=seconds, resolution="480p" if quality=="preview" else "720p", generate_audio=False)
            route="/videos/generations"
        else:
            body.update(n=1, resolution="1k" if quality=="preview" else "2k",
                        quality="low" if quality=="preview" else "medium", deferred=True)
            route="/images/generations"
        reply=self.request("POST",route,json=body)
        ident=reply.get("request_id")
        check(isinstance(ident,str) and 0<len(ident)<=512, "xAI did not return a request ID. Check its console before retrying.")
        return ident

    def poll(self, model, ident):
        route="/videos/" if video(model) else "/images/"
        return self.request("GET",route+quote(ident,safe=""))

    def download(self, url, path, model):
        # Only provider-hosted HTTPS result URLs, never user-supplied or redirected
        # arbitrary hosts. The API bearer token is NEVER sent to the media URL.
        check(isinstance(url,str), "xAI returned no media URL.")
        parsed=urlsplit(url)
        host=(parsed.hostname or "").lower()
        check(parsed.scheme=="https" and parsed.port in (None,443) and
              not parsed.username and not parsed.password and
              (host.endswith(".x.ai") or host.endswith(".grok.com")),
              "Unexpected xAI media host; check the provider console.")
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
