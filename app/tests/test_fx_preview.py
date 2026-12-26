import base64
import shutil
import unittest
from pathlib import Path
from unittest.mock import patch
import model
import procedural

class FXPreviewTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('c++'), 'Render tools unavailable')
    def test_real_preview_changes_with_settings(self):
        state=model.new_state()
        state['ratio']='16:9'
        first=procedural.preview(state,{},Path('.'),procedural.normalize({'shape':'dot'}),0,.125)
        second=procedural.preview(state,{},Path('.'),procedural.normalize({'shape':'square'}),0,.125)
        self.assertEqual(base64.b64decode(first['video'])[4:8],b'ftyp')
        self.assertNotEqual(first['video'],second['video'])
        self.assertNotIn('proceduralTask',state)

    def test_overlay_without_footage_rejected(self):
        with self.assertRaises(model.Problem):
            procedural.preview(model.new_state(),{},Path('.'),procedural.normalize({'mode':'overlay'}),0,1)

    def test_preview_uses_playhead_and_bounded_render(self):
        ui=Path(procedural.__file__).with_name('static').joinpath('procedural.js').read_text()
        self.assertIn('const sample=roundTime(Math.max(0,pos))',ui)
        self.assertIn("frames.hidden=true;frames.replaceChildren()",ui)
        self.assertIn('preview=True',Path(procedural.__file__).read_text())
