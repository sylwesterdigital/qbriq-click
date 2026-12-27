"""Bounded, anonymous HTTPS crawl and metadata matching for permitted visual assets."""
import http.client
import ipaddress
import json
import logging
import re
import socket
import ssl
import threading
import time
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit, urlunsplit
from urllib.robotparser import RobotFileParser

import artwork
from model import Problem

AGENT = "QBRIQArtwork"
VIDEO = {"video/mp4", "video/webm"}
IMAGES = artwork.MIMES
MAX_VIDEO = 100 * 1024**2
MAX_IMAGE = 20 * 1024**2
CACHE = {}
LOCK = threading.Lock()
LOGGER=logging.getLogger(__name__)

def url(value, base=""):
    try:
        p = urlsplit(urljoin(base, value))
        if (p.scheme != "https" or not p.hostname or p.username or p.password or
                p.port not in (None,443) or len(p.geturl()) > 2000 or
                any(ord(c)<33 or ord(c)>126 for c in p.geturl()) or "\\" in p.geturl()):
            raise ValueError()
        if p.hostname.endswith(".") or not re.fullmatch(r"[a-zA-Z0-9.-]+",p.hostname):
            raise ValueError()
        return urlunsplit(("https",p.hostname.lower(),p.path or "/",p.query,""))
    except (ValueError, TypeError):
        raise Problem("Use a public HTTPS URL without credentials or a custom port.",400)

def addresses(host):
    try:
        ips = list(dict.fromkeys(x[4][0] for x in socket.getaddrinfo(host,443,type=socket.SOCK_STREAM)))
    except OSError:
        raise Problem("Website DNS lookup failed.",502) from None
    if not ips or any(not ipaddress.ip_address(ip).is_global or ipaddress.ip_address(ip).is_multicast for ip in ips):
        raise Problem("Private, reserved and local network destinations are blocked.",403)
    return ips

class PinnedHTTPS(http.client.HTTPSConnection):
    def __init__(self, host, ip, timeout):
        super().__init__(host,443,timeout=timeout,context=ssl.create_default_context())
        self.ip=ip
    def connect(self):
        raw=socket.create_connection((self.ip,443),self.timeout)
        try:
            self.sock=self._context.wrap_socket(raw,server_hostname=self.host)
        except BaseException:
            raw.close()
            raise

def fetch(target, limit, types, deadline, rules=None, origin=None, missing=False, dest=None):
    for _ in range(4):
        target=url(target)
        p=urlsplit(target)
        if origin and p.hostname!=origin:
            raise Problem("Website page redirected outside the selected host.",403)
        if rules is not None:
            rules.allow(target,deadline)
        if time.monotonic()>=deadline:
            raise Problem("Website request timed out.",504)
        conn=PinnedHTTPS(p.hostname,addresses(p.hostname)[0],min(6,max(.1,deadline-time.monotonic())))
        try:
            conn.request("GET",p.path+("?" + p.query if p.query else ""),headers={"User-Agent":artwork.USER_AGENT,"Accept":"*/*","Accept-Encoding":"identity"})
            r=conn.getresponse()
            if r.status in (301,302,303,307,308):
                if not r.getheader("Location"):raise Problem("Website redirect has no destination.",502)
                target=url(r.getheader("Location"),target)
                continue
            if missing and r.status in (404,410):return b"","",target
            if r.status!=200:raise Problem("Website HTTP "+str(r.status),502)
            mime=(r.getheader("Content-Type") or "").split(";")[0].strip().lower()
            if mime not in types:raise Problem("Unsupported website response type: "+mime[:60],422)
            length=r.getheader("Content-Length","")
            if length.isdigit() and int(length)>limit:raise Problem("Website asset exceeds size limit.",413)
            out=bytearray(); size=0
            while True:
                if time.monotonic()>=deadline:raise Problem("Website transfer timed out.",504)
                chunk=r.read1(65536)
                if not chunk:break
                size+=len(chunk)
                if size>limit:raise Problem("Website asset exceeds size limit.",413)
                if dest is None:out.extend(chunk)
                else:dest.write(chunk)
            if not size:raise Problem("Website returned empty content.",502)
            return bytes(out),mime,target
        except (OSError,http.client.HTTPException) as e:
            raise Problem("Website connection failed: "+type(e).__name__,502) from None
        finally:conn.close()
    raise Problem("Too many website redirects.",502)

class Robots:
    def __init__(self):self.rules={};self.last={}
    def allow(self,target,deadline):
        host=urlsplit(target).hostname
        if host not in self.rules:
            body,_,_=fetch("https://"+host+"/robots.txt",256*1024,{"text/plain","text/html"},deadline,origin=host,missing=True)
            r=RobotFileParser();r.parse(body.decode("utf-8","replace").splitlines())
            self.rules[host]=r
        if not self.rules[host].can_fetch(AGENT,target):
            raise Problem("Website robots.txt disallows this resource.",403)
        delay=max(.25,self.rules[host].crawl_delay(AGENT) or 0)
        wait=max(0,self.last.get(host,0)+delay-time.monotonic())
        if time.monotonic()+wait>=deadline:raise Problem("Website crawl delay exceeds request budget.",429)
        if wait:time.sleep(wait)
        self.last[host]=time.monotonic()

def licensing(link,creator):
    for name in ("CC0","Public domain",*("CC BY "+v for v in ("1.0","2.0","2.5","3.0","4.0"))):
        lic=artwork.open_licence(name,link,creator)
        if lic and link.rstrip("/").replace("http://","https://",1)==lic[1].rstrip("/"):return lic
    return None

class Page(HTMLParser):
    def __init__(self,base):
        super().__init__(convert_charrefs=True)
        self.base=base; self.links=[]; self.assets=[]; self.meta={}; self.title=[];self.in_title=False;self.video=None;self.jsonld=[];self.script=None
    def handle_starttag(self,tag,attrs):
        a=dict(attrs)
        if tag=="title":self.in_title=True
        if tag=="script" and a.get("type")=="application/ld+json":self.script=[]
        if tag=="meta":
            k=a.get("property") or a.get("name")
            if k:self.meta[k]=a.get("content") or ""
        if tag=="a" and a.get("href") and len(self.links)<200:self.links.append(a["href"])
        if tag=="img":
            self.add(a.get("data-src") or a.get("src"),"image",a.get("alt") or a.get("title"),a.get("data-license"),a.get("data-creator"))
        if tag=="video":
            self.video=a
            self.add(a.get("src"),"video",a.get("title") or a.get("aria-label"),a.get("data-license"),a.get("data-creator"),a.get("poster"))
        if tag=="source" and self.video is not None:
            v=self.video
            self.add(a.get("src"),"video",v.get("title") or v.get("aria-label"),v.get("data-license"),v.get("data-creator"),v.get("poster"))
    def handle_endtag(self,tag):
        if tag=="title":self.in_title=False
        if tag=="video":self.video=None
        if tag=="script" and self.script is not None:
            try:self.jsonld.append(json.loads("".join(self.script)))
            except (ValueError,RecursionError):pass
            self.script=None
    def handle_data(self,data):
        if self.in_title:self.title.append(data[:500])
        if self.script is not None:self.script.append(data)
    def add(self,src,kind,title="",license="",creator="",poster=""):
        if not src or len(self.assets)>=200:return
        try:
            src=url(src,self.base)
            poster=url(poster,self.base) if poster else ""
        except Problem:return
        self.assets.append((src,kind,title or "",license or "",creator or "",poster))
    def structured(self,obj,depth=0):
        if depth>12:return
        if isinstance(obj,list):
            for v in obj[:200]:self.structured(v,depth+1)
        if not isinstance(obj,dict):return
        typ=obj.get("@type")
        if typ in ("ImageObject","VideoObject"):
            creator=obj.get("creator") or obj.get("author") or ""
            if isinstance(creator,dict):creator=creator.get("name","")
            if not isinstance(creator,str):creator=""
            fields=[obj.get(k) for k in ("contentUrl","name","description","license","thumbnailUrl")]
            src,name,desc,lic,poster=[x if isinstance(x,str) else "" for x in fields]
            self.add(src,"video" if typ=="VideoObject" else "image",name+" "+desc,lic,creator,poster)
        for v in obj.values():
            if isinstance(v,(dict,list)):self.structured(v,depth+1)
    def candidates(self,confirmed):
        for obj in self.jsonld:self.structured(obj)
        self.add(self.meta.get("og:image"),"image",self.meta.get("og:title"))
        self.add(self.meta.get("og:video:secure_url") or self.meta.get("og:video"),"video",self.meta.get("og:title"),poster=self.meta.get("og:image"))
        found={}
        for src,kind,title,license,creator,poster in self.assets:
            lic=licensing(license,creator)
            if not lic and (not confirmed or license):continue
            if re.search(r"watermark|favicon|sprite|\\blogo\\b",title+" "+src,re.I):continue
            title=artwork.clean(title) or artwork.clean("".join(self.title)) or src.rsplit("/",1)[-1][:100]
            item=dict(title=title,description=artwork.clean(self.meta.get("description") or self.meta.get("og:description")), creator=artwork.clean(creator),
                license=lic[0] if lic else "User-confirmed permission",license_url=lic[1] if lic else "",source=self.base,
                image=src if kind=="image" else poster,download_url=src,record_id=src,repository="Website",transport="website",kind=kind)
            if src not in found or lic:found[src]=item
        return list(found.values())

# Lightweight concept expansion, not an image embedding model.
CONCEPTS=("forest woods woodland tree trees","ocean sea coast beach water waves","city urban street buildings town","car automobile vehicle driving traffic","night dark darkness midnight","rain storm wet rainfall","bear ursine niedźwiedź misio","snow winter ice frost","cave cavern grotto underground","knife blade dagger nóż","computer internet router network wifi","house home apartment room interior","bird avian wing wings flight","flower blossom blooms botanical","mountain hill summit peak")
def score(item,q):
    wanted=artwork.terms(q); meta=artwork.terms(item.get("title","")+" "+item.get("description",""))
    exact=max(artwork.relevance(item,v) for v in [q,*artwork.query_plan(q)])
    related=sum(bool(wanted&g and meta&g and not wanted&meta&g) for g in map(artwork.terms,CONCEPTS))
    return exact*3+related*2

def search(site,q,confirmed=False,kind="all",refresh=False):
    site=url(site);host=urlsplit(site).hostname
    key=(site,confirmed)
    with LOCK:cached=CACHE.get(key)
    if not refresh and cached and cached[0]>time.monotonic():
        items,errors,count=cached[1:]
    else:
        items=[];errors=[];count=0;visited=set();queue=[site];deadline=time.monotonic()+25;rules=Robots()
        while queue and len(visited)<8 and time.monotonic()<deadline:
            target=queue.pop(0)
            if target in visited:continue
            visited.add(target)
            LOGGER.info("Website artwork · %s · page %d/8",host,len(visited))
            try:
                body,_,final=fetch(target,1024**2,{"text/html","application/xhtml+xml"},deadline,rules,host)
                page=Page(final);page.feed(body.decode("utf-8","replace"));count+=1
                items.extend(page.candidates(confirmed))
                for link in page.links:
                    try:link=url(link,final)
                    except Problem:continue
                    if urlsplit(link).hostname==host and link not in visited and link not in queue and len(queue)<40:
                        if not re.search(r"\\.(?:pdf|zip|jpg|png|mp4|webm|svg|css|js)$",urlsplit(link).path,re.I):queue.append(link)
            except (Problem,ValueError,RecursionError) as e:errors.append(str(e))
        # Deduplicate by asset, NOT by landing page.
        items=list({i["download_url"]:i for i in items}.values())[:600]
        with LOCK:
            if len(CACHE)>=12:CACHE.pop(next(iter(CACHE)))
            CACHE[key]=(time.monotonic()+600,items,errors,count)
    ranked=[dict(i,relevance=score(i,q),matched_query=q) for i in items if kind=="all" or i["kind"]==kind]
    ranked.sort(key=lambda i:i["relevance"],reverse=True)
    LOGGER.info("Website artwork · %s · %d indexed pages · %d candidates",host,count,len(ranked))
    return ranked[:60],errors[:8],count

def download(item,path):
    kind=item.get("kind","image")
    with path.open("wb") as f:
        _,_,final=fetch(item["download_url"],MAX_VIDEO if kind=="video" else MAX_IMAGE,VIDEO if kind=="video" else IMAGES,time.monotonic()+90,Robots(),dest=f)
    return {"url":final,"previewFallback":False}

def thumbnail(item):
    if not item.get("image"):raise Problem("Video has no poster. Import to generate a thumbnail.",422)
    content,mime,_=fetch(item["image"],6*1024**2,IMAGES,time.monotonic()+12,Robots())
    valid=(mime=="image/jpeg" and content.startswith(b"\xff\xd8\xff") or mime=="image/png" and content.startswith(b"\x89PNG\r\n\x1a\n") or mime=="image/webp" and content[:4]==b"RIFF" and content[8:12]==b"WEBP")
    if not valid:raise Problem("Invalid website preview image.",422)
    return content,mime
