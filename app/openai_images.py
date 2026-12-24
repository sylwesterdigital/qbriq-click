"""OpenAI Images API; synchronous requests are never automatically replayed."""
import base64
import hashlib
import re
import requests
from model import check, Problem

MODELS = ('gpt-image-2.5-flare', 'gpt-image-2.5-sunburst')
API = 'https://api.openai.com/v1'
SIZES = {'16:9':'1536x864','9:16':'864x1536','4:3':'1280x960','3:4':'960x1280','1:1':'1024x1024','21:9':'1680x720'}


class BearerAuth(requests.auth.AuthBase):
    """Explicit auth prevents Requests from replacing the key with .netrc credentials."""
    def __init__(self, token):
        self._token = token

    def __call__(self, request):
        request.headers['Authorization'] = 'Bearer ' + self._token
        return request


# Never echo arbitrary provider error text: it may contain the key or prompt.
ERRORS = {
    'invalid_api_key': 'API key rejected. Replace the saved key with an active OpenAI project API key.',
    'invalid_authentication': 'Authentication rejected. Check the saved OpenAI project API key and organization.',
    'incorrect_api_key': 'API key rejected. Replace the saved key with an active OpenAI project API key.',
    'invalid_organization': 'Organization authentication rejected. Check project membership and key ownership.',
    'organization_not_found': 'Organization unavailable. Check project membership and key ownership.',
    'ip_not_authorized': 'This machine\'s outbound IP is not authorized by the OpenAI project or organization.',
    'ip_not_allowed': 'This machine\'s outbound IP is not authorized by the OpenAI project or organization.',
    'insufficient_permissions': 'Key permissions are insufficient. Enable Models read and Images write access for this project key.',
    'missing_scope': 'Key permissions are insufficient. Enable Models read and Images write access for this project key.',
    'model_not_found': 'The selected model is unavailable to this project. Check model access and organization verification.',
    'insufficient_quota': 'Provider reports insufficient quota. Check OpenAI project billing and API credits.',
    'credit_balance_exhausted': 'Provider reports exhausted API credits. Check project billing.',
    'organization_usage_limit_exceeded': 'Organization usage limit reached. Check organization billing limits.',
    'rate_limit_exceeded': 'Provider rate limit reached. Wait before deliberately retrying.',
    'billing_hard_limit_reached': 'Provider billing limit reached. Check project budget.',
    'content_policy_violation': 'Image request rejected by provider safety checks. Do not retry the same request.',
    'invalid_prompt': 'Provider rejected the image prompt. Review the rejection before submitting a different request.',
    'invalid_request_error': 'Provider rejected the request. Review the selected model and generation settings.',
}
PARAMS = {'model','prompt','size','quality','n','output_format','safety_identifier','background','complexity'}


def error_detail(status, payload=None, headers=None, token=''):
    error = payload.get('error') if isinstance(payload, dict) else None
    error = error if isinstance(error, dict) else {}
    code = error.get('code')
    # The code may be null; recognize known diagnostic phrases without returning raw text.
    if not isinstance(code, str) or code not in ERRORS:
        message = error.get('message')
        message = message.lower()[:5000] if isinstance(message, str) else ''
        if status == 401:
            if 'ip' in message and ('allowlist' in message or 'not authorized' in message or 'not allowed' in message):
                code = 'ip_not_authorized'
            elif 'api key' in message and ('incorrect' in message or 'invalid' in message):
                code = 'invalid_api_key'
            elif 'organization' in message and ('member' in message or 'not found' in message):
                code = 'invalid_organization'
            else: code = ''
        elif status == 403 and ('scope' in message or 'permission' in message):
            code = 'insufficient_permissions'
        elif status == 429 and error.get('type') == 'insufficient_quota':
            code = 'insufficient_quota'
        else: code = ''
    summary = ERRORS.get(code) or {
        400:'Provider rejected request parameters. Review model and image settings.',
        401:'Authentication rejected. Check the saved project API key, organization membership and IP restrictions.',
        403:'Access denied. Check Models read, Images write and organization verification.',
        404:'Selected model or endpoint unavailable for this key.',
        429:'Provider rate or quota limit reached. Check project billing and limits.',
    }.get(status, 'Provider request failed. Check service availability.')
    detail = f'OpenAI HTTP {status}' + (f' ({code})' if code else '') + '. ' + summary
    param = error.get('param')
    if isinstance(param, str) and param in PARAMS and status == 400:
        detail += f' Rejected field: {param}.'
    request_id = (headers or {}).get('x-request-id') if isinstance(headers, dict) or hasattr(headers,'get') else None
    if isinstance(request_id,str) and re.fullmatch(r'req_[A-Za-z0-9_-]{5,100}',request_id) and (not token or token not in request_id):
        detail += f' Request ID: {request_id}.'
    return detail.replace(token, '[redacted]') if token else detail


def response_error(response, token):
    try:
        payload = response.json()
    except (ValueError, TypeError):
        payload = None
    return error_detail(response.status_code, payload, getattr(response,'headers',None), token)


class Client:
    def __init__(self, token, model, quality, ratio):
        check(model in MODELS, 'Unsupported OpenAI image model.')
        self._token = token
        self.auth = BearerAuth(token)
        self.headers = {'Authorization': 'Bearer '+token}
        self.model = model
        self.quality = 'low' if quality == 'preview' else 'medium'
        self.size = SIZES[ratio]

    def verify_access(self):
        from provider_checks import openai_generation_access
        result = openai_generation_access(self._token, self.model)
        check(result['state']=='ok', result['message']+' No image request submitted.')
        return result

    def generate_image(self, prompt, size, owner, inputs, output):
        check(not inputs, 'OpenAI reference images are not supported in this release.')
        r = requests.post(API+'/images/generations', headers=self.headers, auth=self.auth,
                          json=dict(model=self.model, prompt=prompt, n=1, quality=self.quality,
                                    size=self.size, output_format='webp',
                                    safety_identifier=hashlib.sha256(str(owner).encode()).hexdigest()),
                          timeout=(15,300), allow_redirects=False)
        if not r.ok or r.status_code in (301,302,303,307,308):
            raise Problem(response_error(r, self._token))
        try:
            raw = base64.b64decode(r.json()['data'][0]['b64_json'], validate=True)
        except (ValueError, KeyError, IndexError, TypeError):
            raise Problem('OpenAI returned no valid image. Check provider activity before retrying.')
        check(raw, 'OpenAI returned an empty image.')
        output.write_bytes(raw)
