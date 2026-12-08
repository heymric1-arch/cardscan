#!/usr/bin/env python3
"""
Card Scan - serveur local de l'app (scan de cartes gradées et loose, Vault, IA Claude).

Lancer :   python server.py      puis ouvrir http://localhost:8000 dans Chrome.
Mettre à jour :   git pull      (puis relancer)

Les cartes, photos et l'historique sont stockés dans Chrome, sur le téléphone.
La clé API Claude est stockée dans ~/.anthropic_key (jamais dans ce dépôt).
"""
import json
import os
import re
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("CARDSCAN_PORT", "8000"))
WEB_DIR = os.path.realpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "web"))
MIME = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
        ".js": "application/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
        ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json"}


import time

TCG_CACHE = {}          # chemin -> (horodatage, contenu)


def cache_get(key, ttl):
    hit = TCG_CACHE.get(key)
    return hit[1] if hit and time.time() - hit[0] < ttl else None


def cache_put(key, body):
    if len(TCG_CACHE) > 400:
        TCG_CACHE.clear()
    TCG_CACHE[key] = (time.time(), body)


def ttl_for(path):
    # fiches de cartes (avec prix) : 6 h ; listes / séries : 24 h
    return 6 * 3600 if re.search(r"/cards/[^?]+$|/card/", path) else 24 * 3600


TCG_PATH = re.compile(r"^/api/tcgdex/((?:fr|en|ja)/(?:cards|sets|series)(?:/[\w.\-]+)?)(\?[^#]*)?$")


def tcgdex(path_qs):
    """Relais vers l'API gratuite TCGdex (évite les blocages du navigateur)."""
    hit = cache_get(path_qs, ttl_for(path_qs))
    if hit is not None:
        return 200, hit
    req = urllib.request.Request("https://api.tcgdex.net/v2/" + path_qs,
                                 headers={"User-Agent": "CardScan/1.0", "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            body = r.read()
        cache_put(path_qs, body)
        return 200, body
    except urllib.error.HTTPError as e:
        return e.code, json.dumps({"error": f"TCGdex {e.code}"}).encode()
    except Exception as e:
        return 502, json.dumps({"error": "Connexion TCGdex impossible : " + str(e)}).encode()


OP_PATH = re.compile(r"^/api/optcg/((?:sets|decks|promos)/card/[A-Z0-9\-]+/|(?:sets|decks)/[A-Za-z0-9\-]+/|allSetCards/|allSTCards/|allSets/|allDecks/)$")


def optcg(path):
    """Relais vers l'API gratuite optcgapi.com (cartes One Piece)."""
    hit = cache_get(path, ttl_for(path))
    if hit is not None:
        return 200, hit
    req = urllib.request.Request("https://optcgapi.com/api/" + path,
                                 headers={"User-Agent": "CardScan/1.0", "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            body = r.read()
        cache_put(path, body)
        return 200, body
    except urllib.error.HTTPError as e:
        return e.code, json.dumps({"error": f"optcgapi {e.code}"}).encode()
    except Exception as e:
        return 502, json.dumps({"error": "Connexion optcgapi impossible : " + str(e)}).encode()


# ---------- Catalogue du scellé (tcgcsv.com = miroir quotidien de TCGplayer) ----------
TCGCSV = "https://tcgcsv.com/tcgplayer/"
SEALED_GAMES = {            # jeu -> (mot-clé du nom de catégorie, id par défaut)
    "pokemon": ("pokemon", 3), "pokemon-jp": ("pokemon japan", 85),
    "onepiece": ("one piece card game", 68), "riftbound": ("riftbound", None),
}


def tcgcsv_json(path, ttl=12 * 3600):
    hit = cache_get("csv:" + path, ttl)
    if hit is not None:
        return hit
    req = urllib.request.Request(TCGCSV + path, headers={"User-Agent": "CardScan/1.0", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        data = json.loads(r.read())
    res = data.get("results", data) if isinstance(data, dict) else data
    cache_put("csv:" + path, res)
    return res


def sealed_category(game):
    key, default = SEALED_GAMES.get(game, (None, None))
    if key is None:
        return None
    try:
        cats = tcgcsv_json("categories", 7 * 24 * 3600)
        names = {c["categoryId"]: (c.get("name") or "").lower() for c in cats}
        exact = [i for i, n in names.items() if n == key]
        if exact:
            return exact[0]
        part = [i for i, n in names.items() if key in n and (game != "pokemon" or "japan" not in n)]
        if part:
            return part[0]
    except Exception:
        pass
    return default


def sealed_groups(game):
    cat = sealed_category(game)
    if not cat:
        return 404, {"error": "Jeu introuvable sur TCGplayer"}
    groups = tcgcsv_json(f"{cat}/groups", 24 * 3600)
    out = [{"id": g["groupId"], "name": g.get("name", ""), "abbr": g.get("abbreviation") or "",
            "date": (g.get("publishedOn") or "")[:10]} for g in groups]
    out.sort(key=lambda g: g["date"], reverse=True)
    return 200, {"cat": cat, "groups": out}


def sealed_products(cat, group):
    products = tcgcsv_json(f"{cat}/{group}/products")
    prices = tcgcsv_json(f"{cat}/{group}/prices", 6 * 3600)
    best = {}
    for p in prices:
        mp = p.get("marketPrice") or p.get("midPrice")
        if mp and (p["productId"] not in best or p.get("subTypeName") == "Normal"):
            best[p["productId"]] = mp
    out = []
    for p in products:
        ext = {e.get("name"): e.get("value") for e in (p.get("extendedData") or [])}
        if "Number" in ext or "Rarity" in ext:      # c'est une carte, pas du scellé
            continue
        img = (p.get("imageUrl") or "").replace("_200w", "_400w")
        out.append({"id": p["productId"], "name": p.get("name", ""), "img": img, "url": p.get("url", ""), "usd": best.get(p["productId"])})
    out.sort(key=lambda x: -(x["usd"] or 0))
    return 200, out


def fx_usd_eur():
    """Taux USD → EUR du jour (BCE via frankfurter), mis en cache 12 h."""
    hit = cache_get("fx", 12 * 3600)
    if hit is not None:
        return hit
    for url in ("https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR",
                "https://api.frankfurter.app/latest?from=USD&to=EUR"):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "CardScan/1.0"})
            with urllib.request.urlopen(req, timeout=10) as r:
                rate = json.loads(r.read())["rates"]["EUR"]
            cache_put("fx", rate)
            return rate
        except Exception:
            continue
    return None


# ---------- IA Claude (reconnaissance des cartes) ----------
KEY_FILE = os.path.expanduser("~/.anthropic_key")
MODELS = ["claude-haiku-5-5", "claude-sonnet-5-5"]
AI_PROMPT = """Tu identifies une carte à collectionner sur cette photo (jeu de cartes : Pokémon, One Piece, Riftbound ou autre).
Lis attentivement le texte imprimé, surtout le numéro de carte en bas (ex. Pokémon « 199/165 », One Piece « OP14-096 »).
Réponds UNIQUEMENT avec un objet JSON, sans texte autour, de la forme :
{"game": "Pokemon" | "OnePiece" | "Riftbound" | "Other",
 "name": "nom de la carte tel qu'imprimé (dans la langue de la carte)",
 "name_en": "nom anglais si tu le connais, sinon \"\"",
 "number": "numéro exact imprimé, ex. 199/165 ou OP14-096",
 "set": "nom de la série/extension si tu peux la déduire, sinon \"\"",
 "language": "FR" | "EN" | "JP" | "Other",
 "rarity": "rareté imprimée si visible (ex. SR, SEC, R, illustration rare), sinon \"\"",
 "variant": "Parallel / alt art / manga / gold / reverse... si c'est une version spéciale, sinon \"\"",
 "confidence": nombre entre 0 et 1}
Si un champ est illisible, mets "" plutôt que d'inventer."""


SLAB_PROMPT = """Cette photo montre une carte à collectionner gradée, dans son boîtier (« slab »), avec une étiquette en haut.
Lis attentivement l'ÉTIQUETTE : société de gradation, note, numéro de certificat, nom de la carte, numéro, série, année.
Réponds UNIQUEMENT avec un objet JSON, sans texte autour, de la forme :
{"grader": "PSA" | "CGC" | "BGS" | "PCA" | "Collect Aura" | "CCC" | "SGC" | "TAG" | "Other",
 "grade": "note exacte telle qu'imprimée, ex. 10, 9.5, 9, 10 Pristine, 10 Black Label, 10+",
 "grade_label": "mention écrite avec la note si présente (GEM MT, MINT, PRISTINE...), sinon \"\"",
 "cert": "numéro de certificat (chiffres uniquement)",
 "game": "Pokemon" | "OnePiece" | "Riftbound" | "Other",
 "name": "nom de la carte (tel qu'imprimé sur l'étiquette ou la carte)",
 "number": "numéro de la carte, ex. 4/102, 199/165, OP14-096, ou #4",
 "set": "série / extension si indiquée, sinon \"\"",
 "year": "année si indiquée, sinon \"\"",
 "language": "FR" | "EN" | "JP" | "Other",
 "variant": "holo, reverse, 1st edition, parallel... si indiqué, sinon \"\"",
 "confidence": nombre entre 0 et 1}
Si un champ est illisible, mets "" plutôt que d'inventer. Pour le certificat, recopie chaque chiffre exactement."""


SEALED_PROMPT = """Cette photo montre un ou plusieurs produits SCELLÉS de jeux de cartes à collectionner
(boosters, blisters, tripacks, ETB / coffrets dresseur d'élite, displays, demi-displays, coffrets, bundles, tins…).
Repère CHAQUE produit distinct visible. Regroupe les produits strictement identiques en indiquant leur quantité.
Réponds UNIQUEMENT avec un objet JSON, sans texte autour, de la forme :
{"items": [
  {"name": "nom complet du produit tel qu'on le chercherait en vente, dans la langue du produit (ex. « Display Écarlate et Violet – Évolutions Prismatiques »)",
   "type": "Booster" | "Blister" | "Tripack" | "ETB" | "Display" | "Demi-display" | "Coffret" | "Bundle" | "Tin" | "Autre",
   "game": "Pokemon" | "OnePiece" | "Riftbound" | "Other",
   "set": "nom de l'extension tel qu'imprimé sur le produit (sans le nom de la série / du bloc), sinon \"\"",
   "set_en": "nom ANGLAIS officiel de l'extension (ex. « Prismatic Evolutions », « Destined Rivals », « Romance Dawn »), sinon \"\"",
   "search": "recherche eBay courte, dans la langue du produit : type + extension + langue, 3 à 6 mots, sans ponctuation ni nom de série (ex. « Display Évolutions Prismatiques FR », « ETB Flammes Obsidiennes FR »)",
   "language": "FR" | "EN" | "JP" | "Other",
   "quantity": nombre entier,
   "confidence": nombre entre 0 et 1}
]}
N'invente pas de produit : ne liste que ce qui est réellement visible. Si rien n'est identifiable, renvoie {"items": []}."""


def get_key():
    k = os.environ.get("ANTHROPIC_API_KEY", "").strip()
    if k:
        return k
    try:
        with open(KEY_FILE) as f:
            return f.read().strip()
    except OSError:
        return ""


def save_key(k):
    with open(KEY_FILE, "w") as f:
        f.write(k.strip())
    try:
        os.chmod(KEY_FILE, 0o600)
    except OSError:
        pass


def identify(image_b64, media_type="image/jpeg", mode="card"):
    prompt = {"slab": SLAB_PROMPT, "sealed": SEALED_PROMPT}.get(mode, AI_PROMPT)
    key = get_key()
    if not key:
        return 400, {"error": "Aucune clé API Claude enregistrée."}
    last = None
    for model in MODELS:
        body = json.dumps({
            "model": model, "max_tokens": 1500 if mode == "sealed" else 500,
            "messages": [{"role": "user", "content": [
                {"type": "image", "source": {"type": "base64", "media_type": media_type, "data": image_b64}},
                {"type": "text", "text": prompt}]}],
        }).encode()
        req = urllib.request.Request("https://api.anthropic.com/v1/messages", data=body, method="POST", headers={
            "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                resp = json.loads(r.read())
            text = "".join(b.get("text", "") for b in resp.get("content", []) if b.get("type") == "text")
            m = re.search(r"\{.*\}", text, re.S)
            if not m:
                return 502, {"error": "Réponse IA illisible", "raw": text[:300]}
            data = json.loads(m.group(0))
            data["model"] = model
            return 200, data
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", "replace")
            last = (e.code, detail)
            if e.code == 404 or "model" in detail.lower() and e.code == 400:
                continue          # modèle indisponible : on essaie le suivant
            break
        except Exception as e:
            return 502, {"error": "Connexion à Claude impossible : " + str(e)}
    code, detail = last
    low = detail.lower()
    if code == 401:
        msg = "Clé API refusée : vérifie-la dans ⚙️."
    elif "credit" in low or "billing" in low:
        msg = "Crédit API épuisé : ajoute du crédit sur console.anthropic.com."
    elif code in (429, 529):
        msg = "Service saturé, réessaie dans quelques secondes."
    else:
        msg = f"Erreur API {code}"
    return code, {"error": msg, "detail": detail[:200]}


class Handler(BaseHTTPRequestHandler):
    def _json(self, code, obj):
        data = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > 12_000_000:
            return self._json(413, {"error": "Image trop lourde"})
        try:
            payload = json.loads(self.rfile.read(n) or b"{}")
        except ValueError:
            return self._json(400, {"error": "Requête invalide"})
        if self.path == "/api/identify":
            img = payload.get("image", "")
            m = re.match(r"^data:(image/(?:jpeg|png|webp));base64,(.+)$", img, re.S)
            if not m:
                return self._json(400, {"error": "Image manquante"})
            mode = payload.get("mode") if payload.get("mode") in ("slab", "sealed") else "card"
            code, obj = identify(m.group(2), m.group(1), mode)
            return self._json(code, obj)
        if self.path == "/api/key":
            k = str(payload.get("key", "")).strip()
            if k and not k.startswith("sk-ant-"):
                return self._json(400, {"error": "Ce n'est pas une clé Claude (elle commence par sk-ant-)."})
            if k:
                save_key(k)
            elif os.path.exists(KEY_FILE):
                os.remove(KEY_FILE)
            return self._json(200, {"ai": bool(get_key())})
        self._json(404, {"error": "Introuvable"})

    def do_GET(self):
        if self.path == "/api/config":
            return self._json(200, {"ai": bool(get_key())})
        m = re.fullmatch(r"/api/sealed/groups/([a-z\-]+)", self.path)
        if m:
            try:
                code, obj = sealed_groups(m.group(1))
            except Exception as e:
                code, obj = 502, {"error": "Catalogue injoignable : " + str(e)}
            return self._json(code, obj)
        m = re.fullmatch(r"/api/sealed/(\d+)/(\d+)", self.path)
        if m:
            try:
                code, obj = sealed_products(m.group(1), m.group(2))
            except Exception as e:
                code, obj = 502, {"error": "Catalogue injoignable : " + str(e)}
            return self._json(code, obj)
        if self.path == "/api/fx":
            rate = fx_usd_eur()
            return self._json(200 if rate else 502, {"USD_EUR": rate})
        mo = OP_PATH.match(self.path)
        m = TCG_PATH.match(self.path)
        if mo:
            m = None
            code, data = optcg(mo.group(1))
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if m:
            code, data = tcgdex(m.group(1) + (m.group(2) or ""))
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        self.static()

    def static(self):
        path = self.path.split("?", 1)[0]
        name = "index.html" if path in ("/", "") else path.lstrip("/")
        full = os.path.realpath(os.path.join(WEB_DIR, name))
        if not full.startswith(WEB_DIR + os.sep) or not os.path.isfile(full):
            data = b"Introuvable"
            self.send_response(404)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
        else:
            with open(full, "rb") as f:
                data = f.read()
            self.send_response(200)
            self.send_header("Content-Type", MIME.get(os.path.splitext(full)[1], "application/octet-stream"))
            self.send_header("Cache-Control", "no-cache")      # toujours la dernière version après un git pull
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    print(f"\nCard Scan lancé → ouvre http://localhost:{PORT} dans Chrome")
    print("IA Claude :", "activée" if get_key() else "non configurée (ajoute ta clé dans l'app, onglet Vault → ⚙️)")
    print("Pour arrêter : Ctrl+C\n")
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
