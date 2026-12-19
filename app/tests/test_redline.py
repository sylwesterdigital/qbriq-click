"""Reference REDLINE regression: real temporal pixels, deterministic colour and tears."""
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

import creative
import redline


@unittest.skipUnless(shutil.which("c++") or shutil.which("g++") or shutil.which("clang++"),
                     "REDLINE optional C++17 compiler unavailable")
class RedlineCoreTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.tmp.cleanup)
        cls.root = Path(cls.tmp.name)
        cls.binary = redline.compile_core(cls.root)
        cls.size = (96,64)
        cls.count = 48
        cls.feat = cls.root / "features.txt"
        # Controlled spectrum/accents independent of the input frame colours.
        cls.feat.write_text("".join(
            f"0.6 0.8 0.6 0.5 0.4 {0.9 if t%8==4 else 0.3} 0.6 0.7 0.6 {int(t%8==4)}\n"
            for t in range(cls.count)))
        w,h = cls.size
        cls.reel = b"".join(bytes([20+4*t,10+3*t,5+2*t])*(w*h) for t in range(cls.count))

    def effect(self, reel=None, **settings):
        style = creative.normalize(dict(preset="custom", engine="standard", grade="original",
                                        drift=False, pulse=False, colour=False, glitch=False,
                                        scan="off", transition="none", strength=135, seed=42) | settings)
        raw = self.reel if reel is None else reel
        out = subprocess.run(redline.render_args(self.binary, style, self.size,
                             self.count, 0, 0, self.feat),input=raw,capture_output=True,
                             check=True,timeout=30).stdout
        self.assertEqual(len(out),len(raw))
        return out

    def test_scans_are_fractional_and_spatially_distinct(self):
        w,h = self.size
        # With a uniform colour per time step, spatial variation can only come
        # from true temporal sampling, not zooms or colour effects.
        self.assertEqual(self.effect(),self.reel)
        ref = {}
        n = w*h*3
        t = 19
        for mode in ("rows","columns","wave","radial","fluid"):
            out = self.effect(scan=mode)
            frame = out[t*n:(t+1)*n]
            ref[mode]=frame
            self.assertGreater(len(set(frame[::3])),12,mode)
            self.assertNotEqual(frame,self.reel[t*n:(t+1)*n])
            self.assertEqual(out,self.effect(scan=mode),mode)
        self.assertEqual(len(set(ref.values())),5)
        self.assertEqual(self.effect(scan="fluid",scanRate=0),self.reel)
        pixel=lambda f,x,y:f[(y*w+x)*3]
        self.assertEqual(pixel(ref["rows"],0,15),pixel(ref["rows"],w-1,15))
        self.assertEqual(pixel(ref["columns"],15,0),pixel(ref["columns"],15,h-1))
        self.assertNotEqual(pixel(ref["radial"],w//2,h//2),pixel(ref["radial"],0,0))

    def test_reference_palettes_and_vandalizer_are_not_just_zoom(self):
        w,h = self.size
        still=bytes(v for y in range(h) for x in range(w) for v in ((x*255//(w-1),)*3))
        reel=still*self.count
        options=dict(engine="redline",grade="redline",colour=True)
        clean=self.effect(reel,**options)
        corrupt=self.effect(reel,glitch=True,**options)
        self.assertEqual(corrupt,self.effect(reel,glitch=True,**options))
        self.assertNotEqual(clean,corrupt)
        # Original red/carbon and CRT palettes, on fixture with no camera motion.
        self.assertGreater(sum(r>g+30 and r>b+30 for r,g,b in zip(clean[::3],clean[1::3],clean[2::3])),w*h)
        self.assertGreater(len({clean[i:i+w*h*3] for i in range(0,len(clean),w*h*3)}),2)

    def test_reference_defaults_and_resolution(self):
        style=creative.normalize({"preset":"redline"})
        self.assertEqual(style["engine"],"redline")
        self.assertEqual(style["grade"],"redline")
        self.assertTrue(style["glitch"])
        self.assertFalse(style["pulse"])
        self.assertEqual(style["scan"],"auto")
        self.assertEqual(creative.dimensions(style,"16:9"),(1920,1080))
        self.assertEqual(creative.dimensions(style,"9:16"),(1080,1920))
