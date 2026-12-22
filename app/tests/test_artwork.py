import unittest
from unittest.mock import patch
import artwork

class ArtworkTests(unittest.TestCase):
    def test_artwork_identity(self):
        a={'image':'a','source':'record','repository':'commons','title':'same'}
        self.assertTrue(artwork.same_artwork(a,dict(a,image='b')))
        self.assertTrue(artwork.same_artwork(a,{'image':'a'}))
        self.assertFalse(artwork.same_artwork(a,{'title':'same'}))
        self.assertFalse(artwork.same_artwork({},{}))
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

    def test_polish_keywords(self):
        self.assertEqual(artwork.keywords('Gdzie jest nóż?'),'knife')
        self.assertEqual(artwork.keywords('still life'),'still life')
    def test_repository_failure_isolated(self):
        import requests
        with patch('artwork.commons',return_value=[{'title':'Work'}]), patch('artwork.chicago',side_effect=requests.HTTPError('blocked')), patch('artwork.met',return_value=[]), patch('artwork.loc',return_value=[]):
            items,errors=artwork.search('knife')
            self.assertEqual(len(items),1)
            self.assertEqual(len(errors),1)
    def test_met_rights(self):
        item=dict(title='Work',primaryImageSmall='https://images.metmuseum.org/a.jpg',isPublicDomain=True)
        with patch('artwork.get',side_effect=[{'objectIDs':[1,2]},item,dict(item,isPublicDomain=False)]):
            self.assertEqual(len(list(artwork.met('knife'))),1)

    def test_relevance(self):
        self.assertEqual(artwork.relevance({'title':'Random initial P.png'},'knife'),0)
        self.assertGreater(artwork.relevance({'title':'Still life with knife'},'knife'),0)
    def test_cooldown(self):
        import requests
        response=requests.Response();response.status_code=410
        with patch.dict(artwork._cooldown,{},clear=True), patch('artwork.commons',return_value=[]), patch('artwork.chicago',return_value=[]), patch('artwork.loc',return_value=[]), patch('artwork.met',side_effect=requests.HTTPError(response=response)) as met:
            artwork.search('knife');artwork.search('forest')
            self.assertEqual(met.call_count,1)
