"""OpenAI Images API; synchronous requests are never automatically replayed."""
import base64
import hashlib
import requests
from model import check, Problem

MODELS = ('gpt-image-2.5-flare', 'gpt-image-2.5-sunburst')
API = 'https://api.openai.com/v1'

class Client:
    def __init__(self, token, model, quality, ratio):
        check(model in MODELS, 'Unsupported OpenAI image model.')
        self.headers = {'Authorization': 'Bearer '+token}
        self.model = model
        self.quality = 'low' if quality == 'preview' else 'medium'
        self.size = {'16:9':'1536x864','9:16':'864x1536','4:3':'1280x960','3:4':'960x1280','1:1':'1024x1024','21:9':'1680x720'}[ratio]

    def generate_image(self, prompt, size, owner, inputs, output):
        check(not inputs, 'OpenAI reference images are not supported in this release.')
        r = requests.post(API+'/images/generations', headers=self.headers, json=dict(model=self.model, prompt=prompt, n=1, quality=self.quality, size=self.size, output_format='webp', safety_identifier=hashlib.sha256(str(owner).encode()).hexdigest()), timeout=(15,300))
        if not r.ok:
            raise Problem(f'OpenAI HTTP {r.status_code}. Check model access, credits and provider activity before retrying.')
        try:
            raw = base64.b64decode(r.json()['data'][0]['b64_json'], validate=True)
        except (ValueError, KeyError, IndexError, TypeError):
            raise Problem('OpenAI returned no valid image. Check provider activity before retrying.')
        check(raw, 'OpenAI returned an empty image.')
        output.write_bytes(raw)
