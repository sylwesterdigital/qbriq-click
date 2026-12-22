import unittest
from unittest.mock import patch
import artwork

class ArtworkTests(unittest.TestCase):
    def test_hosts(self):
        self.assertTrue(artwork.allowed('https://upload.wikimedia.org/a.jpg'))
        for url in ('http://upload.wikimedia.org/a','https://upload.wikimedia.org.evil.test/a','https://localhost/a','https://www.artic.edu@evil.test/a'):
            self.assertFalse(artwork.allowed(url))
    def test_chicago_rights(self):
        item=dict(id=1,title='Work',image_id='a'*36,is_public_domain=True)
        with patch('artwork.get',return_value={'data':[item,dict(item,is_public_domain=False)]}):
            self.assertEqual(len(list(artwork.chicago('art'))),1)
    def test_commons_rights(self):
        def page(lic):
            return {'title':'File:Art.jpg','imageinfo':[{'mime':'image/jpeg','thumburl':'https://upload.wikimedia.org/a.jpg','descriptionurl':'https://commons.wikimedia.org/wiki/File:Art.jpg','extmetadata':{'LicenseShortName':{'value':lic},'Artist':{'value':'Artist'},'LicenseUrl':{'value':'https://creativecommons.org/licenses/by/4.0/'}}}]}
        with patch('artwork.get',return_value={'query':{'pages':{'1':page('CC BY 4.0'),'2':page('CC BY-NC 4.0')}}}):
            self.assertEqual(len(list(artwork.commons('art'))),1)
