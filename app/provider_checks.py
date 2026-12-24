"""User-initiated, non-generative provider diagnostics. Credentials never enter output."""
import json
import re
import time
from decimal import Decimal, InvalidOperation

import requests

META = "https://api.meta.ai/v1"
XAI = "https://api.grok.com/v1"
XAI_COMPAT = "https://api.x.ai/v1"
XAI_BASES = (XAI, XAI_COMPAT)
MANAGEMENT = "https://management-api.x.ai/v1"
MAX_RESPONSE = 8 * 1024**2
ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:/-]{0,199}\Z")
TEAM = re.compile(r"[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}\Z")
RATE_HEADERS = (
    "x-ratelimit-limit-tokens", "x-ratelimit-remaining-tokens",
    "x-ratelimit-limit-requests", "x-ratelimit-remaining-requests",
)


def failure(status):
    if status == 401:
        return "Authentication rejected. Check whether the API key is valid."
    if status == 403:
        return "Access denied. Check key permissions or account restrictions."
    if status == 402:
        return "Provider reports a billing or credit requirement."
    if status == 404:
        return "Endpoint unavailable for this key or account."
    if status == 429:
        return "Provider rate limit reached. Try again later."
    if status >= 500:
        return "Provider temporarily unavailable. Try again later."
    return "Unexpected provider response."


def get(url, token, label):
    """Only call fixed, documented HTTPS URLs. Never forward authorization on redirects."""
    result = {"label": label, "ok": False, "http": None}
    try:
        openai = url.startswith("https://api.openai.com/v1/")
        if openai:
            from openai_images import BearerAuth, error_detail
        auth = {"auth": BearerAuth(token)} if openai else {}
        with requests.request("GET", url, headers={
            "Authorization": "Bearer " + token, "Accept": "application/json",
        }, timeout=(5, 12), allow_redirects=False, stream=True, **auth) as response:
            result["http"] = response.status_code
            if response.status_code != 200:
                result["message"] = failure(response.status_code)
                if openai:
                    # Bound error payload inspection; never expose raw error.message.
                    body = bytearray()
                    for block in response.iter_content(8192):
                        if len(body)+len(block)>65536:break
                        body.extend(block)
                    try:payload=json.loads(body)
                    except (ValueError,UnicodeError):payload=None
                    result["message"] = error_detail(response.status_code,payload,response.headers,token)
                return result, None, {}
            body = bytearray()
            for block in response.iter_content(64 * 1024):
                if len(body) + len(block) > MAX_RESPONSE:
                    result["message"] = "Provider response too large to inspect safely."
                    return result, None, {}
                body.extend(block)
            payload = json.loads(body)
            if not isinstance(payload, dict):
                raise ValueError("Unexpected JSON shape")
            headers = {}
            for field in RATE_HEADERS:
                value = response.headers.get(field)
                if isinstance(value, str) and re.fullmatch(r"\d{1,15}", value):
                    headers[field] = int(value)
            result.update(ok=True, message="Response received.")
            return result, payload, headers
    except requests.Timeout:
        result["message"] = "Provider connection timed out."
    except requests.RequestException:
        result["message"] = "Could not connect securely to the provider."
    except (ValueError, UnicodeError):
        result["message"] = "Provider returned an unexpected response format."
    return result, None, {}


def models(payload, secret):
    """Expose only documented model IDs and aliases, not arbitrary upstream content."""
    if payload is None or not isinstance(payload.get("data"), list):
        return None
    names = set()
    for entry in payload["data"]:
        if not isinstance(entry, dict):
            continue
        name = entry.get("id")
        if isinstance(name, str) and ID.fullmatch(name) and secret not in name:
            names.add(name)
    return sorted(names)[:500]


def team_info(payload, secret):
    if not payload:
        return None
    team = payload.get("team_id")
    flags = ("api_key_blocked", "api_key_disabled", "team_blocked")
    # A malformed 200 is not confirmation that an account is enabled.
    if not isinstance(team, str) or not TEAM.fullmatch(team) or secret in team:
        return None
    if not all(type(payload.get(k)) is bool for k in flags):
        return None
    return {"teamId": team, "keyBlocked": payload["api_key_blocked"],
            "keyDisabled": payload["api_key_disabled"], "teamBlocked": payload["team_blocked"]}


def not_expected(check, message):
    if check["ok"]:
        check.update(ok=False, message=message)


def test(provider, token):
    base = {"meta": META, "xai": XAI, "openai": "https://api.openai.com/v1"}[provider]
    result = {"provider": provider, "checks": [], "models": [], "modelCount": 0,
              "state": "error", "message": "Connection check failed.", "rateLimits": {}}
    account = None
    if provider == "xai":
        key, payload, headers = get(base + "/api-key", token, "API key status")
        account = team_info(payload, token)
        if account is None:
            not_expected(key, "Key-status response did not contain the documented account fields.")
        result["checks"].append(key)
        if account is not None:
            result["account"] = account
    cat, payload, headers = get(base + "/models", token, "Available models")
    names = models(payload, token)
    if names is None:
        not_expected(cat, "Response did not contain a model list.")
    else:
        result.update(models=names, modelCount=len(names), rateLimits=headers)
    result["checks"].append(cat)
    if account is not None and any(account[k] for k in ("keyBlocked", "keyDisabled", "teamBlocked")):
        result.update(state="error", message="xAI reports that this key or its team is blocked or disabled.")
    elif cat["ok"] and names and (provider != "xai" or account is not None):
        result.update(state="ok", message="Connection verified. Model catalog received.")
    elif cat["ok"] or account is not None:
        result.update(state="limited", message="Provider responded, but model access or key status is limited.")
        if cat["ok"] and not names:
            result["message"] = "Provider responded, but no models were returned for this key."
    else:
        result["message"] = cat["message"]
    return result


def balance(inference_key, management_key):
    """Resolve the team using the inference key. Use the management key only for this GET."""
    result = {"state": "error", "checks": []}
    status, payload, _ = get(XAI + "/api-key", inference_key, "Resolve xAI team")
    account = team_info(payload, inference_key)
    if account is None:
        not_expected(status, "Could not verify the team associated with this API key.")
        return dict(result, checks=[status], message=status["message"])
    result["checks"].append(status)
    team = account["teamId"]
    check, payload, _ = get(
        MANAGEMENT + "/billing/teams/" + team + "/prepaid/balance",
        management_key, "Prepaid balance")
    result["checks"].append(check)
    if not check["ok"]:
        return dict(result, message=check["message"])
    total = payload.get("total")
    val = total.get("val") if isinstance(total, dict) else None
    if not isinstance(val, str) or not re.fullmatch(r"-?\d{1,15}", val):
        not_expected(check, "Prepaid balance was not present in the response.")
        return dict(result, message=check["message"])
    # The documented ledger records purchases as negative amounts and spend as positive.
    # Never treat a positive ledger as credit; expose the signed total too for clarity.
    signed = int(val)
    return dict(result, state="ok", message="Prepaid balance received.", teamId=team,
                creditCents=max(0, -signed), ledgerCents=signed, currency="USD")


def generation_access(token, model, prefer=None):
    """Check the exact model against provider-owned inference catalogs, without generation."""
    order = list(XAI_BASES)
    if prefer in XAI_BASES:
        order.remove(prefer)
        order.insert(0, prefer)
    route = "/video-generation-models" if model.startswith("grok-imagine-video") else "/image-generation-models"
    checks, available = [], set()
    for base in order:
        host = base.split("://", 1)[1].split("/", 1)[0]
        status, payload, _ = get(base + route, token, host + " · " + route[1:])
        checks.append(status)
        entries = payload.get("models") if payload else None
        # Older public API deployments may not provide a modality-specific catalog.
        # A verified exact ID in the general catalog is sufficient in that case.
        if status["http"] in (404, 405):
            status, payload, _ = get(base + "/models", token, host + " · models")
            checks.append(status)
            entries = payload.get("data") if payload else None
        if not isinstance(entries, list):
            not_expected(status, "No documented model catalog in the response.")
            continue
        names = set()
        for entry in entries:
            if not isinstance(entry, dict):
                continue
            aliases = entry.get("aliases")
            candidates = [entry.get("id")] + (aliases if isinstance(aliases, list) else [])
            names.update(n for n in candidates if isinstance(n, str) and ID.fullmatch(n) and token not in n)
        available.update(names)
        status["message"] = "Selected model available." if model in names else "Selected model not listed for this API key."
        status["ok"] = model in names
        if model in names:
            return dict(state="ok", base=base, checks=checks, models=sorted(available)[:500],
                        modelCount=min(len(available), 500), message=f"{model} available on {host}.")
    summary = "; ".join(c["label"] + (f" HTTP {c['http']}" if c["http"] is not None else " no response")
                        for c in checks)
    missing = f"{model} is not verified for this API key"
    if available:
        message = missing + ". Available models: " + ", ".join(sorted(available)[:10]) + "."
    else:
        message = missing + ". " + summary + "."
    return dict(state="error", checks=checks, models=sorted(available)[:500],
                modelCount=min(len(available), 500), message=message)



def openai_generation_access(token, model):
    """Read-only exact model retrieval; does not generate or bill for an image."""
    from openai_images import MODELS, API
    if model not in MODELS:
        return dict(state="error",message="Unsupported OpenAI image model.",checks=[],models=[],modelCount=0)
    status,payload,headers=get(API+"/models/"+model,token,"Selected OpenAI model")
    available=status["ok"] and isinstance(payload,dict) and payload.get("id")==model
    if not available and status["ok"]:
        not_expected(status,"OpenAI did not return the exact selected model.")
    return dict(state="ok" if available else "error",checks=[status],models=[model] if available else [],
                modelCount=int(available),rateLimits=headers,
                message=(model+" is visible to this key. Generation permission and credits still depend on the project."
                         if available else status["message"]))


def openai_usage(admin):
    """Seven complete UTC days, organization-wide; never infer prepaid balance."""
    end = int(time.time()) // 86400 * 86400
    query = f"?start_time={end-7*86400}&end_time={end}&bucket_width=1d&limit=7"
    checks, totals = [], {}
    for route, label in (("usage/completions", "Text token usage"), ("usage/images", "Image usage"), ("costs", "Organization costs")):
        status, payload, _ = get("https://api.openai.com/v1/organization/" + route + query, admin, label)
        checks.append(status)
        if not status["ok"]:
            continue
        try:
            if payload.get("has_more") or not isinstance(payload["data"], list):
                raise ValueError()
            rows = [r for b in payload["data"] for r in b["results"]]
            if route == "costs":
                if any(r["amount"]["currency"].lower() != "usd" for r in rows):
                    raise ValueError()
                value = sum((Decimal(str(r["amount"]["value"])) for r in rows), Decimal(0))
                if not value.is_finite(): raise ValueError()
                totals["costUSD"] = str(value)
            else:
                fields = ("input_tokens", "output_tokens") if route.endswith("completions") else ("images",)
                for field in fields:
                    values = [r[field] for r in rows]
                    if any(type(v) is not int or v < 0 for v in values): raise ValueError()
                    totals[field] = sum(values)
        except (KeyError, TypeError, ValueError, InvalidOperation, AttributeError):
            not_expected(status, "Incomplete or unexpected usage response.")
    return dict(state="ok" if all(c["ok"] for c in checks) else "limited" if totals else "error", checks=checks, usage=totals, message="Organization usage · previous seven complete UTC days. Prepaid balance is not available through this check.")
