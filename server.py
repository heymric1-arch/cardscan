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


# ---------- Protection contre les pannes / changements des sources externes ----------
# Chaque réponse VALIDE est recopiée sur le disque. Si une source tombe en panne ou renvoie
# n'importe quoi, on ressert la dernière version valide au lieu de casser l'app.
STALE_DIR = os.path.expanduser("~/.cardscan_cache")
STALE_USED = {}          # source -> horodatage de la copie ressortie


def _stale_file(key):
    import hashlib
    return os.path.join(STALE_DIR, hashlib.sha1(key.encode()).hexdigest() + ".json")


def stale_save(key, body):
    try:
        os.makedirs(STALE_DIR, exist_ok=True)
        with open(_stale_file(key), "wb") as f:
            f.write(body if isinstance(body, bytes) else json.dumps(body).encode())
    except OSError:
        pass


def stale_load(key, source):
    try:
        path = _stale_file(key)
        with open(path, "rb") as f:
            body = f.read()
        STALE_USED[source] = os.path.getmtime(path)
        return body
    except OSError:
        return None


def valid_json(body):
    try:
        data = json.loads(body)
        return data if isinstance(data, (list, dict)) else None
    except (ValueError, TypeError):
        return None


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
        if valid_json(body) is None:
            raise ValueError("réponse illisible (format changé ?)")
        cache_put(path_qs, body)
        stale_save("tcgdex:" + path_qs, body)
        STALE_USED.pop("TCGdex", None)
        return 200, body
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return 404, json.dumps({"error": "TCGdex 404"}).encode()
        err = f"TCGdex {e.code}"
    except Exception as e:
        err = "Connexion TCGdex impossible : " + str(e)
    old = stale_load("tcgdex:" + path_qs, "TCGdex")
    return (200, old) if old is not None else (502, json.dumps({"error": err}).encode())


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
        if valid_json(body) is None:
            raise ValueError("réponse illisible (format changé ?)")
        cache_put(path, body)
        stale_save("optcg:" + path, body)
        STALE_USED.pop("optcgapi", None)
        return 200, body
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return 404, json.dumps({"error": "optcgapi 404"}).encode()
        err = f"optcgapi {e.code}"
    except Exception as e:
        err = "Connexion optcgapi impossible : " + str(e)
    old = stale_load("optcg:" + path, "optcgapi")
    return (200, old) if old is not None else (502, json.dumps({"error": err}).encode())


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
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            data = json.loads(r.read())
        res = data.get("results", data) if isinstance(data, dict) else data
        if not isinstance(res, list):
            raise ValueError("format changé")
        cache_put("csv:" + path, res)
        stale_save("csv:" + path, res)
        STALE_USED.pop("tcgcsv", None)
        return res
    except Exception:
        old = stale_load("csv:" + path, "tcgcsv")
        if old is None:
            raise
        return json.loads(old)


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
                rate = float(json.loads(r.read())["rates"]["EUR"])
            if not 0.3 < rate < 3:
                raise ValueError("taux incohérent")
            cache_put("fx", rate)
            stale_save("fx", json.dumps(rate).encode())
            return rate
        except Exception:
            continue
    old = stale_load("fx", "Taux $→€")
    return float(json.loads(old)) if old else None


# ---------- PSA : fiche du certificat (API officielle, jeton gratuit, 100 recherches/jour) ----------
PSA_API = "https://api.psacard.com/publicapi/cert/"
PSA_TOKEN_FILE = os.path.expanduser("~/.psa_token")


def psa_token():
    t = os.environ.get("PSA_TOKEN", "").strip()
    if t:
        return t
    try:
        with open(PSA_TOKEN_FILE) as f:
            return f.read().strip()
    except OSError:
        return ""


def _to_num(v):
    d = re.sub(r"\D", "", str(v if v is not None else ""))
    return int(d) if d else None


def psa_images(d):
    if isinstance(d, list):
        lst = d
    elif isinstance(d, dict):
        lst = d.get("Images") or d.get("images") or d.get("ImageList") or next((v for v in d.values() if isinstance(v, list)), [])
    else:
        lst = []
    front = back = ""
    for o in lst:
        if isinstance(o, str):
            u = o
        elif isinstance(o, dict):
            u = o.get("ImageURL") or o.get("ImageUrl") or o.get("imageUrl") or o.get("url") or next(
                (v for v in o.values() if isinstance(v, str) and v.startswith("https://")), "")
        else:
            u = ""
        if not u or not u.startswith("https://"):
            continue
        is_front = bool(o["IsFrontImage"]) if isinstance(o, dict) and "IsFrontImage" in o else not front
        if is_front and not front:
            front = u
        elif not back:
            back = u
    return {"front": front, "back": back}


def psa_norm(d, imgs, cert):
    c = (d or {}).get("PSACert") or (d or {}).get("psaCert")
    if not isinstance(c, dict) or not (c.get("CertNumber") or c.get("CardGrade") or c.get("Subject")):
        return None
    return {"cert": str(c.get("CertNumber") or cert), "grade": c.get("CardGrade") or "", "gradeDesc": c.get("GradeDescription") or "",
            "year": c.get("Year") or "", "brand": c.get("Brand") or "", "subject": c.get("Subject") or "",
            "number": c.get("CardNumber") or "", "variety": c.get("Variety") or "", "category": c.get("Category") or "",
            "label": c.get("LabelType") or "", "specId": c.get("SpecID"),
            "pop": _to_num(c.get("TotalPopulation")), "popHigher": _to_num(c.get("PopulationHigher")),
            "popQual": _to_num(c.get("TotalPopulationWithQualifier")), **psa_images(imgs), "at": int(time.time() * 1000)}


def psa_cert(cert):
    token = psa_token()
    if not token:
        return 400, {"error": "Jeton PSA non configuré", "noToken": True}
    key = "psa:" + cert
    hit = cache_get(key, 24 * 3600)
    if hit is not None:
        return 200, hit
    headers = {"User-Agent": "CardScan/1.0", "Accept": "application/json", "Authorization": "bearer " + token}

    def get(method):
        req = urllib.request.Request(PSA_API + method + "/" + cert, headers=headers)
        with urllib.request.urlopen(req, timeout=20) as r:
            return valid_json(r.read())

    try:
        d = get("GetByCertNumber")
        if d is None:
            raise ValueError("réponse illisible (format changé ?)")
        if d.get("IsValidRequest") is False or not (d.get("PSACert") or d.get("psaCert")):
            sm = d.get("ServerMessage") or ""
            return 404, {"error": "Certificat introuvable chez PSA : vérifie le numéro." if not sm or re.search(r"no data|not found|invalid", sm, re.I) else "PSA : " + sm}
        try:
            imgs = get("GetImagesByCertNumber")
        except Exception:
            imgs = None
        out = psa_norm(d, imgs, cert)
        if not out:
            raise ValueError("format changé : plus de fiche de certificat")
        cache_put(key, out)
        stale_save(key, out)
        return 200, out
    except urllib.error.HTTPError as e:
        if e.code in (401, 403):
            return 502, {"error": "Jeton PSA refusé : recrée-le sur psacard.com/publicapi."}
        if e.code == 429:
            return 429, {"error": "Limite PSA atteinte (100 recherches par jour) : réessaie demain.", "quota": True}
        if e.code == 404:
            return 404, {"error": "Certificat introuvable chez PSA : vérifie le numéro."}
        err = f"HTTP {e.code}"
    except Exception as e:
        err = str(e)
    old = stale_load(key, "PSA")
    return (200, json.loads(old)) if old else (502, {"error": "PSA injoignable : " + err})


# ---------- IA Claude (reconnaissance des cartes) ----------
KEY_FILE = os.path.expanduser("~/.anthropic_key")
MODELS = [m for m in os.environ.get("CARDSCAN_MODELS", "").split(",") if m] or ["claude-haiku-5-5", "claude-sonnet-5-5"]


def available_models(key):
    """Modèles réellement disponibles sur le compte (gratuit à interroger), mis en cache 24 h."""
    hit = cache_get("models", 24 * 3600)
    if hit is not None:
        return hit
    req = urllib.request.Request("https://api.anthropic.com/v1/models?limit=100",
                                 headers={"x-api-key": key, "anthropic-version": "2023-06-01"})
    with urllib.request.urlopen(req, timeout=15) as r:
        ids = [m["id"] for m in json.loads(r.read()).get("data", [])]
    cache_put("models", ids)
    return ids


def model_candidates(key):
    """Nos modèles préférés d'abord ; s'ils ont été retirés, le plus proche disponible."""
    out = list(MODELS)
    try:
        ids = available_models(key)
        for fam in ("haiku", "sonnet"):
            for i in ids:
                if fam in i and i not in out:
                    out.append(i)
                    break
    except Exception:
        pass
    return out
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


POP_PROMPT = """Trouve sur le web la fiche PSA (PSA population report / auction prices) de cette carte à collectionner : « {{Q}} ».
Tu as droit à UNE seule recherche, du type : nom anglais + extension + numéro + "psacard.com auctionprices".
PSA nomme les cartes en anglais : traduis le nom si besoin (Évoli = Eevee). SM-P, S-P, SV-P… sont les promos japonaises (« Japanese SM Promo »…).
Le numéro et l'extension doivent correspondre EXACTEMENT : un même personnage a souvent plusieurs promos presque identiques.
Réponds UNIQUEMENT avec un objet JSON, sans texte autour, de la forme :
{"name": "nom PSA complet : année, série, carte, #numéro",
 "psaUrl": "adresse psacard.com de la fiche, recopiée d'un résultat de recherche (elle finit par un identifiant à plusieurs chiffres), sinon null",
 "psa10": nombre de PSA 10 ou null, "psa9": nombre de PSA 9 ou null, "total": total gradé par PSA ou null,
 "source": "adresse de la page où tu as lu ces trois chiffres, sinon null",
 "date": "date de ces chiffres si elle est indiquée, sinon null",
 "remark": "une phrase en français s'il y a un doute sur la carte, sinon null"}
Les trois chiffres viennent de la même page, la plus récente possible. N'invente jamais une adresse ni un chiffre : mets null."""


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


def parse_ai_json(text):
    """Extrait l'objet JSON de la réponse IA (texte autour, ```json, guillemets typographiques, virgule en trop)."""
    t = re.sub(r"```(?:json)?", "", text or "", flags=re.I)
    i = t.find("{")
    while i != -1:
        depth, in_str, esc, end = 0, False, False, -1
        for k in range(i, len(t)):
            ch = t[k]
            if in_str:
                if esc: esc = False
                elif ch == "\\": esc = True
                elif ch == '"': in_str = False
                continue
            if ch == '"': in_str = True
            elif ch == "{": depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    end = k
                    break
        chunk = t[i:] + "}" if end == -1 else t[i:end + 1]
        for c in (chunk, re.sub(r",\s*([}\]])", r"\1", chunk.replace("\u201c", '"').replace("\u201d", '"'))):
            try:
                o = json.loads(c)
                if isinstance(o, dict):
                    return o
            except ValueError:
                pass
        i = t.find("{", i + 1)
    return None


def claude(content, key, max_tokens, parse, extra=None, timeout=60):
    """Appelle Claude ; si un modèle est indisponible ou répond mal, essaie le suivant."""
    last = None
    for model in model_candidates(key):
        body = json.dumps({"model": model, "max_tokens": max_tokens, "messages": [{"role": "user", "content": content}], **(extra or {})}).encode()
        req = urllib.request.Request("https://api.anthropic.com/v1/messages", data=body, method="POST", headers={
            "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                resp = json.loads(r.read())
            data = parse(resp)
            if data is None:
                text = "".join(b.get("text", "") for b in resp.get("content", []) if b.get("type") == "text")
                last = (502, "Réponse IA illisible (%s, arrêt : %s) : %s" % (model, resp.get("stop_reason"), text[:300]))
                continue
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
    if detail.startswith("Réponse IA illisible"):
        return 502, {"error": detail}
    low = detail.lower()
    if code == 401:
        msg = "Clé API refusée : vérifie-la dans ⚙️."
    elif "credit" in low or "billing" in low:
        msg = "Crédit API épuisé : ajoute du crédit sur console.anthropic.com."
    elif "web search" in low and code == 400:
        msg = "La recherche web est désactivée sur ton compte API : active-la sur console.anthropic.com."
    elif code == 429:
        msg = "Limite de ton compte API Claude atteinte (trop de demandes ou de texte en une minute) : réessaie dans une minute."
    elif code == 529:
        msg = "Service saturé, réessaie dans quelques secondes."
    else:
        msg = f"Erreur API {code}"
    return code, {"error": msg, "detail": detail[:200]}


def identify(image_b64, media_type="image/jpeg", mode="card"):
    prompt = {"slab": SLAB_PROMPT, "sealed": SEALED_PROMPT}.get(mode, AI_PROMPT)
    key = get_key()
    if not key:
        return 400, {"error": "Aucune clé API Claude enregistrée."}
    return claude([{"type": "image", "source": {"type": "base64", "media_type": media_type, "data": image_b64}}, {"type": "text", "text": prompt}],
                  key, 2000 if mode == "sealed" else 1024,
                  lambda resp: parse_ai_json("".join(b.get("text", "") for b in resp.get("content", []) if b.get("type") == "text")))


# ---------- PSA : population par nom de carte ----------
PSA_POP_API = "https://api.psacard.com/publicapi/pop/GetPSASpecPopulation/"
SPEC_RE = re.compile(r"^https://(?:www\.)?psacard\.com/(?:auctionprices/[^?#]*|spec/psa)/(\d{5,9})(?:[/?#]|$)", re.I)


def psa_spec_id(url):
    """Identifiant de la carte dans une adresse PSA (les pages /pop/ portent un identifiant de série, pas de carte)."""
    m = SPEC_RE.match(str(url or ""))
    return m.group(1) if m else None


def psa_pop_norm(d, spec):
    p = (d or {}).get("PSAPop")
    if not isinstance(p, dict) or not ("Total" in p or "Grade10" in p):
        return None
    grades = {}
    for g in ("10", "9", "8_5", "8", "7_5", "7", "6_5", "6", "5_5", "5", "4_5", "4", "3_5", "3", "2_5", "2", "1_5", "1"):
        n = _to_num(p.get("Grade" + g))
        if n is not None:
            grades[g.replace("_", ".")] = n + (_to_num(p.get("Grade" + g + "Q")) or 0)
    return {"specId": str(spec), "desc": d.get("Description") or "", "total": _to_num(p.get("Total")), "grades": grades,
            "at": int(time.time() * 1000)}


def psa_pop(spec):
    """Population officielle d'une carte. Renvoie (fiche, erreur)."""
    token = psa_token()
    if not token:
        return None, "Jeton PSA non configuré"
    key = "psapop:" + spec
    hit = cache_get(key, 24 * 3600)
    if hit is not None:
        return hit, None
    req = urllib.request.Request(PSA_POP_API + spec, headers={"User-Agent": "CardScan/1.0", "Accept": "application/json", "Authorization": "bearer " + token})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            out = psa_pop_norm(valid_json(r.read()), spec)
        if not out:
            return None, "PSA n'a pas renvoyé de population pour cette carte"
        cache_put(key, out)
        return out, None
    except urllib.error.HTTPError as e:
        return None, ("Jeton PSA refusé" if e.code in (401, 403) else "Limite PSA atteinte (100 par jour)" if e.code == 429 else f"PSA : erreur {e.code}")
    except Exception as e:
        return None, "PSA injoignable : " + str(e)


def pop_result(resp):
    """Réponse IA + adresses réellement vues dans la recherche web → fiche prête à afficher (None si illisible)."""
    blocks = resp.get("content") or []
    urls = [r.get("url") for b in blocks if b.get("type") == "web_search_tool_result" and isinstance(b.get("content"), list) for r in b["content"]]
    a = parse_ai_json("".join(b.get("text", "") for b in blocks if b.get("type") == "text"))
    if a is None:
        return None
    spec = psa_spec_id(a.get("psaUrl"))
    src = a.get("source") if str(a.get("source") or "").startswith("https://") and a.get("source") in urls else None
    web = {"psa10": _to_num(a.get("psa10")), "psa9": _to_num(a.get("psa9")), "total": _to_num(a.get("total")), "source": src,
           "date": str(a.get("date") or "")[:40]}
    if not src or all(web[k] is None for k in ("psa10", "psa9", "total")):
        web = None                                   # un chiffre sans page source vérifiable n'est pas affiché
    return {"name": str(a.get("name") or "")[:160], "specId": spec, "confirmed": bool(spec) and spec in [psa_spec_id(u) for u in urls],
            "web": web, "remark": str(a.get("remark") or "")[:240]}


def psa_find(q):
    q = re.sub(r"\s+", " ", re.sub(r'[«»"{}\\]', " ", str(q or ""))).strip()[:90]
    if len(q) < 3:
        return 400, {"error": "Écris le nom et le numéro de la carte."}
    key = "psafind:" + q.lower()
    out = cache_get(key, 30 * 86400)
    if out is None:
        k = get_key()
        if not k:
            return 400, {"error": "Aucune clé API Claude enregistrée.", "noKey": True}
        code, out = claude([{"type": "text", "text": POP_PROMPT.replace("{{Q}}", q)}], k, 1500, pop_result,
                           {"tools": [{"type": "web_search_20250305", "name": "web_search", "max_uses": 1}]}, 120)
        if code != 200:
            return code, out
        if out["confirmed"]:
            cache_put(key, out)
    pop, err = psa_pop(out["specId"]) if out["specId"] else (None, None)
    return 200, {**out, "pop": pop, "popError": err}


def health():
    """Teste chaque source en direct (sans cache) et vérifie que le format attendu est toujours là."""
    import concurrent.futures

    def get(url, headers=None, timeout=15):
        req = urllib.request.Request(url, headers={"User-Agent": "CardScan/1.0", "Accept": "application/json", **(headers or {})})
        t0 = time.time()
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read()), int((time.time() - t0) * 1000)

    def c_tcgdex():
        d, ms = get("https://api.tcgdex.net/v2/fr/cards/sv03.5-199")
        if not d.get("name"):
            return "err", "format changé : plus de nom de carte", ms
        if "pricing" not in d:
            return "warn", "fonctionne, mais les prix ne sont plus fournis", ms
        return "ok", "cartes et prix OK", ms

    def c_optcg():
        d, ms = get("https://optcgapi.com/api/sets/card/OP01-001/")
        d = d if isinstance(d, list) else [d]
        if not d or not (d[0].get("card_name") or d[0].get("name")):
            return "err", "format changé : plus de nom de carte", ms
        return "ok", "cartes One Piece OK", ms

    def c_tcgcsv():
        d, ms = get(TCGCSV + "categories")
        res = d.get("results", d) if isinstance(d, dict) else d
        if not isinstance(res, list) or not any(c.get("categoryId") == 3 for c in res):
            return "err", "format changé : catégories introuvables", ms
        return "ok", "catalogue du scellé OK", ms

    def c_fx():
        t0 = time.time()
        rate = None
        for url in ("https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR", "https://api.frankfurter.app/latest?from=USD&to=EUR"):
            try:
                rate = float(get(url)[0]["rates"]["EUR"]); break
            except Exception:
                continue
        ms = int((time.time() - t0) * 1000)
        return ("ok", f"1 $ = {rate:.3f} €", ms) if rate else ("err", "taux indisponible (dernier taux connu utilisé)", ms)

    def c_claude():
        key = get_key()
        if not key:
            return "off", "clé non configurée", 0
        d, ms = get("https://api.anthropic.com/v1/models?limit=100", {"x-api-key": key, "anthropic-version": "2023-06-01"})
        ids = [m["id"] for m in d.get("data", [])]
        cache_put("models", ids)
        mine = [m for m in MODELS if m in ids]
        if mine:
            return "ok", "modèle " + mine[0], ms
        alt = model_candidates(key)[len(MODELS):]
        return ("warn", "modèle retiré, remplacé par " + alt[0], ms) if alt else ("err", "aucun modèle compatible", ms)

    checks = {"TCGdex (Pokémon)": c_tcgdex, "optcgapi (One Piece)": c_optcg, "tcgcsv (scellé)": c_tcgcsv,
              "Taux $→€": c_fx, "IA Claude": c_claude}
    out = []
    with concurrent.futures.ThreadPoolExecutor(5) as ex:
        futs = {name: ex.submit(fn) for name, fn in checks.items()}
        for name, f in futs.items():
            try:
                st, msg, ms = f.result(timeout=25)
            except urllib.error.HTTPError as e:
                st, msg, ms = "err", ("clé refusée" if e.code == 401 else f"erreur {e.code}"), 0
            except Exception as e:
                st, msg, ms = "err", "injoignable : " + str(e)[:80], 0
            out.append({"name": name, "status": st, "msg": msg, "ms": ms})
    stale = {k: time.strftime("%d/%m %H:%M", time.localtime(v)) for k, v in STALE_USED.items()}
    return {"checks": out, "stale": stale, "at": int(time.time() * 1000)}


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
        if self.path == "/api/psa/find":
            code, obj = psa_find(payload.get("q"))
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
            return self._json(200, {"ai": bool(get_key()), "psa": bool(psa_token())})
        m = re.fullmatch(r"/api/psa/cert/(\d{5,10})", self.path)
        if m:
            code, obj = psa_cert(m.group(1))
            return self._json(code, obj)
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
        if self.path == "/api/health":
            return self._json(200, health())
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
