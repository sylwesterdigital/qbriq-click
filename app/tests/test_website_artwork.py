import unittest
from unittest.mock import patch
from pathlib import Path
import tempfile
import shutil
import subprocess
import website_artwork as web
import artwork
import media

PAGE='''<title>Gallery</title><a href="/next">Next</a>
<img src="/forest.jpg" alt="Woodland trees" data-license="https://creativecommons.org/publicdomain/zero/1.0/">
<img src="/unlicensed.jpg" alt="Nature">
<img src="/license-block.jpg" data-license="https://creativecommons.org/licenses/by-nc/4.0/">
<script type="application/ld+json">{"@type":"VideoObject","contentUrl":"/sea.webm","name":"Ocean tide","license":"https://creativecommons.org/licenses/by/4.0/","creator":{"name":"Artist"},"thumbnailUrl":"/sea.jpg"}</script>'''

class WebsiteTests(unittest.TestCase):
    def setUp(self):
        web.CACHE.clear()
    def test_extract_and_match(self):
        page=web.Page("https://example.org/gallery")
        page.feed(PAGE)
        items=page.candidates(False)
        self.assertEqual({i["kind"] for i in items},{"image","video"})
        self.assertEqual(len(items),2)
        self.assertGreater(web.score(items[0],"forest"),0)
        self.assertEqual(web.score(items[0],"car"),0)
        self.assertEqual(len(page.candidates(True)),3)
        self.assertFalse(artwork.same_artwork(*items))
    def test_reuse_index_across_scenes(self):
        def fake(target,*args,**kwargs):
            return (PAGE.encode() if target.endswith("/gallery") else b"<title>Other</title>","text/html",target)
        with patch("website_artwork.fetch",side_effect=fake) as f:
            items,errors,count=web.search("https://example.org/gallery","forest")
            self.assertEqual(count,2)
            self.assertFalse(errors)
            self.assertEqual(items[0]["kind"],"image")
            items,_,_=web.search("https://example.org/gallery","ocean",kind="video")
            self.assertEqual(items[0]["kind"],"video")
            self.assertEqual(f.call_count,2)
    def test_ssrf_and_robots(self):
        for addr in ("127.0.0.1","10.0.0.1","169.254.169.254","192.168.1.1","::1","224.0.0.1"):
            with patch("website_artwork.socket.getaddrinfo",return_value=[(None,None,None,None,(addr,443))]):
                with self.assertRaises(web.Problem):web.addresses("example.org")
        for target in ("http://example.org","https://user@example.org","https://example.org:8443","https://example.org\\@evil.org"):
            with self.assertRaises(web.Problem):web.url(target)
        with patch("website_artwork.fetch",return_value=(b"User-agent: *\nDisallow: /private","text/plain","https://example.org/robots.txt")):
            with self.assertRaises(web.Problem):web.Robots().allow("https://example.org/private",100)
    def test_search_provider_specs_and_video_rights(self):
        self.assertEqual(artwork.request_spec("flickr","tree")[1]["source"],"flickr")
        self.assertIn("filetype:video",artwork.request_spec("commons-video","tree")[1]["gsrsearch"])
        row={"title":"File:Ocean.webm","imageinfo":[{"mime":"video/webm","url":"https://upload.wikimedia.org/a.webm","thumburl":"https://upload.wikimedia.org/a.jpg","extmetadata":{"LicenseShortName":{"value":"CC0"}}}]}
        item=next(artwork.parse_commons({"query":{"pages":[row]}},video=True))
        self.assertEqual(item["kind"],"video")
        self.assertEqual(item["download_url"],row["imageinfo"][0]["url"])
    def test_placement_ui(self):
        if not shutil.which("node"):self.skipTest("Optional Node.js unavailable")
        result=subprocess.run(["node",str(Path(__file__).with_name("test_website_placement_ui.js"))],capture_output=True,text=True,timeout=15)
        self.assertEqual(result.returncode,0,result.stdout+result.stderr)
    def test_silent_video_ingest(self):
        with tempfile.TemporaryDirectory() as tmp:
            d=Path(tmp)
            src=d/"test.mp4"
            media.ff("-f","lavfi","-i","color=c=blue:s=64x64:r=24","-f","lavfi","-i","anullsrc=r=48000","-t","0.5","-c:v","libx264","-c:a","aac",src)
            info=media.ingest(src,"video",d,"out","1:1",silent=True)
            self.assertEqual(info["kind"],"video")
            self.assertFalse(info["sound"])
