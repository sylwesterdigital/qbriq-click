"""Licensed artwork discovery. Only fixed repository hosts may be downloaded."""
import logging
from concurrent.futures import ThreadPoolExecutor
import html
import re
from urllib.parse import urlparse
import requests
from model import Problem

HEADERS={'User-Agent':'qbriq.click/0.2.48 (https://qbriq.click)'}
HOSTS={'upload.wikimedia.org','www.artic.edu','images.metmuseum.org'}

def allowed(url):
    p=urlparse(url)
    return p.scheme=='https' and p.netloc in HOSTS and not p.username

def get(url, params):
    r=requests.get(url,params=params,headers=HEADERS,timeout=(5,15),allow_redirects=False)
    r.raise_for_status()
    return r.json()

def clean(s):
    return html.unescape(re.sub('<[^>]*>','',str(s or '')))[:500]

def commons(q):
    obj=get('https://commons.wikimedia.org/w/api.php',dict(action='query',generator='search',gsrsearch=q+' filetype:bitmap',gsrnamespace=6,gsrlimit=15,prop='imageinfo',iiprop='url|extmetadata|mime',iiurlwidth=1000,format='json'))
    for p in obj.get('query',{}).get('pages',{}).values():
        i=p['imageinfo'][0]; m=i.get('extmetadata',{})
        val=lambda k: m.get(k,{}).get('value','')
        lic=val('LicenseShortName'); link=val('LicenseUrl')
        if not (lic in ('CC0','Public domain') or re.fullmatch(r'CC BY [1-4]\.0',lic)): continue
        if not allowed(i.get('thumburl','')) or i.get('mime') not in ('image/jpeg','image/png','image/webp'): continue
        if 'watermark' in (p['title']+' '+val('ImageDescription')).lower(): continue
        if lic.startswith('CC BY') and (not val('Artist') or not link.startswith('https://creativecommons.org/licenses/by/')): continue
        yield dict(title=clean(p['title'].removeprefix('File:')),creator=clean(val('Artist')),license=lic,license_url=link,source=i['descriptionurl'],image=i['thumburl'],repository='Wikimedia Commons')

def chicago(q):
    obj=get('https://api.artic.edu/api/v1/artworks/search',{'q':q,'fields':'id,title,artist_display,image_id,is_public_domain','limit':12})
    for p in obj.get('data',[]):
        ident=p.get('image_id') or ''
        if p.get('is_public_domain') is not True or not re.fullmatch('[a-f0-9-]{36}',ident): continue
        yield dict(title=clean(p['title']),creator=clean(p.get('artist_display')),license='CC0',license_url='https://creativecommons.org/publicdomain/zero/1.0/',source='https://www.artic.edu/artworks/'+str(int(p['id'])),image=f'https://www.artic.edu/iiif/2/{ident}/full/843,/0/default.jpg',repository='Art Institute of Chicago')

def keywords(q):
    # Conservative offline vocabulary; other languages can use optional Muse Spark.
    words=re.findall(r"[^\W_]+",q.lower())
    translations={'nóż':'knife','noża':'knife','noże':'knives','ostrze':'blade','krew':'blood','miłość':'love','noc':'night','morze':'sea','las':'forest','ogień':'fire','deszcz':'rain','samotność':'solitude','śmierć':'death'}
    translated=[translations[w] for w in words if w in translations]
    return ' '.join(dict.fromkeys(translated)) if translated else q.strip()

def met(q):
    base='https://collectionapi.metmuseum.org/public/collection/v1/'
    obj=get(base+'search',{'q':q,'hasImages':'true','isPublicDomain':'true'})
    for ident in (obj.get('objectIDs') or [])[:4]:
        p=get(base+'objects/'+str(int(ident)),{})
        image=p.get('primaryImageSmall','')
        if p.get('isPublicDomain') is not True or not allowed(image): continue
        yield dict(title=clean(p.get('title')),creator=clean(p.get('artistDisplayName')),license='CC0',license_url='https://creativecommons.org/publicdomain/zero/1.0/',source='https://www.metmuseum.org/art/collection/search/'+str(int(ident)),image=image,repository='Metropolitan Museum of Art')

def search(q):
    results=[]; errors=[]
    q=keywords(q)
    def run(source):
        name,fn=source
        items=[]; error=None
        try:
            for item in fn(q): items.append(item)
        except (requests.RequestException,ValueError,KeyError,TypeError,IndexError,AttributeError) as e:
            status=getattr(getattr(e,'response',None),'status_code',None)
            error=name+': '+(f'HTTP {status}' if status else type(e).__name__)
            logging.getLogger(__name__).warning('Artwork source %s',error)
        return items,error
    with ThreadPoolExecutor(max_workers=3) as pool:
        for items,error in pool.map(run,(('commons',commons),('chicago',chicago),('met',met))):
            results.extend(items)
            if error: errors.append(error)
    terms=set(re.findall(r"[^\W_]+",q.lower()))
    results.sort(key=lambda item: len(terms & set(re.findall(r"[^\W_]+",item.get("title", "").lower()))),reverse=True)
    return results,errors

def download(item,path):
    if not allowed(item['image']): raise Problem('Unapproved artwork host.')
    try:
        with requests.get(item['image'],headers=HEADERS,timeout=(5,20),stream=True,allow_redirects=False) as r:
            if r.status_code!=200 or r.headers.get('Content-Type','').split(';')[0] not in ('image/jpeg','image/png','image/webp'): raise Problem('Repository did not return a supported image.')
            size=0
            with path.open('wb') as f:
                for chunk in r.iter_content(65536):
                    size+=len(chunk)
                    if size>20*1024**2: raise Problem('Artwork exceeds 20 MiB.')
                    f.write(chunk)
    except requests.RequestException as e: raise Problem('Artwork download failed.') from e
