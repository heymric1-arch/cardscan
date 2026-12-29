#!/usr/bin/env python3
"""
Construit dist/worker.js : la version en ligne complète (Cloudflare Worker) en UN fichier,
à copier-coller dans l'éditeur de Cloudflare.

    python scripts/build_worker.py

Elle embarque tout le dossier web/ et reprend les instructions IA de server.py,
pour que la version Termux et la version en ligne restent identiques.
"""
import base64
import importlib.util
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, "web")
TEXT = {".html", ".css", ".js", ".webmanifest", ".json", ".svg"}


def load_prompts():
    spec = importlib.util.spec_from_file_location("cardscan_server", os.path.join(ROOT, "server.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return {k: getattr(mod, k) for k in ("AI_PROMPT", "SLAB_PROMPT", "SEALED_PROMPT", "POP_PROMPT")}


def load_assets():
    assets = {}
    for name in sorted(os.listdir(WEB)):
        path = os.path.join(WEB, name)
        if not os.path.isfile(path):
            continue
        ext = os.path.splitext(name)[1]
        with open(path, "rb") as f:
            raw = f.read()
        if ext in TEXT:
            assets[name] = {"data": raw.decode("utf-8")}
        else:
            assets[name] = {"b64": True, "data": base64.b64encode(raw).decode()}
    return assets


def main():
    src = open(os.path.join(ROOT, "cloudflare", "worker.src.js"), encoding="utf-8").read()
    version = open(os.path.join(ROOT, "VERSION"), encoding="utf-8").read().split("—")[0].strip()
    out = (src.replace("/*__ASSETS__*/{}", json.dumps(load_assets(), ensure_ascii=False))
              .replace("/*__PROMPTS__*/{}", json.dumps(load_prompts(), ensure_ascii=False)))
    assert "__ASSETS__" not in out and "__PROMPTS__" not in out
    header = f"// Card Scan v{version} — fichier généré par scripts/build_worker.py, ne pas modifier à la main.\n"
    os.makedirs(os.path.join(ROOT, "dist"), exist_ok=True)
    dest = os.path.join(ROOT, "dist", "worker.js")
    with open(dest, "w", encoding="utf-8") as f:
        f.write(header + out)
    print(f"✅ {os.path.relpath(dest, ROOT)} ({os.path.getsize(dest) // 1024} Ko, {len(load_assets())} fichiers embarqués)")


if __name__ == "__main__":
    main()
