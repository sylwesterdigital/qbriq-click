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
            s=procedural.normalize(dict(engine='metal',shader=shader,mode='distort'))
            self.assertFalse(s['captions'])
            with patch('metal_fx.executable',return_value=(None,Path('/renderer'))):
                args=metal_fx.command(s,1280,720,24,Path('/features'))
                self.assertEqual(args[5],metal_fx.SHADERS.index(shader))
                self.assertEqual(args[-1],1)
        for bad in ({'mode':'distort'},{'shader':'unknown'},{'speed':401}):
            with self.assertRaises(model.Problem): procedural.normalize(bad)
