import unittest
from unittest.mock import patch
import artwork

class OfflineRepos(unittest.TestCase):
    def setUp(self):
        # Every global search test isolates all external sources, including newly added adapters.
        for name in ("cleveland","wellcome"):
            m=patch("artwork."+name,return_value=[])
            m.start();self.addCleanup(m.stop)
        cp=patch.dict(artwork._cooldown,{},clear=True)
        cp.start();self.addCleanup(cp.stop)

class ArtworkTests(OfflineRepos):
    def test_artwork_identity(self):
        a={'image':'a','source':'record','repository':'commons','title':'same'}
        self.assertTrue(artwork.same_artwork(a,dict(a,image='b')))
        self.assertTrue(artwork.same_artwork(a,{'image':'a'}))
        self.assertFalse(artwork.same_artwork(a,{'title':'same'}))
        self.assertFalse(artwork.same_artwork({},{}))
    def test_hosts(self):
        self.assertTrue(artwork.allowed('https://upload.wikimedia.org/a.jpg'))
        for url in ('http://upload.wikimedia.org/a','https://upload.wikimedia.org.evil.test/a','https://localhost/a','https://www.artic.edu@evil.test/a'):
            self.assertFalse(artwork.allowed(url))
    def test_chicago_rights(self):
        item=dict(id=1,title='Work',image_id='a'*36,is_public_domain=True)
        with patch('artwork.get',return_value={'data':[item,dict(item,is_public_domain=False)]}):
            self.assertEqual(len(list(artwork.chicago('art'))),1)
    def test_commons_rights(self):
        def page(lic):
            return {'title':'File:Art.jpg','imageinfo':[{'mime':'image/jpeg','thumburl':'https://upload.wikimedia.org/a.jpg','descriptionurl':'https://commons.wikimedia.org/wiki/File:Art.jpg','extmetadata':{'LicenseShortName':{'value':lic},'Artist':{'value':'Artist'},'LicenseUrl':{'value':'https://creativecommons.org/licenses/by/4.0/'}}}]}
        with patch('artwork.get',return_value={'query':{'pages':{'1':page('CC BY 4.0'),'2':page('CC BY-NC 4.0')}}}):
            self.assertEqual(len(list(artwork.commons('art'))),1)

    def test_polish_keywords(self):
        self.assertEqual(artwork.keywords('Gdzie jest nóż?'),'knife')
        self.assertEqual(artwork.keywords('still life'),'still life')
    def test_repository_failure_isolated(self):
        import requests
        with patch('artwork.openverse',return_value=[]), patch('artwork.commons',return_value=[{'title':'Work'}]), patch('artwork.chicago',side_effect=requests.HTTPError('blocked')), patch('artwork.met',return_value=[]), patch('artwork.loc',return_value=[]):
            items,errors=artwork.search('knife')
            self.assertEqual(len(items),1)
            self.assertEqual(len(errors),1)
    def test_met_rights(self):
        item=dict(title='Work',primaryImageSmall='https://images.metmuseum.org/a.jpg',isPublicDomain=True)
        with patch('artwork.get',side_effect=[{'objectIDs':[1,2]},item,dict(item,isPublicDomain=False)]):
            self.assertEqual(len(list(artwork.met('knife'))),1)

    def test_relevance(self):
        self.assertEqual(artwork.relevance({'title':'Random initial P.png'},'knife'),0)
        self.assertGreater(artwork.relevance({'title':'Still life with knife'},'knife'),0)
    def test_cooldown(self):
        import requests
        response=requests.Response();response.status_code=410
        with patch.dict(artwork._cooldown,{},clear=True), patch('artwork.openverse',return_value=[]), patch('artwork.commons',return_value=[]), patch('artwork.chicago',return_value=[]), patch('artwork.loc',return_value=[]), patch('artwork.met',side_effect=requests.HTTPError(response=response)) as met:
            artwork.search('knife');artwork.search('forest')
            self.assertEqual(met.call_count,1)


class OpenverseArtworkTests(OfflineRepos):

    @staticmethod
    def record(**updates):
        item=dict(id="12345678-1234-1234-1234-123456789abc",title="Wi-Fi router",
                  creator="Photographer",license="by",license_version="4.0",
                  license_url="https://creativecommons.org/licenses/by/4.0/",
                  foreign_landing_url="https://example.org/photo/1",url="https://example.org/a.jpg",
                  provider="flickr",source="flickr",mature=False,filetype="jpg",
                  tags=[dict(name="wireless router"),dict(name="network")])
        item.update(updates)
        return item

    def test_openverse_anonymous_and_safe_original_proxy(self):
        good=self.record()
        flickr=self.record(id="12345678-1234-1234-1234-123456789abd",url="https://live.staticflickr.com/a.jpg")
        with patch("artwork.get",return_value={"results":[good,flickr,self.record(license="by-nc"),
             self.record(license="by-sa"),self.record(creator=""),
             self.record(mature=True),self.record(title="watermarked watermark"),self.record(id="../../internal")]}) as fetch:
            items=list(artwork.openverse("wifi router"))
        self.assertEqual(len(items),2)
        self.assertIn("api.openverse.org/v1/images/",items[0]["image"])
        self.assertIn("full_size=true",items[0]["download_url"])
        self.assertTrue(artwork.allowed(items[0]["download_url"]))
        self.assertFalse(artwork.allowed(good["url"]))
        self.assertEqual(items[1]["download_url"],flickr["url"])
        self.assertEqual(items[0]["license"],"CC BY 4.0")
        self.assertEqual(items[0]["collection"],"flickr")
        self.assertGreater(artwork.relevance(items[0],"wireless router"),0)
        url,params=fetch.call_args.args
        self.assertEqual(url,"https://api.openverse.org/v1/images/")
        self.assertEqual(params["license"],"by,cc0,pdm")

    def test_polish_network_and_broadening(self):
        self.assertEqual(artwork.keywords("Połączono brak dostępu do internetu."),"wifi router")
        plan=artwork.query_plan("Nóż schowany w kurzu za routerem Wi-Fi")
        self.assertIn("knife",plan[0]);self.assertIn("dust",plan[0])
        self.assertIn("wireless router",plan)
        self.assertIn("bears",artwork.keywords("Chórek małych białych niedźwiadków w IKEA"))
        self.assertEqual(artwork.keywords("still life"),"still life")

    def test_search_source_fallback_and_429_diagnostics(self):
        import requests
        reply=requests.Response();reply.status_code=429;reply.headers["Retry-After"]="87"
        item=dict(title="Wireless router",source="https://example.org/photo",image="https://upload.wikimedia.org/photo.jpg")
        def commons(q):
            return [item.copy()] if q=="wireless router" else []
        with patch("artwork.openverse",side_effect=requests.HTTPError(response=reply)) as ov, \
             patch("artwork.commons",side_effect=commons) as wm, \
             patch("artwork.chicago",return_value=[]),patch("artwork.met",return_value=[]),patch("artwork.loc",return_value=[]):
            # For an English query, the second visual variant can be tried when Commons has no match.
            with patch("artwork.query_plan",return_value=["wifi router","wireless router"]):
                items,errors=artwork.search("network")
                self.assertEqual(len(items),1)
                self.assertGreater(items[0]["relevance"],0)
                self.assertEqual(wm.call_count,2)
                self.assertIn("HTTP 429",errors[0]);self.assertIn("retry in",errors[0])
                _,cool=artwork.search("network","openverse")
                self.assertEqual(ov.call_count,1)
                self.assertIn("HTTP 429",cool[0])

    def test_openverse_empty_result_broadens(self):
        item=dict(title="Wireless router",source="https://example.org/photo",image="https://upload.wikimedia.org/photo.jpg")
        with patch("artwork.openverse",side_effect=[[],[item]]) as ov:
            items,errors=artwork.search("Połączono brak dostępu do internetu.","openverse")
        self.assertEqual([c.args[0] for c in ov.call_args_list],["wifi router","wireless router"])
        self.assertEqual(len(items),1);self.assertEqual(errors,[])

    def test_cross_source_duplicate_and_invalid_redirect(self):
        import requests
        a=dict(image="https://api.openverse.org/v1/images/12345678-1234-1234-1234-123456789abc/thumb/",
               original_url="https://upload.wikimedia.org/a.jpg",source="https://example.org/photo")
        b=dict(image="https://upload.wikimedia.org/thumb.jpg",download_url=a["original_url"],source="https://commons.wikimedia.org/wiki/File:A.jpg")
        self.assertTrue(artwork.same_artwork(a,b))
        response=requests.Response();response.status_code=302;response.headers["Location"]="http://127.0.0.1/private"
        response._content=b"";response._content_consumed=True
        with patch("requests.get",return_value=response) as fetch:
            with self.assertRaises(ValueError):
                artwork.request(a["image"],image=True)
            self.assertEqual(fetch.call_count,1)

    def test_download_full_quality_then_labelled_preview(self):
        import tempfile
        from pathlib import Path
        from unittest.mock import MagicMock
        ident=self.record()["id"]
        proxy="https://api.openverse.org/v1/images/"+ident+"/thumb/"
        item=dict(image=proxy,download_url=proxy+"?full_size=true&compressed=false",repository="Openverse")
        bad=MagicMock();bad.__enter__.return_value=bad;bad.status_code=404
        ok=MagicMock();ok.__enter__.return_value=ok;ok.status_code=200
        ok.headers={"Content-Type":"image/jpeg"};ok.iter_content.return_value=[b"jpeg bytes"]
        with tempfile.TemporaryDirectory() as tmp,patch("artwork.request",side_effect=[bad,ok]) as fetch:
            path=Path(tmp)/"result.jpg"
            result=artwork.download(item,path)
            self.assertEqual(path.read_bytes(),b"jpeg bytes")
            self.assertTrue(result["previewFallback"])
            self.assertEqual(fetch.call_args_list[0].args[0],item["download_url"])

class ArtworkUITests(unittest.TestCase):
    def test_browser_controls_and_service_errors(self):
        import shutil,subprocess
        from pathlib import Path
        if not shutil.which("node"):self.skipTest("Optional Node.js unavailable")
        proc=subprocess.run(["node",str(Path(__file__).with_name("test_artwork_ui.js"))],capture_output=True,text=True,timeout=15)
        self.assertEqual(proc.returncode,0,proc.stdout+proc.stderr)

class AdditionalSourcesTests(unittest.TestCase):
    def test_cleveland_strict_rights_and_larger_image(self):
        item=dict(share_license_status="CC0", title="Landscape with forest",
                  url="https://www.clevelandart.org/art/123",creators=[{"description":"Artist"}],
                  images={"web":{"url":"https://openaccess-cdn.clevelandart.org/art_web.jpg"},
                          "print":{"url":"https://openaccess-cdn.clevelandart.org/art_print.jpg"}})
        with patch("artwork.get",return_value={"data":[item,dict(item,share_license_status="Copyrighted")]}) as fetch:
            found=list(artwork.cleveland("forest"))
        self.assertEqual(len(found),1)
        self.assertEqual(found[0]["license"],"CC0")
        self.assertTrue(found[0]["download_url"].endswith("print.jpg"))
        self.assertEqual(fetch.call_args.args[1]["cc0"],1)

    def test_wellcome_uses_image_location_rights(self):
        loc=dict(locationType={"id":"iiif-image"},url="https://iiif.wellcomecollection.org/image/L123/info.json",
                 license={"id":"cc-by","url":"https://creativecommons.org/licenses/by/4.0/"},credit="Wellcome Collection")
        item=dict(id="abcd1234",source={"id":"efgh1234","title":"Forest scenery","contributors":[{"agent":{"label":"Artist"}}]},locations=[loc])
        blocked=dict(loc,accessConditions=[{"status":{"id":"restricted"}}])
        unknown=dict(loc,license={"id":"cc-by-nc"})
        with patch("artwork.get",return_value={"results":[item,dict(item,locations=[blocked]),dict(item,locations=[unknown]),dict(item,locations=[])]}) as fetch:
            found=list(artwork.wellcome("forest"))
        self.assertEqual(len(found),1)
        self.assertEqual(found[0]["license"],"CC BY 4.0")
        self.assertEqual(found[0]["creator"],"Artist")
        self.assertTrue(found[0]["image"].endswith("full/800,/0/default.jpg"))
        self.assertIn("locations.license",fetch.call_args.args[1])

    def test_vocalisation_context_not_searching_syllables(self):
        lyric="Marrriiiiiinnnnnnaaaaaaaa nananananaaaaa"
        self.assertTrue(artwork.vocal_only(lyric))
        self.assertTrue(artwork.vocal_only("La la la, ooh ooh"))
        self.assertFalse(artwork.vocal_only("Gdzie jest nóż?"))
        self.assertFalse(artwork.vocal_only("night train"))
        self.assertEqual(artwork.resolve_query(lyric,["Dlaczego?","Gdzie jest nóż?"])[0],"Gdzie jest nóż?")
        self.assertEqual(artwork.resolve_query(lyric,["la la la"])[0],"")
        self.assertEqual(artwork.resolve_query("mountain",["forest"])[0],"mountain")

    def test_diagnostics_distinguish_proxy_and_non_json(self):
        import requests
        reply=requests.Response()
        reply.status_code=403;reply.headers.update({"Content-Type":"text/html; charset=utf-8","Via":"private gateway"})
        reason=artwork.reason(requests.HTTPError(response=reply))
        self.assertIn("HTTP 403",reason)
        self.assertIn("text/html",reason)
        self.assertIn("proxy/CDN indicated",reason)
        self.assertNotIn("private gateway",reason)
        reply.status_code=200;reply._content=b"<html>verification</html>";reply._content_consumed=True
        with patch("artwork.request",return_value=reply):
            with self.assertRaisesRegex(artwork.RepositoryResponseError,"HTTP 200 returned text/html"):
                artwork.get("https://commons.wikimedia.org/w/api.php",{})
        self.assertGreater(artwork.cooldown_duration(artwork.RepositoryResponseError("invalid JSON")),0)

    def test_commons_accepts_formatversion_two_and_identifies_client(self):
        record={"title":"File:Forest.jpg","imageinfo":[{"mime":"image/jpeg","url":"https://upload.wikimedia.org/forest.jpg",
          "extmetadata":{"LicenseShortName":{"value":"CC0"}}}]}
        with patch("artwork.get",return_value={"query":{"pages":[record]}}) as fetch:
            self.assertEqual(len(list(artwork.commons("forest"))),1)
        self.assertEqual(fetch.call_args.args[1]["formatversion"],2)
        import requests
        response=requests.Response();response.status_code=200
        with patch("requests.get",return_value=response) as fetch:
            artwork.request("https://commons.wikimedia.org/w/api.php")
        headers=fetch.call_args.kwargs["headers"]
        self.assertEqual(headers["Accept"],"application/json")
        self.assertIn("qbriq.click",headers["Api-User-Agent"])

class BrowserArtworkTests(unittest.TestCase):
    def test_browser_plan_is_keyless_and_fixed_origin(self):
        from urllib.parse import urlparse,parse_qs
        plan=["wifi router","wireless router"]
        specs=artwork.browser_requests(plan,artwork.BROWSER_SOURCES)
        self.assertEqual(len(specs),5)
        for spec in specs:
            self.assertEqual([v["query"] for v in spec["variants"]],plan)
            for v in spec["variants"]:
                self.assertTrue(artwork.https_host(v["url"],artwork.API_HOSTS))
                self.assertNotIn("api_key",v["url"])
        commons=next(s for s in specs if s["id"]=="commons")
        self.assertEqual(parse_qs(urlparse(commons["variants"][0]["url"]).query)["origin"],["*"])
        with self.assertRaises(ValueError):
            artwork.browser_requests(plan,["https://private.example"])

    def test_browser_normalization_never_fetches_and_filters_licenses(self):
        valid=dict(id="12345678-1234-1234-1234-123456789abc",title="Forest",creator="Artist",license="by",
                   license_version="4.0",license_url="https://creativecommons.org/licenses/by/4.0/",
                   url="https://upload.wikimedia.org/a.jpg",foreign_landing_url="https://commons.wikimedia.org/wiki/File:A.jpg",
                   mature=False,filetype="jpg")
        with patch("artwork.get",side_effect=AssertionError("network request in browser normalization")):
            result=artwork.browser_results("openverse",{"results":[valid,dict(valid,license="by-nc"),dict(valid,mature=True),valid]},
                                           "forest",["forest"])
        self.assertEqual(len(result),1)
        self.assertEqual(result[0]["metadataVerification"],"browser-provided")
        self.assertEqual(result[0]["transport"],"browser")
        self.assertGreater(result[0]["relevance"],0)
        self.assertTrue(artwork.allowed(result[0]["download_url"]))
        with self.assertRaises(artwork.RepositoryResponseError):artwork.browser_results("commons",{"error":{"code":"maxlag"}},"forest",["forest"])
        with self.assertRaises(artwork.RepositoryResponseError):artwork.browser_results("met",{},"forest",["forest"])

    def test_browser_parser_refuses_unapproved_image_hosts(self):
        raw={"query":{"pages":[{"title":"File:Forest.jpg","imageinfo":[{"mime":"image/jpeg","url":"https://private.example/a.jpg",
            "extmetadata":{"LicenseShortName":{"value":"CC0"}}}]}]}}
        self.assertEqual(artwork.browser_results("commons",raw,"forest",["forest"]),[])

class ArtworkPreviewTests(unittest.TestCase):
    def setUp(self):
        for cache in ("_preview_cooldown","_cooldown"):
            p=patch.dict(getattr(artwork,cache),{},clear=True);p.start();self.addCleanup(p.stop)

    @staticmethod
    def reply(status,content=b"",mime="image/jpeg",headers=None):
        import requests
        r=requests.Response();r.status_code=status;r._content=content;r._content_consumed=True
        r.headers.update({"Content-Type":mime,**(headers or {})})
        return r

    def test_signed_candidate_preview_original_preference(self):
        item=OpenverseArtworkTests.record(url="https://live.staticflickr.com/forest.jpg")
        parsed=next(artwork.parse_openverse({"results":[item]}))
        self.assertEqual(parsed["preview_url"],item["url"])
        jpeg=b"\xff\xd8\xff"+"image".encode()
        with patch("artwork.request",return_value=self.reply(200,jpeg)) as fetch:
            self.assertEqual(artwork.thumbnail(parsed),(jpeg,"image/jpeg"))
            fetch.assert_called_once_with(item["url"],stream=True,image=True)

    def test_preview_refusal_and_invalid_content(self):
        url="https://api.openverse.org/v1/images/12345678-1234-1234-1234-123456789abc/thumb/"
        item={"image":url}
        with patch("artwork.request",return_value=self.reply(429,headers={"Retry-After":"60"})) as fetch:
            for _ in range(2):
                with self.assertRaisesRegex(artwork.Problem,"HTTP 429"):artwork.thumbnail(item)
            fetch.assert_called_once()
        with patch("artwork.request",return_value=self.reply(200,b"<html>")):
            with self.assertRaisesRegex(artwork.Problem,"invalid preview image"):
                artwork.thumbnail({"image":"https://www.artic.edu/a.jpg"})
        with patch("artwork.request",side_effect=AssertionError("unapproved URL")):
            with self.assertRaises(artwork.Problem):artwork.thumbnail({"image":"https://evil.invalid/preview.jpg"})

    def test_preview_browser_ui(self):
        import shutil,subprocess
        from pathlib import Path
        if not shutil.which("node"):self.skipTest("Optional Node.js unavailable")
        proc=subprocess.run(["node",str(Path(__file__).with_name("test_artwork_preview_ui.js"))],capture_output=True,text=True,timeout=15)
        self.assertEqual(proc.returncode,0,proc.stdout+proc.stderr)
