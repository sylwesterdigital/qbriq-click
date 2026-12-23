import base64
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch, Mock
import openai_images
import storyboard

class OpenAIImagesTests(unittest.TestCase):
    def test_generation(self):
        with tempfile.TemporaryDirectory() as folder, patch('openai_images.requests.post') as post:
            post.return_value = Mock(ok=True)
            post.return_value.json.return_value = {'data':[{'b64_json':base64.b64encode(b'image').decode()}]}
            path=Path(folder)/'image.webp'
            openai_images.Client('secret',openai_images.MODELS[0],'preview','16:9').generate_image('scene','', 'owner',[],path)
            self.assertEqual(path.read_bytes(),b'image')
            self.assertEqual(post.call_args.kwargs['json']['size'],'1536x864')
            self.assertEqual(post.call_args.kwargs['json']['quality'],'low')
            self.assertEqual(post.call_count,1)
    def test_variable_price(self):
        self.assertIsNone(storyboard.batch_price({'model':openai_images.MODELS[0],'quality':'hd'},[{}]))
    def test_error_no_retry(self):
        with patch('openai_images.requests.post',return_value=Mock(ok=False,status_code=429)) as post:
            with self.assertRaisesRegex(ValueError,'HTTP 429'):
                openai_images.Client('secret',openai_images.MODELS[0],'hd','1:1').generate_image('scene','','owner',[],None)
            self.assertEqual(post.call_count,1)
