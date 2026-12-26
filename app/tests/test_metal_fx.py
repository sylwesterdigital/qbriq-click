import unittest
from unittest.mock import patch
from pathlib import Path
import metal_fx
import procedural
import model

class MetalTests(unittest.TestCase):
    def test_linux_gate(self):
        metal_fx.executable.cache_clear()
        try:
            with patch('metal_fx.platform.system',return_value='Linux'), patch('metal_fx.subprocess.run') as run:
                self.assertFalse(metal_fx.available())
                run.assert_not_called()
        finally:
            metal_fx.executable.cache_clear()
    def test_settings(self):
        self.assertEqual(procedural.normalize({})['engine'],'graphics')
        for shader in metal_fx.SHADERS:
            s=procedural.normalize(dict(engine='metal',shader=shader,mode='distort',halftone='dot'))
            self.assertFalse(s['captions'])
            with patch('metal_fx.executable',return_value=(None,Path('/renderer'))):
                args=metal_fx.command(s,1280,720,24,Path('/features'))
                self.assertEqual(args[5],str(metal_fx.SHADERS.index(shader)))
                self.assertEqual(args[13],"1")
        for shape in metal_fx.HALFTONES:
            s=procedural.normalize(dict(engine='metal',halftone=shape,halftonePitch=20,halftoneGrid='offset'))
            with patch('metal_fx.executable',return_value=(None,Path('/renderer'))):
                self.assertEqual(metal_fx.command(s,1280,720,24,Path('/features'))[14:17],[str(metal_fx.HALFTONES.index(shape)),"20","1"])
        for bad in ({'mode':'distort'},{'shader':'unknown'},{'speed':401},{'halftone':'bad'},{'halftonePitch':1},{'halftoneGrid':'bad'}):
            with self.assertRaises(model.Problem): procedural.normalize(bad)
    def test_distortion_strength_and_full_composite(self):
        for strength in (0,100,300):
            s=procedural.normalize(dict(engine='metal',shader='swirl',mode='distort',distortionStrength=strength,opacity=10))
            with patch('metal_fx.executable',return_value=(None,Path('/renderer'))):
                args=metal_fx.command(s,720,720,24,Path('/features'))
                self.assertEqual(len(args),75)
                self.assertTrue(all(isinstance(arg,str) for arg in args))
                self.assertEqual(args[42],str(strength))
                self.assertEqual(args[9],"1")
        with self.assertRaises(model.Problem): procedural.normalize({'distortionStrength':301})

    def test_geometry_settings_and_argument_layout(self):
        for shape in metal_fx.GEOMETRIES[1:]:
            s=procedural.normalize(dict(engine='metal',mode='distort',shader='source',geometry=shape,geoDepthSource='blue',geoGrid=96,geoInvert='yes'))
            with patch('metal_fx.executable',return_value=(None,Path('/renderer'))):
                args=metal_fx.command(s,720,720,24,Path('/features'))
                self.assertEqual(args[43:46],[str(metal_fx.GEOMETRIES.index(shape)),"3","96"])
                self.assertEqual(args[54],"1")
        for raw in (dict(geometry='points'),dict(engine='metal',geometry='points'),dict(geoGrid=129),dict(geoDepthSource='midas')):
            with self.assertRaises(model.Problem): procedural.normalize(raw)

    def test_native_geometry_pixels(self):
        if not metal_fx.available(): self.skipTest('Native Metal unavailable')
        import tempfile, subprocess
        with tempfile.TemporaryDirectory() as tmp:
            features=Path(tmp)/'features'; features.write_text('0 0 0 0 0\n')
            source=bytes(v for y in range(64) for x in range(64) for v in (x*4,y*4,128))
            for shape in metal_fx.GEOMETRIES[1:]:
                s=procedural.normalize(dict(engine='metal',mode='distort',geometry=shape,geoGrid=16))
                result=subprocess.run(metal_fx.command(s,64,64,1,features),input=source,capture_output=True,check=True,timeout=30)
                self.assertEqual(len(result.stdout),len(source))
                self.assertNotEqual(result.stdout,source)
                self.assertGreater(len(set(result.stdout)),10)

    def test_post_argument_layout(self):
        s=procedural.normalize(dict(engine='metal',mode='distort',shader='source',post0=75,post13=40))
        with patch('metal_fx.executable',return_value=(None,Path('/renderer'))):
            args=metal_fx.command(s,64,64,2,Path('/features'))
            self.assertEqual(args[58:72],['75']+['0']*12+['40'])
        with self.assertRaises(model.Problem): procedural.normalize({'post0':101})

    def test_geometry_halftone_stack(self):
        ui=(metal_fx.ROOT/'static/procedural.js').read_text()
        self.assertIn("$('#fxHalftoneControls').hidden=!isMetal;",ui)
        runner=(metal_fx.ROOT/'metal_runner.txt').read_text()
        self.assertIn('if(geometry && a[10]>0)',runner)
        self.assertLess(runner.index('if(geometry && a[10]>0)'),runner.index('for(int effect=0;'))
        if not metal_fx.available(): return
        import tempfile, subprocess
        with tempfile.TemporaryDirectory() as tmp:
            features=Path(tmp)/'features'; features.write_text('0 0 0 0 0\n')
            source=bytes(v for y in range(128) for x in range(128) for v in (x*2,y*2,128))
            settings=dict(engine='metal',mode='distort',shader='source',geometry='points',geoGrid=16,halftonePitch=64)
            def render(shape):
                s=procedural.normalize(dict(settings,halftone=shape))
                return subprocess.run(metal_fx.command(s,128,128,1,features),input=source,capture_output=True,check=True,timeout=30).stdout
            plain=render('off')
            for shape in metal_fx.HALFTONES[1:]:
                result=render(shape)
                self.assertEqual(len(result),len(source))
                self.assertNotEqual(result,plain)

    def test_source_palette_arguments(self):
        for mode in metal_fx.PALETTES:
            s=procedural.normalize(dict(engine='metal',mode='distort',paletteMode=mode,paletteSize=16,paletteLock='no'))
            with patch('metal_fx.executable',return_value=(None,Path('/renderer'))):
                self.assertEqual(metal_fx.command(s,64,64,1,Path('/features'))[72:], [str(metal_fx.PALETTES.index(mode)), '16', '0'])
        with self.assertRaises(model.Problem): procedural.normalize({'paletteSize':33})
