"""Caption appearance validation, saved job snapshots and real subtitle rendering."""
import tempfile
import unittest
from pathlib import Path

import caption_overlay as cc
import media
import model
import worker


class CaptionOverlayTests(unittest.TestCase):
    def test_style_validation_and_safe_ass(self):
        self.assertEqual(cc.normalize_style({}), cc.DEFAULTS)
        for bad in ({"color": "red;foo"}, {"family": "file=/etc/passwd"}, {"size": 90},
                    {"visible": "false"}, {"outline": -1}, {"backgroundOpacity": float("nan")}):
            with self.assertRaises(model.Problem):
                cc.normalize_style(bad)
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "captions.ass"
            rows = [{"start": .5, "end": 2.5, "text": r"{\pos(1,1)} Hello\N" + "\nAgain"}]
            self.assertTrue(cc.write_ass(p, rows, cc.DEFAULTS, 1280, 720, 24, 48))
            data = p.read_text()
            self.assertNotIn(r"{\pos", data)
            self.assertIn("Dialogue: 1,0:00:00.00,0:00:01.00", data)
            self.assertIn(r"\NAgain", data)
            self.assertFalse(cc.write_ass(p, rows, cc.DEFAULTS, 1280, 720, 72, 96))

    def test_export_snapshot_and_stale_caption_guard(self):
        import studio
        with tempfile.TemporaryDirectory() as tmp:
            app = studio.create_app(tmp, False)
            c = app.test_client()
            c.environ_base["HTTP_X_QBRIQ"] = "studio"
            pid = c.get("/api/projects").json["items"][0]["id"]
            url = "/api/projects/" + pid
            p = c.get(url).json
            state = p["state"]
            assets = {a["id"]:a for a in p["assets"]}
            source = media.soundtrack(state, assets)
            state["storyboard"] = dict(source=source, captions=[dict(start=1,end=3,text="Lyric")])
            state["captionStyle"] = dict(cc.DEFAULTS, visible=False, burnIn=True, size=6, color="#00ff00")
            self.assertEqual(c.put(url,json=dict(state=state,revision=0)).status_code,200)
            new = c.get(url).json
            self.assertEqual(new["state"]["captionStyle"],state["captionStyle"])
            ident=model.uid()
            r=c.post(url+"/jobs",json=dict(kind="export",id=ident,revision=new["revision"],burnCaptions=False))
            self.assertEqual(r.status_code,202,r.json)
            import json
            with app.store.db(True) as db:
                job=db.execute("SELECT state FROM jobs WHERE id=?",(ident,)).fetchone()
                self.assertFalse(json.loads(job["state"])["captionStyle"]["burnIn"])
                db.execute("UPDATE jobs SET status='failed' WHERE id=?",(ident,))
            # A one-off clean export doesn't alter project defaults.
            self.assertTrue(c.get(url).json["state"]["captionStyle"]["burnIn"])
            state["music"]=[dict(source[0],duration=10)]
            self.assertEqual(c.put(url,json=dict(state=state,revision=new["revision"])).status_code,200)
            p=c.get(url).json
            r=c.post(url+"/jobs",json=dict(kind="export",id=model.uid(),revision=p["revision"],burnCaptions=True))
            self.assertEqual(r.status_code,400,r.json)

    def test_real_burn_in_across_cut(self):
        if b" ass " not in media.run(["ffmpeg","-hide_banner","-filters"],20):
            self.skipTest("FFmpeg has no libass filter")
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            media.ff("-f","lavfi","-i","color=c=black:s=128x128","-frames:v",1,root/"black.jpg")
            media.ff("-f","lavfi","-i","sine=frequency=440:duration=3","-c:a","pcm_s16le",root/"song.wav")
            assets={"black":dict(kind="image",file="black.jpg",sound=False),
                    "song":dict(kind="audio",file="song.wav",sound=True,duration=3)}
            source=[dict(id="song",start=0,duration=3)]
            rows=[dict(start=.5,end=2.5,text="Golden night")]
            state=dict(music=source,shots=[dict(id="black",start=0,duration=1.5)]*2,ratio="1:1",
                       storyboard=dict(source=source,captions=rows),
                       captionStyle=dict(cc.DEFAULTS,size=7,color="#00ff00",outlineColor="#0000ff",
                                         outline=3,backgroundColor="#ff0000",backgroundOpacity=100))
            burn=root/"burn.mp4"
            clean=root/"clean.mp4"
            media.render(state,assets,root,burn,lambda *_:None,burn_captions=True)
            media.render(state,assets,root,clean,lambda *_:None)
            def counts(file,t):
                raw=media.ff("-ss",t,"-i",file,"-frames:v",1,"-an","-f","rawvideo","-pix_fmt","rgb24","-")
                red=green=blue=0
                for r,g,b in zip(raw[::3],raw[1::3],raw[2::3]):
                    red+=r>140 and g<90 and b<90
                    green+=g>140 and r<90 and b<90
                    blue+=b>140 and r<90 and g<90
                return red,green,blue
            for t in (.25,2.75):
                self.assertEqual(counts(burn,t),(0,0,0))
            for t in (1,2):
                r,g,b=counts(burn,t)
                self.assertGreater(r,50,"background visible")
                self.assertGreater(g,50,"text visible")
                self.assertGreater(b,50,"outline visible")
            self.assertEqual(counts(clean,1),(0,0,0))
            v,a,d=media.probe(burn)
            self.assertTrue(a)
            self.assertAlmostEqual(d,3,places=2)
