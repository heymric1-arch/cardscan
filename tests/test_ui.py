"""
Tests de bout en bout dans un vrai navigateur (Chromium), sources externes et IA simulées.
À lancer sur un ordinateur (pas dans Termux) :

    pip install pytest playwright && playwright install chromium
    pytest tests/test_ui.py -q                          # contre server.py (version Termux)
    CARDSCAN_TARGET=worker pytest tests/test_ui.py -q   # contre dist/worker.js (version en ligne, Node requis)

Chaque test démarre sur une app vide et échoue s'il y a la moindre erreur JavaScript.
"""
import base64
import hashlib
import json
import os
import socket
import subprocess
import sys
import tempfile
import time

import pytest
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TARGET = os.environ.get("CARDSCAN_TARGET", "termux")
ACCESS_CODE = "test-1234"
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAQAAAAGCAIAAABrW6giAAAAF0lEQVR4nGNkYPjPwMDAxMDAwMDAAAAJWAEHgn3vRwAAAABJRU5ErkJggg==")


# ---------------------------------------------------------------- infrastructure
@pytest.fixture(scope="session")
def server():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    home = tempfile.mkdtemp(prefix="cardscan_ui_")
    env = {**os.environ, "HOME": home, "CARDSCAN_PORT": str(port), "PORT": str(port), "ACCESS_CODE": ACCESS_CODE}
    env.pop("ANTHROPIC_API_KEY", None)
    if TARGET == "worker":
        subprocess.run([sys.executable, os.path.join(ROOT, "scripts", "build_worker.py")], check=True, stdout=subprocess.DEVNULL)
        cmd = ["node", os.path.join(ROOT, "tests", "worker_dev.mjs")]
    else:
        cmd = [sys.executable, os.path.join(ROOT, "server.py")]
    p = subprocess.Popen(cmd, env=env, cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            socket.create_connection(("127.0.0.1", port), 0.2).close()
            break
        except OSError:
            time.sleep(0.1)
    yield f"http://127.0.0.1:{port}"
    p.terminate()


@pytest.fixture(scope="session")
def browser():
    with sync_playwright() as pw:
        b = pw.chromium.launch(args=["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"])
        yield b
        b.close()


@pytest.fixture
def img_file(tmp_path):
    f = tmp_path / "photo.png"
    f.write_bytes(PNG)
    return str(f)


class App:
    """Une page de l'app avec des sources simulées. `mock(route, données)` remplace une source."""

    def __init__(self, browser, base):
        self.ctx = browser.new_context(viewport={"width": 400, "height": 850}, permissions=["camera"], accept_downloads=True,
                                       service_workers="block")
        if TARGET == "worker":   # déjà « connecté » avec le code d'accès
            token = hashlib.sha256(("cardscan:" + ACCESS_CODE).encode()).hexdigest()
            self.ctx.add_cookies([{"name": "cs_auth", "value": token, "url": base}])
        self.pg = self.ctx.new_page()
        self.base, self.errors, self.sent = base, [], {}
        self.pg.on("pageerror", lambda e: self.errors.append(str(e)))
        self.pg.on("dialog", lambda d: d.accept(d.default_value or ""))
        # par défaut : rien ne sort sur internet
        self.pg.route("https://**", lambda r: r.abort())
        self.mock("**/api/fx", {"USD_EUR": 0.86})
        self.mock("**/api/health", {"checks": [], "stale": {}, "at": int(time.time() * 1000)})
        self.mock("**/api/config", {"ai": True})

    def mock(self, pattern, data, status=200):
        def handler(route):
            self.sent[pattern] = route.request.post_data
            body = data(route.request) if callable(data) else data
            route.fulfill(status=status, body=json.dumps(body), content_type="application/json")
        self.pg.route(pattern, handler)

    def open(self):
        self.pg.goto(self.base)
        self.pg.wait_for_timeout(600)
        return self.pg

    def js(self, expr):
        return self.pg.evaluate(expr)

    def vault(self):
        return self.js("all('vault')")

    def close(self):
        assert not self.errors, "Erreurs JavaScript : %s" % self.errors
        self.ctx.close()


@pytest.fixture
def app(browser, server):
    a = App(browser, server)
    yield a
    a.close()


# ---------------------------------------------------------------- scénarios
def test_every_tab_loads_without_error(app):
    pg = app.open()
    for t in ("Lib", "Vault", "Sales", "Scan"):
        pg.click(f"#nav{t}")
        pg.wait_for_timeout(300)
        assert pg.is_visible(f"#tab{t}")


def test_graded_card_by_cert_then_vault(app):
    pg = app.open()
    pg.click("button.chip:has-text('PSA')")
    pg.fill("#cert", "163915895")
    pg.click("text=OK")
    pg.wait_for_timeout(400)
    assert "psacard.com/cert/163915895" in pg.get_attribute("#certLink", "href")
    pg.fill("#name", "Amphinobi 028/055")
    pg.wait_for_timeout(700)
    assert "LH_Sold=1" in pg.get_attribute("#ebayFr", "href")
    pg.fill("#price", "120")
    pg.click("#addBtn")
    pg.wait_for_timeout(400)
    v = app.vault()
    assert v[0]["cert"] == "163915895" and v[0]["price"] == 120 and v[0]["inv"] == "Principal"


def test_ai_loose_card_versions_and_price(app):
    app.mock("**/api/identify", {"game": "Pokemon", "name": "Mew-EX", "number": "120/124", "language": "FR", "confidence": 0.95})
    app.mock("**/api/tcgdex/**", lambda r: (
        [{"id": "bw6", "name": "Dragons Exaltés", "cardCount": {"total": 128, "official": 124}}] if r.url.endswith("/sets")
        else {"pricing": {"cardmarket": {"trend": 500}}} if "/cards/bw6-120" in r.url
        else [{"id": "bw6-120", "localId": "120", "name": "Mew-EX", "image": ""}]))
    pg = app.open()
    pg.click("#modeLoose")
    app.js("""(async () => { newCurrent(''); cur.saved=false; fillForm(); const c=document.createElement('canvas'); c.width=60;c.height=84;
              const img=new Image(); img.src=c.toDataURL(); await img.decode(); lastImg=img; await identifyAI(img); })()""")
    pg.wait_for_timeout(1200)
    assert "Mew-EX 120/124" in pg.input_value("#name")
    assert "500" in pg.inner_text("#valueBox")
    pg.click("#addBtn")
    pg.wait_for_timeout(400)
    v = app.vault()[0]
    assert v["ref"]["id"] == "bw6-120" and v["value"] == 500


def test_slab_from_gallery_reads_label(app, img_file):
    app.mock("**/api/identify", {"grader": "CGC", "grade": "10", "grade_label": "PRISTINE", "cert": "4340250001",
                                 "game": "Pokemon", "name": "Dracaufeu", "number": "4/102", "language": "FR", "confidence": 0.9})
    pg = app.open()
    pg.click("button.chip:has-text('PSA')")
    with pg.expect_file_chooser() as fc:
        pg.click("text=Choisir une photo de la galerie")
    fc.value.set_files(img_file)
    pg.wait_for_timeout(1500)
    assert json.loads(app.sent["**/api/identify"])["mode"] == "slab"
    assert pg.inner_text("#graderChips .chip.on").startswith("CGC")
    assert pg.input_value("#grade") == "10 Pristine" and pg.input_value("#cert") == "4340250001"


def test_value_adjusted_to_condition(app):
    pg = app.open()
    app.js("""(async () => { await put('vault', {id:'v1', grader:'Loose', grade:'PO', name:'Mew-EX 120/124', value:100, qty:1, ts:Date.now()});
                             await put('vault', {id:'v2', grader:'PSA', grade:'10', cert:'1', name:'Dracaufeu', value:100, qty:1, ts:Date.now()});
                             await put('vault', {id:'v3', grader:'Loose', grade:'PO', name:'Manuelle', value:100, manualValue:80, qty:1, ts:Date.now()}); })()""")
    pg.click("#navVault"); pg.wait_for_timeout(600)
    body = pg.inner_text("#tabVault")
    assert "NM 100" in body and "× 20 %" in body
    assert app.js("Promise.all(['v1','v2','v3']).then(async ids => { const v = await all('vault'); return ids.map(i => valueOf(v.find(x => x.id === i))); })") == [20, 100, 80]
    pg.click("#navSettings"); pg.wait_for_timeout(400)
    pg.fill("#condBox input >> nth=6", "50"); pg.keyboard.press("Tab"); pg.wait_for_timeout(300)
    assert app.js("all('vault').then(v => valueOf(v.find(x => x.id === 'v1')))") == 50


def test_number_search_fallback_by_set(app):
    app.mock("**/api/tcgdex/**", lambda r: (
        [] if "localId" in r.url
        else [{"id": "bw6", "name": "Dragons Exaltés", "cardCount": {"total": 128, "official": 124}},
              {"id": "xy1", "name": "XY", "cardCount": {"total": 146, "official": 146}}] if r.url.endswith("/sets")
        else {"id": "bw6", "cards": [{"id": "bw6-120", "localId": "120", "name": "Mew-EX", "image": ""}]} if r.url.endswith("/sets/bw6")
        else {"pricing": {"cardmarket": {"trend": 80}}}))
    pg = app.open()
    pg.click("#modeLoose")
    app.js("newCurrent(''); fillForm(); searchByNumber({n: 120, t: 124}, ['mew'])")
    pg.wait_for_timeout(1000)
    assert "Mew-EX" in pg.inner_text("#cands")


def test_phone_camera_option(app, img_file):
    app.mock("**/api/identify", {"game": "Pokemon", "name": "Mew-EX", "number": "120/124", "language": "FR", "confidence": 0.95})
    app.mock("**/api/tcgdex/**", [])
    pg = app.open()
    pg.click("#modeLoose")
    # 1) bouton dans la caméra intégrée → ouvre l'appareil photo du téléphone (input capture)
    app.js("openCam()")
    pg.wait_for_selector("#camBox:not(.hide)")
    with pg.expect_file_chooser() as fc:
        pg.click("text=Appareil photo du téléphone")
    assert fc.value.element.get_attribute("capture") == "environment"
    assert pg.is_hidden("#camBox")
    fc.value.set_files(img_file)
    pg.wait_for_timeout(1200)
    assert "Mew-EX" in pg.input_value("#name")
    # 2) option « toujours » : l'appareil photo du téléphone s'ouvre directement
    app.js("setNative(true)")
    with pg.expect_file_chooser() as fc:
        app.js("openCam()")
    assert fc.value.element.get_attribute("id") == "nativeInput"
    assert pg.is_checked("#nativeChk2")
    # 3) page rechargée pendant la photo → message
    pg.evaluate("sessionStorage.setItem('pendingCam', JSON.stringify({mode:'card', t: Date.now()}))")
    pg.reload(); pg.wait_for_timeout(800)
    assert "recharg" in pg.inner_text("body")


def test_library_cards_and_mastersets(app):
    app.mock("**/api/tcgdex/**", lambda r: {
        "fr/series": [{"id": "bw", "name": "Noir & Blanc"}],
        "fr/series/bw": {"name": "Noir & Blanc", "sets": [{"id": "bw6", "name": "Dragons Exaltés", "cardCount": {"total": 3, "official": 3}}]},
        "fr/sets/bw6": {"name": "Dragons Exaltés", "cardCount": {"total": 3, "official": 3},
                        "cards": [{"id": "bw6-%d" % i, "localId": str(i), "name": "Carte %d" % i, "image": ""} for i in (1, 2, 3)]},
    }.get(r.url.split("/api/tcgdex/")[1], {"pricing": {"cardmarket": {"trend": 2}}}))
    pg = app.open()
    pg.click("#navLib")
    pg.wait_for_timeout(400)
    pg.click("text=Noir & Blanc")
    pg.wait_for_timeout(400)
    pg.click("text=Dragons Exaltés")
    pg.wait_for_timeout(400)
    pg.click(".lc >> nth=1")
    pg.wait_for_timeout(400)
    pg.click("#sheetBody >> text=＋ Ajouter au Vault")
    pg.wait_for_timeout(500)
    assert "1/3" in pg.inner_text(".libHead")
    assert pg.locator(".lc.own").count() == 1


def test_library_sealed_catalogue(app):
    app.mock("**/api/sealed/groups/**", {"cat": 3, "groups": [{"id": 1, "name": "SV: Prismatic Evolutions", "abbr": "PRE", "date": "2025-01-17"}]})
    app.mock("**/api/sealed/3/1", [{"id": 1, "name": "Prismatic Evolutions Elite Trainer Box", "img": "", "url": "", "usd": 100}])
    pg = app.open()
    pg.click("#navLib")
    pg.click("#libControls >> text=📦 Scellé")
    pg.wait_for_timeout(500)
    pg.click("text=SV: Prismatic Evolutions")
    pg.wait_for_timeout(500)
    pg.click(".sc >> nth=0")
    pg.wait_for_timeout(300)
    assert pg.input_value("#lsType") == "ETB"
    pg.click("#sheetBody >> text=＋ Ajouter au Vault")
    pg.wait_for_timeout(400)
    v = app.vault()[0]
    assert v["grader"] == "Sealed" and v["ref"]["src"] == "tcgcsv" and abs(v["value"] - 86) < 0.01


def test_sealed_ai_scan_search_keywords(app, img_file):
    app.mock("**/api/identify", {"items": [
        {"name": "Display Écarlate et Violet – Évolutions Prismatiques", "type": "Display", "game": "Pokemon",
         "set": "Évolutions Prismatiques", "set_en": "Prismatic Evolutions", "search": "Display Évolutions Prismatiques FR", "language": "FR", "quantity": 2, "confidence": 0.9}]})
    pg = app.open()
    pg.click("#navVault")
    pg.click("text=＋ 📦 Scellé")
    with pg.expect_file_chooser() as fc:
        pg.click("#sheetBody >> text=🖼 Galerie")
    fc.value.set_files(img_file)
    pg.wait_for_timeout(1500)
    assert "Booster%20Box" in app.js("sealedCM(0)")
    assert "Display%20%C3%89volutions%20Prismatiques%20FR" in app.js("sealedEbay(0)")
    pg.click("#sealAddAll")
    pg.wait_for_timeout(500)
    assert app.vault()[0]["qty"] == 2


def test_vault_chart_inventories_and_manual_value(app):
    pg = app.open()
    app.js("""(async () => {
      await put('vault',{id:'v1',grader:'PSA',cert:'1',name:'Dracaufeu',grade:'9',price:400,manualValue:650,added:2,qty:1});
      for (let i=10;i>=1;i--){ const d=new Date(Date.now()-i*864e5);
        await put('snapshots',{day:dayStr(d),value:500+i,paid:400}); } })()""")
    pg.click("#navVault")
    pg.wait_for_timeout(800)
    assert pg.locator("#chartBox svg").count() == 1
    assert "650" in pg.inner_text("#vValue")
    pg.click("#invChips >> text=＋")          # le dialogue répond « » → rien créé
    app.js("saveInvs(['Principal','À vendre']); renderVault()")
    pg.wait_for_timeout(300)
    pg.locator(".vcard select.kind").first.select_option("À vendre")
    pg.wait_for_timeout(300)
    assert app.vault()[0]["inv"] == "À vendre"


def test_sales_by_scan_search_and_undo(app):
    pg = app.open()
    app.js("""(async () => {
      await put('vault',{id:'v1',grader:'PSA',cert:'163915895',name:'Amphinobi',grade:'10',price:120,added:1,qty:1});
      await put('vault',{id:'v2',grader:'Sealed',name:'Booster Règne Delta',grade:'Booster',price:5,added:2,qty:10}); })()""")
    pg.click("#navSales")
    pg.click("text=📷 Scanner la carte")
    pg.click("button.chip:has-text('PSA')")
    pg.fill("#cert", "163915895")
    pg.click("text=OK")
    pg.wait_for_timeout(900)
    pg.fill("#salePrice", "200")
    pg.click("text=✅ Vendu !")
    pg.wait_for_timeout(500)
    pg.click("#navSales")
    pg.fill("#saleQ", "règne")
    pg.wait_for_timeout(400)
    pg.click("#saleResults .item")
    pg.fill("#saleQty", "4")
    pg.fill("#salePrice", "30")
    pg.click("text=✅ Vendu !")
    pg.wait_for_timeout(500)
    assert [(x["name"], x["qty"]) for x in app.vault()] == [("Booster Règne Delta", 6)]
    assert "+90" in pg.inner_text("#sProfit")
    pg.locator("#salesList .item", has_text="Amphinobi").locator(".del").click()
    pg.wait_for_timeout(500)
    assert len(app.vault()) == 2


def test_backup_reminder_and_export(app):
    pg = app.open()
    assert not pg.is_visible("#backupBanner")
    app.js("put('vault',{id:'v1',grader:'Loose',name:'Test',grade:'NM',added:1,qty:1})")
    pg.click("#navVault")
    pg.wait_for_timeout(400)
    assert pg.is_visible("#backupBanner")
    with pg.expect_download() as dl:
        pg.click("#backupBanner >> text=💾 Sauvegarder")
    data = json.loads(open(dl.value.path()).read())
    assert data["vault"][0]["name"] == "Test" and "sales" in data
    assert not pg.is_visible("#backupBanner")


def test_prices_never_erased_and_suspect_jump_ignored(app):
    prices = {"v": {"name": "Mew-EX"}}
    app.mock("**/api/tcgdex/**", lambda r: prices["v"])
    pg = app.open()
    app.js("""put('vault',{id:'v1',grader:'Loose',name:'Mew-EX',grade:'NM',price:300,value:500,valueAt:1,
              ref:{src:'tcgdex',lang:'fr',id:'bw6-120'},added:1,qty:1})""")
    app.js("refreshPrices(true)")
    pg.wait_for_timeout(800)
    assert app.vault()[0]["value"] == 500
    prices["v"] = {"pricing": {"cardmarket": {"trend": 25000}}}
    app.js("refreshPrices(true)")
    pg.wait_for_timeout(800)
    assert app.vault()[0]["value"] == 500 and app.vault()[0]["priceSuspect"] == 25000
    prices["v"] = {"pricing": {"cardmarket": {"trend": 520}}}
    app.js("refreshPrices(true)")
    pg.wait_for_timeout(800)
    assert app.vault()[0]["value"] == 520


def test_old_database_is_upgraded(app):
    pg = app.pg
    pg.goto(app.base + "/nothing")
    pg.evaluate("""() => new Promise(res => { const r=indexedDB.open('psaScanner',1);
      r.onupgradeneeded=()=>{const d=r.result; d.createObjectStore('history',{keyPath:'id'}); d.createObjectStore('vault',{keyPath:'id'});};
      r.onsuccess=()=>{const t=r.result.transaction('vault','readwrite'); t.objectStore('vault').put({id:'old',cert:'1',name:'Ancienne',grade:'9',added:1});
        t.oncomplete=()=>{r.result.close();res();};}; })""")
    app.open()
    v = app.vault()
    assert v[0]["name"] == "Ancienne" and v[0]["grader"] == "PSA"
    assert app.js("all('sales')") == []


def test_error_journal_records_api_and_ai_failures(app):
    app.mock("**/api/identify", {"error": "Service saturé"}, status=529)
    pg = app.open()
    pg.click("#modeLoose")
    app.js("""(async () => { newCurrent(''); fillForm(); const c=document.createElement('canvas'); c.width=10;c.height=14;
              const img=new Image(); img.src=c.toDataURL(); await img.decode(); await identifyAI(img); })()""")
    pg.wait_for_timeout(800)
    app.js("logError('test', new Error('boum'))")
    pg.click("#navSettings")
    pg.wait_for_timeout(300)
    log = pg.inner_text("#errLog")
    assert "boum" in log and "/api/identify" in log and "Service saturé" in log and "IA carte" in log
    pg.click("button[onclick='clearErrLog()']")
    pg.wait_for_timeout(200)
    assert "Aucune erreur" in pg.inner_text("#errLog")


@pytest.mark.skipif(TARGET != "worker", reason="code d'accès : version en ligne uniquement")
def test_access_code_screen(browser, server):
    ctx = browser.new_context(viewport={"width": 400, "height": 850}, service_workers="block")
    pg = ctx.new_page()
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(server)
    pg.wait_for_timeout(800)
    assert pg.is_visible("#login")
    pg.fill("#loginCode", "mauvais")
    pg.click("#login >> text=Entrer")
    pg.wait_for_timeout(900)
    assert "incorrect" in pg.inner_text("#loginErr").lower()
    pg.fill("#loginCode", ACCESS_CODE)
    pg.click("#login >> text=Entrer")
    pg.wait_for_timeout(900)
    assert not pg.is_visible("#login")
    pg.reload()
    pg.wait_for_timeout(800)
    assert not pg.is_visible("#login")          # reste connecté
    assert not errors, errors
    ctx.close()


def test_cardmarket_outlier_trend_ignored(app):
    # cas réel Léviator HGSS 123 : tendance TCGdex à 0,02 € alors que les moyennes sont vers 20-30 €
    app.mock("**/api/tcgdex/**", lambda r: {"pricing": {"cardmarket": {
        "avg": 16.49, "trend": 0.02, "avg1": 22.95, "avg7": 24.87, "avg30": 28.94,
        "avg-holo": 32.83, "trend-holo": 23.52, "avg1-holo": 5, "avg7-holo": 25.52, "avg30-holo": 18.04}}})
    app.open()
    p = app.js("fetchPrice({src:'tcgdex', lang:'fr', id:'hgss1-123'})")
    assert p["eur"] > 15 and p["doubtful"] is True and "peu fiable" in p["src"]
    app.mock("**/api/tcgdex/**", lambda r: {"pricing": {"cardmarket": {"avg": 10, "trend": 11, "avg7": 10.5, "avg30": 12}}})
    p = app.js("fetchPrice({src:'tcgdex', lang:'fr', id:'x-1'})")
    assert p["eur"] == 11 and p["doubtful"] is False


def test_psa_cert_sheet_fills_card(app):
    app.mock("**/api/psa/cert/71533770", {"cert": "71533770", "grade": "MINT 9", "gradeDesc": "MINT 9", "year": "2001",
             "brand": "POKEMON JAPANESE E-SERIES SPLIT EARTH", "subject": "CHIKORITA", "number": "002", "variety": "",
             "pop": 829, "popHigher": 1093, "front": "", "back": "", "at": int(time.time() * 1000)})
    pg = app.open()
    pg.click("button.chip:has-text('PSA')")
    pg.fill("#cert", "71533770")
    pg.click("text=OK")
    pg.wait_for_timeout(800)
    box = pg.inner_text("#psaBox")
    assert "829" in box and "1" in box and "MINT 9" in box
    assert pg.input_value("#name") == "Chikorita 002"
    assert pg.input_value("#grade") == "9" and pg.input_value("#lang") == "JP"
    assert "estimation" in pg.inner_text("#certLink")
    # rouvrir depuis l'historique ne refait pas d'appel à PSA
    n = {"c": 0}
    app.mock("**/api/psa/cert/71533770", lambda req: n.__setitem__("c", n["c"] + 1) or {"error": "x"}, 500)
    pg.click("#hist .info")
    pg.wait_for_timeout(400)
    assert n["c"] == 0 and "829" in pg.inner_text("#psaBox")


def test_psa_without_token_shows_help(app):
    app.mock("**/api/psa/cert/**", {"error": "Jeton PSA non configuré", "noToken": True}, 400)
    pg = app.open()
    pg.click("button.chip:has-text('PSA')")
    pg.fill("#cert", "71533770")
    pg.click("text=OK")
    pg.wait_for_timeout(600)
    assert "PSA_TOKEN" in pg.inner_text("#psaBox")


def test_pop_by_card_name(app):
    base = {"name": "2019 Pokemon Japanese SM Promo Eevee-Holo #399", "specId": "2858315", "confirmed": True, "web": None, "remark": "", "popError": None}
    app.mock("**/api/psa/find", {**base, "pop": {"specId": "2858315", "desc": "EEVEE <b>HOLO</b>", "total": 700, "grades": {"10": 480, "9": 170, "8": 22, "7": 0},
                                                "at": int(time.time() * 1000)}})
    pg = app.open()
    pg.click("button.chip:has-text('PSA')")
    pg.fill("#popQ", "Eevee (SM-P 399)")
    pg.click("#popBtn")
    # lien direct immédiat, aucun appel à l'IA
    assert pg.get_attribute("#popBox a.primary", "href") == "https://www.psacard.com/auctionprices/search?q=Eevee%20Japanese%20SM%20Promo%20399"
    assert "**/api/psa/find" not in app.sent
    pg.click("#popAI")
    pg.wait_for_timeout(400)
    box = pg.inner_text("#popBox")
    assert json.loads(app.sent["**/api/psa/find"])["q"] == "Eevee (SM-P 399)"
    assert "480" in box and "170" in box and "700" in box and "69 %" in box and "PSA 8 : 22" in box and "<b>HOLO</b>" in box and "PSA 7" not in box
    assert pg.get_attribute("#popBox a.primary", "href") == "https://www.psacard.com/spec/psa/2858315"
    for q, w in (("Eevee (SM-P 399)", "Eevee Japanese SM Promo 399"), ("Pikachu (BW-P 229)", "Pikachu Japanese Black & White Promo 229"),
                 ("Pretend Comedian Pikachu 407/SM-P", "Pretend Comedian Pikachu 407 Japanese SM Promo"), ("Mewtwo ex 101/109", "Mewtwo ex 101"),
                 ("Pikachu SV-P 1", "Pikachu Japanese SV Promo 001"), ("Pikachu (S-P 227)", "Pikachu Japanese S Promo 227")):
        assert app.js("popWords(%s)" % json.dumps(q)) == w
    # sans jeton PSA : chiffres du web avec leur source
    app.mock("**/api/psa/find", {**base, "pop": None, "popError": "Jeton PSA non configuré",
                                 "web": {"psa10": 409, "psa9": 137, "total": 546, "source": "https://cardwire.com/x", "date": ""}})
    pg.press("#popQ", "Enter")
    pg.click("#popAI")
    pg.wait_for_timeout(400)
    assert "409" in pg.inner_text("#popBox") and "cardwire.com" in pg.inner_text("#popBox")
    app.mock("**/api/psa/find", {"error": "Crédit API épuisé"}, 400)
    pg.click("#popBtn")
    pg.click("#popAI")
    pg.wait_for_timeout(400)
    assert "Crédit API épuisé" in pg.inner_text("#popBox") and "psacard.com/auctionprices/search" in pg.get_attribute("#popBox a.primary", "href")
    pg.click("button.chip:has-text('CGC')")
    assert not pg.is_visible("#popFind")


def test_simplified_scan_screen(app):
    pg = app.open()
    assert pg.is_visible("#bigScan") and pg.is_visible("#intro") and not pg.is_visible("#result")
    pg.click("#modeLoose")
    assert pg.is_visible("#looseInput") and not pg.is_visible("#graderChips") and not pg.is_visible("#cert")
    assert "Loose" not in pg.inner_text("#modeSeg") and pg.get_attribute("#modeLoose", "class").find("on") >= 0
    pg.click("text=⌨️ Nom ou n°")
    assert pg.is_visible("#result") and not pg.is_visible("#intro")
    pg.click("#modeSlab")
    assert pg.is_visible("#cert") and "Loose" not in pg.inner_text("#graderChips")
    pg.click("button.chip:has-text('Beckett')"); pg.click("#modeLoose"); pg.click("#modeSlab")
    assert pg.inner_text("#graderChips .chip.on") == "Beckett"           # la société choisie est retenue
    pg.fill("#cert", "0012345678"); pg.click("text=OK"); pg.wait_for_timeout(300)
    assert pg.is_visible("#result")
    pg.click("text=✓ Terminé")
    assert not pg.is_visible("#result") and pg.is_visible("#intro")
    pg.click("#navSettings")
    assert pg.is_visible("#keyIn") and pg.is_visible("#condBox") and pg.is_visible("#errLog")
    pg.click("#navVault")
    assert not pg.is_visible("#keyIn") and not pg.is_visible("#healthBox")


def test_native_android_scanner(app):
    pg = app.open()
    app.js("""window.Capacitor = { isNativePlatform: () => true, Plugins: { BarcodeScanner: {
        isGoogleBarcodeScannerModuleAvailable: async () => ({ available: true }),
        scan: async () => ({ barcodes: [{ rawValue: 'https://www.cgccards.com/certlookup/4340250001' }] }) } } }""")
    pg.click("button.chip:has-text('CGC')")
    pg.click("#bigScan"); pg.wait_for_timeout(400)
    assert pg.input_value("#cert") == "4340250001" and pg.is_visible("#result") and not pg.is_visible("#camBox")
    pg.click("#navSettings"); assert not pg.is_visible("#apkCard")
