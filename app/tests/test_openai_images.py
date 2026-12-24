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

    def test_explicit_auth_overrides_netrc(self):
        import requests
        token="sk-secret-offline"
        client=openai_images.Client(token,openai_images.MODELS[0],"hd","9:16")
        with patch("requests.sessions.get_netrc_auth",return_value=("local-user","local-password")) as netrc:
            prepared=requests.Session().prepare_request(requests.Request("POST",openai_images.API+"/images/generations",
                        headers=client.headers,auth=client.auth))
            self.assertEqual(prepared.headers["Authorization"],"Bearer "+token)
            netrc.assert_not_called()
        self.assertEqual(client.size,"864x1536")
        self.assertEqual(storyboard.size_for({"model":openai_images.MODELS[0],"quality":"hd"},"9:16"),"864x1536")

    def test_safe_generating_error_and_no_replay(self):
        secret="sk-secret-offline"
        response=Mock(ok=False,status_code=401,headers={"x-request-id":"req_offline_test"})
        response.json.return_value={"error":{"code":"invalid_api_key","message":"Key "+secret+" is invalid"}}
        with patch("openai_images.requests.post",return_value=response) as post:
            with self.assertRaisesRegex(ValueError,"401 \\(invalid_api_key\\)") as fail:
                openai_images.Client(secret,openai_images.MODELS[0],"hd","1:1").generate_image("prompt","","owner",[],None)
            self.assertNotIn(secret,str(fail.exception))
            self.assertIn("req_offline_test",str(fail.exception))
            self.assertFalse(post.call_args.kwargs["allow_redirects"])
            self.assertEqual(post.call_count,1)
        self.assertIn("IP",openai_images.error_detail(401,{"error":{"code":None,"message":"IP not authorized"}}))
        self.assertIn("Rejected field: size",openai_images.error_detail(400,{"error":{"param":"size"}}))

    def test_exact_model_read_only(self):
        import provider_checks as pc
        model=openai_images.MODELS[0]
        with patch("provider_checks.get",return_value=({"ok":True,"http":200,"message":"Response received."},{"id":model},{})) as get:
            self.assertEqual(pc.openai_generation_access("sk-test",model)["state"],"ok")
            get.assert_called_once_with(openai_images.API+"/models/"+model,"sk-test","Selected OpenAI model")
        with patch("provider_checks.get",return_value=({"ok":True,"http":200,"message":"Response received."},{"id":"other"},{})):
            self.assertEqual(pc.openai_generation_access("sk-test",model)["state"],"error")

    def test_ratio_control_is_always_in_preview(self):
        root=Path(__file__).parent.parent
        html=(root/"static/index.html").read_text()
        self.assertEqual(html.count('id="ratio"'),1)
        fragment=html[html.index('<main id="view">'):html.index('<div id="screen">')]
        self.assertIn('aria-label="Project aspect ratio"',fragment)
        self.assertIn('<option>9:16</option>',fragment)
        self.assertIn('id="clipFraming"',fragment)
