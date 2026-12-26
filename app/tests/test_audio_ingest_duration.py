import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import media

class AudioDurationTests(unittest.TestCase):
    def test_aac_estimate_does_not_reject_valid_audio(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder=Path(tmp)
            with patch.object(media,'probe',side_effect=[({},True,1250),({},True,1190)]), patch.object(media,'ff',side_effect=lambda *args,**kw: Path(args[-1]).touch()) as convert, patch.object(media,'waveform',return_value=[]):
                result=media.ingest(folder/'source.aac','audio',folder,'valid','16:9')
                self.assertEqual(result['duration'],1190)
                self.assertIn('asetpts=N/SR/TB',convert.call_args.args)
                self.assertEqual(convert.call_args.args[convert.call_args.args.index('-t')+1],'1201')
    def test_over_limit_rejected_and_cleaned(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder=Path(tmp)
            with patch.object(media,'probe',side_effect=[({},True,1190),({},True,1201)]), patch.object(media,'ff',side_effect=lambda *args,**kw: Path(args[-1]).touch()):
                with self.assertRaisesRegex(media.MediaError,'20 minutes'):
                    media.ingest(folder/'source.aac','audio',folder,'invalid','16:9')
                self.assertFalse((folder/'invalid.mp3').exists())
