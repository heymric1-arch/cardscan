"""
Tests du serveur (bibliothèque standard uniquement : lançables aussi dans Termux).

    python -m unittest discover -s tests -p "test_server.py" -v

Aucun accès réseau : les sources externes sont simulées.
HOME est redirigé vers un dossier temporaire : ta vraie clé et ton cache ne sont jamais touchés.
"""
import importlib.util
import io
import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TMP_HOME = tempfile.mkdtemp(prefix="cardscan_test_")
os.environ["HOME"] = TMP_HOME
os.environ.pop("ANTHROPIC_API_KEY", None)

spec = importlib.util.spec_from_file_location("server", os.path.join(ROOT, "server.py"))
srv = importlib.util.module_from_spec(spec)
spec.loader.exec_module(srv)
REAL_URLOPEN = urllib.request.urlopen


class _Resp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        pass


def fake_urlopen(table):
    """table : fonction url -> bytes | Exception"""
    def _open(req, timeout=0):
        url = req.full_url if hasattr(req, "full_url") else req
        out = table(url)
        if isinstance(out, Exception):
            raise out
        return _Resp(out)
    return _open


class SourcesFallback(unittest.TestCase):
    def setUp(self):
        srv.TCG_CACHE.clear()
        srv.STALE_USED.clear()

    def tearDown(self):
        urllib.request.urlopen = REAL_URLOPEN

    def test_tcgdex_ok_then_html_then_down_uses_last_good_copy(self):
        good = b'{"name":"Mew-EX","pricing":{"cardmarket":{"trend":500}}}'
        urllib.request.urlopen = fake_urlopen(lambda u: good)
        self.assertEqual(srv.tcgdex("fr/cards/bw6-120"), (200, good))
        srv.TCG_CACHE.clear()
        urllib.request.urlopen = fake_urlopen(lambda u: b"<html>maintenance</html>")
        self.assertEqual(srv.tcgdex("fr/cards/bw6-120"), (200, good))
        self.assertIn("TCGdex", srv.STALE_USED)
        srv.TCG_CACHE.clear()
        urllib.request.urlopen = fake_urlopen(lambda u: urllib.error.URLError("down"))
        self.assertEqual(srv.tcgdex("fr/cards/bw6-120")[0], 200)

    def test_tcgdex_unknown_card_down_returns_error(self):
        urllib.request.urlopen = fake_urlopen(lambda u: urllib.error.URLError("down"))
        self.assertEqual(srv.tcgdex("fr/cards/never-1")[0], 502)

    def test_404_is_not_masked_by_backup(self):
        urllib.request.urlopen = fake_urlopen(lambda u: b'{"name":"X"}')
        srv.tcgdex("fr/cards/zz-1")
        srv.TCG_CACHE.clear()
        urllib.request.urlopen = fake_urlopen(lambda u: urllib.error.HTTPError(u, 404, "nf", {}, None))
        self.assertEqual(srv.tcgdex("fr/cards/zz-1")[0], 404)

    def test_optcg_fallback(self):
        good = b'[{"card_name":"Luffy","card_set_id":"OP01-001"}]'
        urllib.request.urlopen = fake_urlopen(lambda u: good)
        srv.optcg("sets/card/OP01-001/")
        srv.TCG_CACHE.clear()
        urllib.request.urlopen = fake_urlopen(lambda u: urllib.error.HTTPError(u, 503, "x", {}, None))
        self.assertEqual(srv.optcg("sets/card/OP01-001/"), (200, good))

    def test_fx_rejects_absurd_rate_and_keeps_last_good(self):
        urllib.request.urlopen = fake_urlopen(lambda u: b'{"rates":{"EUR":0.86}}')
        self.assertAlmostEqual(srv.fx_usd_eur(), 0.86)
        srv.TCG_CACHE.clear()
        urllib.request.urlopen = fake_urlopen(lambda u: b'{"rates":{"EUR":86}}')
        self.assertAlmostEqual(srv.fx_usd_eur(), 0.86)


class SealedCatalogue(unittest.TestCase):
    FAKE = {
        "categories": [{"categoryId": 3, "name": "Pokemon"}, {"categoryId": 85, "name": "Pokemon Japan"},
                       {"categoryId": 68, "name": "One Piece Card Game"}, {"categoryId": 89, "name": "Riftbound: League of Legends Trading Card Game"}],
        "3/groups": [{"groupId": 2, "name": "Base Set", "publishedOn": "1999-01-09T00:00:00"},
                     {"groupId": 1, "name": "SV: Prismatic Evolutions", "abbreviation": "PRE", "publishedOn": "2025-01-17T00:00:00"}],
        "3/1/products": [{"productId": 1, "name": "Prismatic Evolutions Elite Trainer Box", "imageUrl": "a_200w.jpg", "extendedData": []},
                         {"productId": 2, "name": "Umbreon ex", "extendedData": [{"name": "Number", "value": "161/131"}]},
                         {"productId": 3, "name": "Booster Bundle", "extendedData": [{"name": "UPC", "value": "1"}]}],
        "3/1/prices": [{"productId": 1, "marketPrice": 95.5, "subTypeName": "Normal"}, {"productId": 2, "marketPrice": 1200}],
    }

    def setUp(self):
        self._orig = srv.tcgcsv_json
        srv.tcgcsv_json = lambda path, ttl=0: self.FAKE[path]

    def tearDown(self):
        srv.tcgcsv_json = self._orig

    def test_categories_resolved_by_name(self):
        self.assertEqual([srv.sealed_category(g) for g in ("pokemon", "pokemon-jp", "onepiece", "riftbound")], [3, 85, 68, 89])

    def test_groups_sorted_newest_first(self):
        code, d = srv.sealed_groups("pokemon")
        self.assertEqual(code, 200)
        self.assertEqual(d["groups"][0]["name"], "SV: Prismatic Evolutions")

    def test_only_sealed_products_with_prices(self):
        code, items = srv.sealed_products("3", "1")
        self.assertEqual([i["id"] for i in items], [1, 3])
        self.assertEqual(items[0]["usd"], 95.5)
        self.assertTrue(items[0]["img"].endswith("_400w.jpg"))
        self.assertIsNone(items[1]["usd"])


class Models(unittest.TestCase):
    def test_retired_model_replaced_by_closest(self):
        srv.TCG_CACHE.clear()
        srv.cache_put("models", ["claude-haiku-9-0", "claude-sonnet-9-0"])
        c = srv.model_candidates("sk-ant-x")
        self.assertEqual(c[:2], srv.MODELS)
        self.assertIn("claude-haiku-9-0", c)


class PSA(unittest.TestCase):
    CERT = {"IsValidRequest": True, "PSACert": {"CertNumber": "71533770", "Brand": "POKEMON JAPANESE E-SERIES", "Subject": "CHIKORITA",
            "CardNumber": "002", "CardGrade": "MINT 9", "TotalPopulation": 829, "PopulationHigher": 1093}}
    IMGS = [{"IsFrontImage": True, "ImageURL": "https://img.test/f.jpg"}, {"IsFrontImage": False, "ImageURL": "https://img.test/b.jpg"}]

    def setUp(self):
        srv.TCG_CACHE.clear()
        os.environ["PSA_TOKEN"] = "tok"

    def tearDown(self):
        urllib.request.urlopen = REAL_URLOPEN
        os.environ.pop("PSA_TOKEN", None)

    def test_without_token(self):
        os.environ.pop("PSA_TOKEN")
        self.assertEqual(srv.psa_cert("71533770")[0], 400)

    def test_cert_and_images_normalised_then_cached(self):
        n = []
        def table(u):
            n.append(u)
            return json.dumps(self.IMGS if "Images" in u else self.CERT).encode()
        urllib.request.urlopen = fake_urlopen(table)
        code, d = srv.psa_cert("71533770")
        self.assertEqual(code, 200)
        self.assertEqual((d["grade"], d["pop"], d["popHigher"], d["front"], d["back"]), ("MINT 9", 829, 1093, "https://img.test/f.jpg", "https://img.test/b.jpg"))
        srv.psa_cert("71533770")
        self.assertEqual(len(n), 2)

    def test_unknown_cert_and_quota(self):
        urllib.request.urlopen = fake_urlopen(lambda u: b'{"IsValidRequest": false, "ServerMessage": "No data found"}')
        self.assertEqual(srv.psa_cert("11111111")[0], 404)
        urllib.request.urlopen = fake_urlopen(lambda u: urllib.error.HTTPError(u, 429, "quota", {}, None))
        self.assertEqual(srv.psa_cert("22222222")[0], 429)


class PopByName(unittest.TestCase):
    U = "https://www.psacard.com/auctionprices/tcg-cards/x/eevee-holo/summary/2858315"

    def setUp(self):
        srv.TCG_CACHE.clear()
        os.environ.update(PSA_TOKEN="tok", ANTHROPIC_API_KEY="k")

    def tearDown(self):
        urllib.request.urlopen = REAL_URLOPEN
        os.environ.pop("PSA_TOKEN", None)
        os.environ.pop("ANTHROPIC_API_KEY", None)

    def test_find_then_official_pop_then_cache(self):
        n = []
        def table(u):
            n.append(u)
            if "/models" in u:
                return b'{"data": []}'
            if "GetPSASpecPopulation/2858315" in u:
                return json.dumps({"Description": "EEVEE", "PSAPop": {"Total": 700, "Grade10": 480, "Grade9": 170, "Grade8_5": 1}}).encode()
            reply = json.dumps({"name": "Eevee", "psaUrl": self.U, "psa10": 1, "psa9": 1, "total": 2, "source": "https://jamais-vu.test/", "date": None, "remark": None})
            return json.dumps({"stop_reason": "end_turn", "content": [{"type": "web_search_tool_result", "content": [{"url": self.U}]},
                                                                     {"type": "text", "text": reply}]}).encode()
        urllib.request.urlopen = fake_urlopen(table)
        code, d = srv.psa_find("Eevee (SM-P 399)")
        self.assertEqual(code, 200)
        self.assertEqual((d["specId"], d["confirmed"], d["web"], d["pop"]["total"], d["pop"]["grades"]["8.5"]), ("2858315", True, None, 700, 1))
        srv.psa_find("eevee (sm-p 399)")
        self.assertEqual(sum("/messages" in u for u in n), 1)
        self.assertEqual(sum("Population" in u for u in n), 1)

    def test_bad_input_and_set_page(self):
        self.assertEqual(srv.psa_find(" ")[0], 400)
        self.assertIsNone(srv.psa_spec_id("https://www.psacard.com/pop/tcg-cards/2019/x/162289"))
        self.assertIsNone(srv.psa_spec_id("https://evil.test/spec/psa/2858315"))


class HttpRoutes(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = srv.ThreadingHTTPServer(("127.0.0.1", 0), srv.Handler)
        cls.base = "http://127.0.0.1:%d" % cls.httpd.server_address[1]
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()

    def get(self, path):
        try:
            with REAL_URLOPEN(self.base + path, timeout=5) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read()

    def post(self, path, obj):
        req = urllib.request.Request(self.base + path, data=json.dumps(obj).encode(), method="POST")
        try:
            with REAL_URLOPEN(req, timeout=5) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_pages_served(self):
        for p in ("/", "/style.css") + tuple("/" + f for f in ("core.js", "prices.js", "recognition.js", "scan.js", "vault.js", "backup.js", "library.js", "portfolio.js", "sales.js", "main.js")):
            self.assertEqual(self.get(p)[0], 200, p)

    def test_no_path_traversal(self):
        for p in ("/../server.py", "/..%2fserver.py", "/web/../../etc/passwd"):
            self.assertEqual(self.get(p)[0], 404, p)

    def test_key_validation_and_storage(self):
        self.assertEqual(self.post("/api/key", {"key": "abc"})[0], 400)
        self.assertEqual(self.post("/api/key", {"key": "sk-ant-test"}), (200, {"ai": True}))
        self.assertTrue(os.path.exists(os.path.join(TMP_HOME, ".anthropic_key")))
        self.assertEqual(self.post("/api/key", {"key": ""}), (200, {"ai": False}))

    def test_identify_without_key_or_image(self):
        self.assertEqual(self.post("/api/identify", {})[0], 400)
        self.assertEqual(self.post("/api/identify", {"image": "data:image/jpeg;base64,AAAA"})[0], 400)

    def test_unknown_api_routes_refused(self):
        self.assertEqual(self.get("/api/tcgdex/xx/evil")[0], 404)
        self.assertEqual(self.get("/api/optcg/../../x")[0], 404)


if __name__ == "__main__":
    unittest.main(verbosity=2)
