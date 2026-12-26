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
        self.assertEqual(len(first['frames']),3)
        self.assertTrue(all(base64.b64decode(f).startswith(b'\xff\xd8') for f in first['frames']))
        self.assertNotEqual(first['frames'],second['frames'])
        self.assertNotIn('proceduralTask',state)

    def test_overlay_without_footage_rejected(self):
        with self.assertRaises(model.Problem):
            procedural.preview(model.new_state(),{},Path('.'),procedural.normalize({'mode':'overlay'}),0,1)
