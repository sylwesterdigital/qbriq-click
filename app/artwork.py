"""Free, licensed artwork discovery. Network destinations are explicitly allowlisted."""
import html
import io
import logging
import math
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from email.utils import parsedate_to_datetime
from urllib.parse import urljoin, urlparse, urlencode

import requests
from model import Problem, VERSION

USER_AGENT=f"QBRIQArtwork/{VERSION} (+https://qbriq.click; licensed artwork search)"
HEADERS = {"User-Agent":USER_AGENT,"Api-User-Agent":USER_AGENT}
HOSTS = {"upload.wikimedia.org", "www.artic.edu", "api.artic.edu", "images.metmuseum.org",
         "cdn.loc.gov", "tile.loc.gov", "images.nypl.org", "iiif.nypl.org",
         "live.staticflickr.com", "ids.si.edu", "api.openverse.org",
         "openaccess-cdn.clevelandart.org", "iiif.wellcomecollection.org"}
API_HOSTS = {"commons.wikimedia.org","api.artic.edu","collectionapi.metmuseum.org","www.loc.gov","api.openverse.org",
             "openaccess-api.clevelandart.org","api.wellcomecollection.org"}
MIMES = {"image/jpeg","image/png","image/webp"}
UUID = re.compile(r"[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}",re.I)
LICENSE_BY = re.compile(r"CC BY (1\.0|2\.0|2\.5|3\.0|4\.0)",re.I)
LOGGER = logging.getLogger(__name__)

def https_host(url, hosts):
    if not isinstance(url,str) or len(url)>3000:
        return False
    try:
        p=urlparse(url)
        return p.scheme=="https" and p.netloc in hosts and not p.username and not p.fragment
    except ValueError:
        return False

def allowed(url):
    if not https_host(url,HOSTS):return False
    p=urlparse(url)
    if p.netloc=="api.openverse.org":
        return bool(re.fullmatch(r"/v1/images/[a-fA-F0-9-]{36}/thumb/",p.path))
    return True

def public_link(url, fallback=""):
    if not isinstance(url,str) or len(url)>2000:return fallback
    try:
        p=urlparse(url)
        if p.scheme in ("https","http") and p.hostname and not p.username and not p.password:
            return url
    except ValueError:pass
    return fallback

class RepositoryResponseError(ValueError):
    """A bounded safe diagnostic instead of arbitrary remote HTML or JSON."""
def response_kind(r):
    mime=(r.headers.get("Content-Type") or "").split(";")[0].strip().lower()
    return mime if re.fullmatch(r"[a-z0-9.+-]+/[a-z0-9.+-]+",mime) and len(mime)<70 else "unknown content type"

def request(url, params=None, stream=False, image=False):
    """Follow only explicitly approved HTTPS redirects; never arbitrary Openverse origins."""
    valid=allowed if image else lambda u:https_host(u,API_HOSTS)
    for _ in range(4):
        if not valid(url):raise RepositoryResponseError("redirect blocked: destination is not an approved HTTPS repository")
        headers={**HEADERS,"Accept":"image/jpeg, image/png, image/webp" if image else "application/json"}
        r=requests.get(url,params=params,headers=headers,timeout=(4,12 if image else 8),
                       stream=stream,allow_redirects=False)
        if r.status_code not in (301,302,303,307,308):return r
        target=r.headers.get("Location")
        r.close()
        if not target:raise RepositoryResponseError("redirect missing Location header")
        url=urljoin(url,target);params=None
    raise RepositoryResponseError("too many repository redirects")

def get(url, params):
    with request(url,params) as r:
        r.raise_for_status()
        try:obj=r.json()
        except (ValueError,requests.RequestException):
            raise RepositoryResponseError(f"HTTP {r.status_code} returned {response_kind(r)}, not valid JSON") from None
        if not isinstance(obj,dict):raise RepositoryResponseError("unexpected JSON response shape")
        if obj.get("error"):
            # MediaWiki errors can arrive in an HTTP 200 response.
            code=obj["error"].get("code","unknown") if isinstance(obj["error"],dict) else "unknown"
            code=str(code)[:60]
            raise RepositoryResponseError("repository API error: "+(code if re.fullmatch(r"[a-zA-Z0-9_.-]+",code) else "unknown"))
        return obj

def records(obj,key):
    rows=obj.get(key)
    if not isinstance(rows,list):raise RepositoryResponseError("missing "+key+" list in repository JSON")
    return rows

def clean(s):
    return html.unescape(re.sub("<[^>]*>","",str(s or "")))[:500]

def open_licence(name, link, creator):
    if name.lower() in ("cc0","cc0 1.0","public domain","public domain mark","pdm"):
        pd=name.lower() in ("public domain","public domain mark","pdm")
        return ("Public domain" if pd else "CC0",
                "https://creativecommons.org/publicdomain/mark/1.0/" if pd else "https://creativecommons.org/publicdomain/zero/1.0/")
    match=LICENSE_BY.fullmatch(name)
    if match and creator:
        version=match[1]
        if link.rstrip("/") in (f"https://creativecommons.org/licenses/by/{version}",f"http://creativecommons.org/licenses/by/{version}"):
            return "CC BY "+version,f"https://creativecommons.org/licenses/by/{version}/"
    return None

BROWSER_SOURCES=("openverse","commons","chicago","cleveland","wellcome")
def request_spec(name,q):
    """Fixed, anonymous API endpoints shared between server and browser transports."""
    if name in ("commons","commons-video"):return ("https://commons.wikimedia.org/w/api.php",dict(action="query",generator="search",
           gsrsearch=q+(" filetype:video" if name=="commons-video" else " filetype:bitmap"),gsrnamespace=6,gsrlimit=24,prop="imageinfo",
           iiprop="url|extmetadata|mime",iiurlwidth=1000,format="json",formatversion=2,maxlag=5))
    if name=="chicago":return ("https://api.artic.edu/api/v1/artworks/search",{"q":q,
            "query[term][is_public_domain]":"true","fields":"id,title,artist_display,image_id,is_public_domain,description","limit":18})
    if name in ("openverse","flickr","stocksnap"):return ("https://api.openverse.org/v1/images/",{"q":q[:200],"license":"by,cc0,pdm","mature":"false","page_size":20,**({"source":name} if name!="openverse" else {})})
    if name=="cleveland":return ("https://openaccess-api.clevelandart.org/api/artworks/",{"q":q,"cc0":1,"has_image":1,"limit":18})
    if name=="wellcome":return ("https://api.wellcomecollection.org/catalogue/v2/images",
            {"query":q,"pageSize":18,"locations.license":"cc0,pdm,cc-by","include":"source.contributors,source.subjects"})
    raise ValueError("Unsupported browser repository")

def commons(q):
    url,params=request_spec("commons",q)
    yield from parse_commons(get(url,params))

def commons_video(q):
    url,params=request_spec("commons-video",q)
    yield from parse_commons(get(url,params),video=True)

def parse_commons(obj,video=False):
    pages=obj.get("query",{}).get("pages",[])
    if isinstance(pages,dict):pages=list(pages.values())
    if not isinstance(pages,list):raise RepositoryResponseError("Commons returned unexpected image records")
    for p in sorted(pages,key=lambda p:p.get("index",10000)):
        info=p.get("imageinfo") or []
        if not info:continue
        i=info[0];m=i.get("extmetadata",{})
        val=lambda k:m.get(k,{}).get("value","")
        title=clean(p.get("title","").removeprefix("File:"));desc=clean(val("ImageDescription"))
        creator=clean(val("Artist"))
        lic=open_licence(str(val("LicenseShortName")),str(val("LicenseUrl")),creator)
        thumb=i.get("thumburl") or i.get("url")
        if not lic or not allowed(thumb) or i.get("mime") not in ({"video/mp4","video/webm"} if video else MIMES):continue
        if video and (not allowed(i.get("url")) or i.get("size",0)>100*1024**2):continue
        if "watermark" in (title+" "+desc).lower():continue
        original=i.get("url")
        yield dict(title=title,creator=creator,description=desc,license=lic[0],license_url=lic[1],
                   source=public_link(i.get("descriptionurl")),image=thumb if not video or thumb!=original else "",
                   download_url=original if allowed(original) else thumb,repository="Wikimedia Commons",
                   **({"kind":"video","transport":"website"} if video else {}))

def chicago(q):
    url,params=request_spec("chicago",q)
    yield from parse_chicago(get(url,params))

def parse_chicago(obj):
    for p in records(obj,"data"):
        ident=p.get("image_id") or ""
        if p.get("is_public_domain") is not True or not re.fullmatch("[a-f0-9-]{36}",ident):continue
        base=f"https://www.artic.edu/iiif/2/{ident}/full/"
        yield dict(title=clean(p["title"]),creator=clean(p.get("artist_display")),description=clean(p.get("description")),
                   license="CC0",license_url="https://creativecommons.org/publicdomain/zero/1.0/",
                   source="https://www.artic.edu/artworks/"+str(int(p["id"])),image=base+"843,/0/default.jpg",
                   download_url=base+"1686,/0/default.jpg",repository="Art Institute of Chicago")

def met(q):
    base="https://collectionapi.metmuseum.org/public/collection/v1/"
    obj=get(base+"search",{"q":q,"hasImages":"true","isPublicDomain":"true"})
    ids=(obj.get("objectIDs") or [])[:4]
    if not ids:return
    def detail(ident):
        try:return ident,get(base+"objects/"+str(int(ident)),{})
        except requests.HTTPError as e:
            if getattr(e.response,"status_code",None) in (404,410):return ident,{}
            raise
    with ThreadPoolExecutor(max_workers=4) as pool:
        for ident,p in pool.map(detail,ids):
            image=p.get("primaryImageSmall","")
            if p.get("isPublicDomain") is not True or not allowed(image):continue
            original=p.get("primaryImage")
            yield dict(title=clean(p.get("title")),creator=clean(p.get("artistDisplayName")),
                       description=clean(" ".join(str(p.get(k) or "") for k in ("objectName","medium","culture"))),
                       license="CC0",license_url="https://creativecommons.org/publicdomain/zero/1.0/",
                       source="https://www.metmuseum.org/art/collection/search/"+str(int(p.get("objectID") or ident)),
                       image=image,download_url=original if allowed(original) else image,repository="Metropolitan Museum of Art")

def loc(q):
    obj=get("https://www.loc.gov/photos/",{"q":q,"fo":"json","c":25})
    for p in records(obj,"results"):
        rights=p.get("rights_advisory") or []
        if isinstance(rights,str):rights=[rights]
        if not any(re.fullmatch(r"(?:in the )?public domain[.]?",str(r).strip(),re.I) for r in rights):continue
        images=p.get("image_url") or []
        image=next((u for u in reversed(images) if allowed(u)),None)
        if not image:continue
        yield dict(title=clean(p.get("title")),creator=clean(", ".join(p.get("contributor") or [])),
                   description=clean(" ".join(str(v) for v in p.get("subject",[]) or [])),
                   license="Public domain",license_url="",source=public_link(p.get("id","")),image=image,
                   repository="Library of Congress")

def openverse(q):
    """Anonymous documented Openverse API. Import original only through fixed hosts or the official proxy."""
    url,params=request_spec("openverse",q)
    yield from parse_openverse(get(url,params))

def indexed_source(q,name):
    url,params=request_spec(name,q)
    yield from parse_openverse(get(url,params))

def parse_openverse(obj):
    for p in records(obj,"results"):
        ident=str(p.get("id",""))
        if not UUID.fullmatch(ident) or p.get("mature") is True or p.get("watermarked") is True:continue
        code=str(p.get("license","")).lower();creator=clean(p.get("creator"))
        name={"cc0":"CC0","pdm":"Public domain","by":"CC BY "+str(p.get("license_version",""))}.get(code)
        lic=open_licence(name,str(p.get("license_url","")),creator) if name else None
        if not lic:continue
        title=clean(p.get("title")) or "Untitled image"
        tags=" ".join(clean(t.get("name","")) for t in (p.get("tags") or []) if isinstance(t,dict))[:600]
        if "watermark" in (title+" "+tags).lower():continue
        if str(p.get("filetype") or "").lower() not in ("","jpg","jpeg","png","webp","tif","tiff"):continue
        proxy=f"https://api.openverse.org/v1/images/{ident}/thumb/"
        original=p.get("url")
        # Prefer a real provider thumbnail when supplied; otherwise use an
        # approved original, avoiding an unnecessary aggregator thumbnail hop.
        thumbnail=p.get("thumbnail")
        preview=next((u for u in (thumbnail,original) if allowed(u) and urlparse(u).hostname!="api.openverse.org"),proxy)
        source=public_link(p.get("foreign_landing_url"),f"https://openverse.org/image/{ident}")
        provider=clean(p.get("provider") or p.get("source") or "Openverse")
        yield dict(title=title,creator=creator,description=tags,tags=tags,license=lic[0],license_url=lic[1],
                   source=source,image=proxy,preview_url=preview,original_url=public_link(original),repository="Openverse",
                   collection=provider,record_id=ident,
                   download_url=original if allowed(original) else proxy+"?full_size=true&compressed=false",
                   fallback_url=proxy+"?full_size=true&compressed=false")

def cleveland(q):
    url,params=request_spec("cleveland",q)
    yield from parse_cleveland(get(url,params))

def parse_cleveland(obj):
    for p in records(obj,"data"):
        if p.get("share_license_status")!="CC0":continue
        images=p.get("images") or {}
        web=(images.get("web") or {}).get("url")
        large=(images.get("print") or {}).get("url")
        if not allowed(web):continue
        creator=", ".join(clean(c.get("description") or c.get("name")) for c in (p.get("creators") or []) if isinstance(c,dict))
        source=public_link(p.get("url"))
        if not source:continue
        yield dict(title=clean(p.get("title")) or "Untitled artwork",creator=creator,
                   description=clean(p.get("description") or p.get("tombstone")),
                   license="CC0",license_url="https://creativecommons.org/publicdomain/zero/1.0/",
                   source=source,image=web,download_url=large if allowed(large) else web,
                   repository="Cleveland Museum of Art")

def wellcome(q):
    url,params=request_spec("wellcome",q)
    yield from parse_wellcome(get(url,params))

def parse_wellcome(obj):
    for p in records(obj,"results"):
        src=p.get("source") or {};ident=str(src.get("id",""));image_id=str(p.get("id",""))
        if not re.fullmatch(r"[a-zA-Z0-9]{4,40}",ident) or not re.fullmatch(r"[a-zA-Z0-9]{4,40}",image_id):continue
        creator=", ".join(clean(c.get("agent",{}).get("label")) for c in (src.get("contributors") or []) if isinstance(c,dict))
        for loc in p.get("locations") or []:
            # Rights apply to the specific image location, not the catalogue description or a thumbnail.
            if (loc.get("locationType") or {}).get("id")!="iiif-image":continue
            if any((a.get("status") or {}).get("id") not in (None,"open") for a in (loc.get("accessConditions") or [])):continue
            info=loc.get("url")
            if not isinstance(info,str) or not re.fullmatch(r"https://iiif\.wellcomecollection\.org/(?:image|thumbs)/[a-zA-Z0-9_.-]+/info\.json",info):continue
            rights=loc.get("license") or {};code=rights.get("id")
            link=str(rights.get("url") or "")
            credited=creator or clean(loc.get("credit"))
            if code in ("cc0","pdm"):lic=open_licence(code,link,credited)
            elif code=="cc-by":
                match=re.fullmatch(r"https?://creativecommons\.org/licenses/by/(1\.0|2\.0|2\.5|3\.0|4\.0)/?",link)
                lic=open_licence("CC BY "+match[1],link,credited) if match else None
            else:lic=None
            if not lic:continue
            base=info[:-len("info.json")]
            yield dict(title=clean(src.get("title")) or "Untitled image",creator=credited,
                       description=clean(" ".join(str(x.get("label") or "") for x in src.get("subjects",[]) if isinstance(x,dict))),
                       license=lic[0],license_url=lic[1],source=f"https://wellcomecollection.org/works/{ident}/images?id={image_id}",
                       image=base+"full/800,/0/default.jpg",download_url=base+"full/1800,/0/default.jpg",
                       repository="Wellcome Collection",record_id=image_id)
            break

# Local, conservative visual vocabulary. Keep multiple concrete words, not just the first match.
TRANSLATIONS={
    'nóż':'knife','noża':'knife','noże':'knives','ostrze':'blade','krew':'blood','miłość':'love',
    'noc':'night','morze':'sea','las':'forest','ogień':'fire','deszcz':'rain','samotność':'solitude',
    'śmierć':'death','miasta':'city','miasto':'city','ulica':'street','ulicy':'street','światło':'light',
    'ciemność':'darkness','cień':'shadow','twarz':'face','ręce':'hands','ręka':'hand','serce':'heart',
    'dom':'house','okno':'window','drzwi':'door','woda':'water','wiatr':'wind','niebo':'sky',
    'słońce':'sun','księżyc':'moon','droga':'road','sen':'dream','oczy':'eyes','płomień':'flame',
    'łzy':'tears','kamień':'stone','lustro':'mirror','ptak':'bird','pociąg':'train','człowiek':'person',
    'kobieta':'woman','mężczyzna':'man','niedźwiedź':'bear','niedźwiadków':'bears','niedźwiadek':'bear',
    'niedźwiedzia':'bear','miś':'teddy bear','misio':'teddy bear','misia':'teddy bear','misiu':'teddy bear',
    'biały':'white','białych':'white','polarny':'polar','polarnych':'polar','białe':'white',
    'chórek':'choir','chór':'choir','śpiew':'singing','śpiewają':'singing','śpiewający':'singing',
    'router':'router','routerem':'router','routera':'router','internet':'internet','internetu':'internet',
    'sieć':'network','sieci':'network','komputer':'computer','komputera':'computer','komputery':'computers',
    'telefon':'phone','telefonu':'phone','ekran':'screen','ekranu':'screen','kabel':'cable','kabla':'cable',
    'połączenie':'connection','połączono':'connected','dostępu':'access','dostęp':'access','bezprzewodowy':'wireless',
    'kurz':'dust','kurzu':'dust','korytarz':'hallway','korytarzu':'hallway','podłoga':'floor','podłodze':'floor',
    'chodnik':'carpet','chodniku':'carpet','stół':'table','stole':'table','szafa':'wardrobe','szafy':'wardrobe',
    'pokój':'room','pokoju':'room','kuchnia':'kitchen','kuchni':'kitchen','łóżko':'bed','krzesło':'chair',
    'drzewo':'tree','drzewa':'trees','góra':'mountain','góry':'mountains','kot':'cat','kota':'cat','pies':'dog',
    'samochód':'car','samochodu':'car','kwiat':'flower','kwiaty':'flowers','śnieg':'snow','lód':'ice',
    'zima':'winter','zimą':'winter','pustynia':'desert','ocean':'ocean','plaża':'beach','rzeka':'river',
    'fabryka':'factory','maszyna':'machine','robot':'robot','telewizor':'television','książka':'book',
    'książki':'books','biblioteka':'library','sklep':'shop','sklepu':'shop','tłum':'crowd','twarze':'faces',
    'stary':'old','stare':'old','czerwony':'red','czerwone':'red','czarny':'black','czarne':'black',
}
STOP=set("the a an of in is where and file jpg png jpeg to for with from on at by it was are be do not no this that you have will what how why when just about as or i me my we our your there".split())|set("gdzie jest czy nie sie się to na do w z i co jak że o dlaczego brak za pod nad oraz od po dla przez ten ta te tam tutaj ale już jeszcze".split())
def terms(text):
    words=re.findall(r"[^\W_]+",str(text).lower().replace("wi-fi","wifi"))
    def stem(w):
        if w=="knives":return "knife"
        if len(w)>4 and w.endswith("ies"):return w[:-3]+"y"
        if len(w)>3 and w.endswith("s") and not w.endswith(("ss","us","is")):return w[:-1]
        return w
    return {stem(w) for w in words if w not in STOP and len(w)>1}

def vocal_only(text):
    words=re.findall(r"[^\W_]+",str(text).casefold())
    useful=[w for w in words if w not in STOP and not w.isdigit()]
    if not useful:return True
    def vocal(w):
        reduced=re.sub(r"(.)\1{2,}",r"\1",w)
        return bool(re.search(r"(.)\1{2,}",w) or
                    re.fullmatch(r"(?:na|la|ha|oh|oo|ah|ow|da|ba|ma|ta|pa|hey|yo|hmm|mmm|ooh|uh|eh|mm|aa)+",reduced))
    return all(vocal(w) for w in useful)

def resolve_query(q,context=()):
    if not vocal_only(q):return q,""
    for near in context:
        if near and not vocal_only(near):
            return near,"Vocalisation or non-visual lyric: using a nearby caption."
    return "","Vocalisation or non-visual lyric: enter visual keywords."

def query_plan(q):
    text=" ".join(q.strip().split())[:500]
    lower=text.lower()
    words=re.findall(r"[^\W_]+",lower.replace("wi-fi","wifi"))
    # A connected-but-offline lyric is a visual technology topic, not an exact phrase on museum labels.
    if (("internet" in lower or "wi-fi" in lower or "wifi" in lower) and
        any(w in lower for w in ("połącz","dostęp","brak","router","connect","network"))):
        extra=[TRANSLATIONS[w] for w in words if w in TRANSLATIONS and TRANSLATIONS[w] in ("dust","hallway","table","knife","cable","computer","phone")]
        return list(dict.fromkeys(["wifi router"+(" "+" ".join(dict.fromkeys(extra[:2])) if extra else ""),
                                    "wireless router", "computer network"]))
    mapped=list(dict.fromkeys(TRANSLATIONS[w] for w in words if w in TRANSLATIONS))
    if mapped:
        # Preserve distinctive proper names and recognised English terms (not arbitrary Polish fillers).
        for w in words:
            if w in ("ikea","wifi","usb","ascii","crt","vhs","internet") and w not in mapped:mapped.append(w)
        main=" ".join(mapped[:6])
        variants=[main]
        if len(mapped)>2:
            if "bears" in mapped or "bear" in mapped or "teddy bear" in mapped:
                animal=next(w for w in mapped if w in ("bears","bear","teddy bear"))
                variants.append(" ".join([w for w in ("white","polar") if w in mapped]+[animal]))
            else:variants.append(" ".join(mapped[:3]))
        if len(mapped)>1:variants.append(" ".join(mapped[:2]))
        # The original language remains useful to Commons for multilingual descriptions.
        if len(variants)<3 and text.casefold()!=main.casefold():variants.append(text[:200])
        return list(dict.fromkeys(variants))[:3]
    useful=[w for w in words if w not in STOP]
    if len(useful)>6:
        return list(dict.fromkeys([" ".join(useful[:6])," ".join(useful[:3]),text[:200]]))
    return [text[:200]]

def keywords(q):
    return query_plan(q)[0]

def relevance(item,q):
    wanted=terms(q);title=terms(item.get("title",""));desc=terms(item.get("description",""));tags=terms(item.get("tags",""))
    if not wanted:return 0
    return 4*len(wanted&title)+2*len(wanted&tags)+len(wanted&desc)

SOURCES = ("openverse","commons","chicago","met","loc","cleveland","wellcome")
_cooldown={}
_lock=threading.Lock()

def browser_requests(plan,names):
    requests_by_source=[]
    for name in names:
        variants=[]
        for query in plan[:2]:
            url,params=request_spec(name,query)
            if name=="commons":
                params={**params,"origin":"*"}
            if name=="cleveland":
                url=url.rstrip("/")
            variants.append({"query":query,"url":url+"?"+urlencode(params)})
        requests_by_source.append({"id":name,"variants":variants})
    return requests_by_source

def browser_results(name,obj,variant,plan):
    """Normalise browser-supplied public API data. It is NOT independently fetched or authenticated."""
    parsers={"commons":parse_commons,"chicago":parse_chicago,"openverse":parse_openverse,
             "cleveland":parse_cleveland,"wellcome":parse_wellcome}
    if not isinstance(obj,dict) or obj.get("error"):raise RepositoryResponseError("unexpected or error repository JSON")
    if name not in parsers:raise RepositoryResponseError("unsupported browser repository")
    items=[]
    for item in parsers[name](obj):
        # Source and image URL allowlists apply before anything is signed.
        if not allowed(item.get("image")):continue
        item["matched_query"]=variant
        item["relevance"]=max(relevance(item,q) for q in plan)
        item["transport"]="browser"
        item["metadataVerification"]="browser-provided"
        if any(same_artwork(item,old) for old in items):continue
        items.append(item)
        if len(items)>=24:break
    items.sort(key=lambda item:item["relevance"],reverse=True)
    return items

def cooldown_duration(e):
    response=getattr(e,"response",None)
    status=getattr(response,"status_code",None)
    if status==429:
        value=response.headers.get("Retry-After","")
        try:seconds=float(value)
        except (ValueError,TypeError):
            try:seconds=parsedate_to_datetime(value).timestamp()-time.time()
            except (ValueError,TypeError,OverflowError,AttributeError):seconds=60
        return min(3600,max(15,seconds)) if math.isfinite(seconds) else 60
    if status in (401,403):return 300
    if status==410:return 3600
    if isinstance(e,RepositoryResponseError):return 60
    if status in (500,502,503,504) or isinstance(e,requests.RequestException):return 25
    return 0

def reason(e):
    status=getattr(getattr(e,"response",None),"status_code",None)
    if status:
        label={401:"authentication required",403:"access refused",410:"resource gone",429:"rate limit"}.get(status,"")
        response=e.response
        kind=response_kind(response)
        proxy=" · proxy/CDN indicated" if any(k in response.headers for k in ("Via","CF-Ray","X-Cache","X-Squid-Error")) else ""
        return f"HTTP {status}"+(f" ({label})" if label else "")+f" · {kind}"+proxy
    if isinstance(e,requests.Timeout):return "connection/read timeout"
    if isinstance(e,requests.ConnectionError):return "network/DNS/TLS connection failed"
    if isinstance(e,RepositoryResponseError):return str(e)
    if isinstance(e,ValueError):return "invalid repository data"
    return type(e).__name__

def same_artwork(a,b):
    """Match stable source records or trusted original URLs across aggregators."""
    if a.get("repository")=="Website" or b.get("repository")=="Website":
        return bool(a.get("download_url") and a["download_url"]==b.get("download_url"))
    for ka in ("image","download_url","original_url"):
        if a.get(ka) and any(a[ka]==b.get(kb) for kb in ("image","download_url","original_url")):return True
    if a.get("repository")!="Website" and b.get("repository")!="Website" and a.get("source") and a["source"]==b.get("source"):return True
    return bool(a.get("record_id") and a.get("record_id")==b.get("record_id") and a.get("repository")==b.get("repository"))

def search(q, source=None):
    plan=query_plan(q)
    providers={"openverse":openverse,"commons":commons,"chicago":chicago,"met":met,"loc":loc,"cleveland":cleveland,"wellcome":wellcome}
    providers.update({"commons-video":commons_video,"flickr":lambda q:indexed_source(q,"flickr"),"stocksnap":lambda q:indexed_source(q,"stocksnap")})
    names=[source] if source in providers else list(SOURCES)
    started=time.monotonic()
    def run(name):
        fn=providers[name]
        with _lock:
            entry=_cooldown.get(name)
            if entry and entry[0]>time.monotonic():
                return [],f"{name}: {entry[1]} · retry in {math.ceil(entry[0]-time.monotonic())}s"
        items=[];error=None
        # Avoid spending the anonymous aggregator rate budget on multiple variants per scene.
        variants=plan[:1] if name in ("met","loc") else plan[:2]
        if name=="commons" and len(plan)>1 and any(c in q.lower() for c in "ąćęłńóśźż"):
            variants=list(dict.fromkeys([*plan[:2],q[:200]]))[:3]
        for variant in variants:
            if time.monotonic()-started>18:break
            try:
                LOGGER.info("Artwork %s · searching %s",name,variant)
                for item in fn(variant):
                    item["matched_query"]=variant
                    item["relevance"]=max(relevance(item,v) for v in plan)
                    items.append(item)
                if any(i["relevance"]>0 for i in items):break
            except (requests.RequestException,ValueError,KeyError,TypeError,IndexError,AttributeError) as e:
                msg=reason(e);delay=cooldown_duration(e)
                if delay:
                    with _lock:_cooldown[name]=(time.monotonic()+delay,msg)
                error=f"{name}: {msg}"+(f" · retry in {math.ceil(delay)}s" if delay else "")
                LOGGER.warning("Artwork source %s",error)
                break
        LOGGER.info("Artwork %s · %s result(s) · %.1fs",name,len(items),time.monotonic()-started)
        return items,error
    results=[];errors=[]
    with ThreadPoolExecutor(max_workers=len(names)) as pool:
        for items,error in pool.map(run,names):
            results.extend(items)
            if error:errors.append(error)
    # Prefer relevant records and collapse the same asset across indexing sources.
    results.sort(key=lambda i:i.get("relevance",0),reverse=True)
    unique=[]
    for item in results:
        if not any(same_artwork(item,old) for old in unique):unique.append(item)
    return unique[:60],errors

def download(item,path):
    """Original/large source first, then approved full-size proxy, then labelled preview fallback."""
    urls=list(dict.fromkeys(u for u in (item.get("download_url"),item.get("fallback_url"),item.get("image")) if allowed(u)))
    if not urls:raise Problem("Unapproved artwork host.")
    failures=[]
    for url in urls:
        try:
            with request(url,stream=True,image=True) as r:
                if r.status_code!=200:
                    failures.append(f"HTTP {r.status_code}");continue
                if r.headers.get("Content-Type","").split(";")[0].lower() not in MIMES:
                    failures.append("unsupported image type");continue
                length=r.headers.get("Content-Length")
                if length and length.isdigit() and int(length)>20*1024**2:
                    failures.append("image exceeds 20 MiB");continue
                size=0
                with path.open("wb") as f:
                    for chunk in r.iter_content(65536):
                        size+=len(chunk)
                        if size>20*1024**2:raise ValueError("image exceeds 20 MiB")
                        f.write(chunk)
                if not size:raise ValueError("empty image")
                return {"url":url,"previewFallback":bool(url==item.get("image") and url!=item.get("download_url"))}
        except (requests.RequestException,ValueError) as e:
            failures.append(reason(e) if isinstance(e,requests.RequestException) else str(e)[:100])
    path.unlink(missing_ok=True)
    LOGGER.warning("Artwork download failed · %s · %s",item.get("repository"),"; ".join(failures))
    raise Problem("Repository download failed: "+("; ".join(dict.fromkeys(failures)) or "image unavailable"),502)

# Preview requests are separate from full media downloads. Never persist these
# bytes as project media and never retry a refused/rate-limited host.
PREVIEW_LIMIT=6*1024**2
_preview_cooldown={}
def preview_urls(item):
    return list(dict.fromkeys(u for u in (item.get("preview_url"),item.get("image")) if allowed(u)))

def thumbnail(item):
    urls=preview_urls(item)
    if not urls:raise Problem("No approved artwork preview is available.",422)
    failures=[]
    for url in urls:
        host=urlparse(url).hostname
        with _lock:
            prior=_preview_cooldown.get(host)
            # A refused Openverse search also applies to its thumbnail host.
            search_prior=_cooldown.get("openverse") if host=="api.openverse.org" else None
            blocked=next((v for v in (prior,search_prior) if v and v[0]>time.monotonic()),None)
        if blocked:
            failures.append(blocked[1]);continue
        try:
            with request(url,stream=True,image=True) as r:
                r.raise_for_status()
                mime=response_kind(r)
                if mime not in MIMES:raise RepositoryResponseError("preview is not JPEG, PNG or WebP")
                length=r.headers.get("Content-Length","")
                if length.isdigit() and int(length)>PREVIEW_LIMIT:raise RepositoryResponseError("preview exceeds 6 MiB")
                out=io.BytesIO()
                for chunk in r.iter_content(65536):
                    if out.tell()+len(chunk)>PREVIEW_LIMIT:raise RepositoryResponseError("preview exceeds 6 MiB")
                    out.write(chunk)
                content=out.getvalue()
                valid=(mime=="image/jpeg" and content.startswith(b"\xff\xd8\xff") or
                       mime=="image/png" and content.startswith(b"\x89PNG\r\n\x1a\n") or
                       mime=="image/webp" and content[:4]==b"RIFF" and content[8:12]==b"WEBP")
                if not valid:raise RepositoryResponseError("invalid preview image")
                return content,mime
        except (requests.RequestException,ValueError) as e:
            msg=reason(e);failures.append(msg)
            status=getattr(getattr(e,"response",None),"status_code",None)
            if status in (401,403,429):
                with _lock:_preview_cooldown[host]=(time.monotonic()+cooldown_duration(e),msg)
    raise Problem("Preview unavailable: "+("; ".join(dict.fromkeys(failures)) or "no preview image"),502)
