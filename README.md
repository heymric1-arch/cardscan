# Card Scan

> **Version en ligne (sans Termux)** : voir [docs/CLOUDFLARE.md](docs/CLOUDFLARE.md) — fichier à installer : `dist/worker.js`.

App perso pour cartes à collectionner (Pokémon, One Piece, Riftbound…) :
scan des slabs gradés (PSA, CGC, BGS, PCA…), reconnaissance des cartes loose par IA,
liens ventes réussies eBay / Cardmarket, Vault de collection avec photos.

Elle tourne sur le téléphone avec **Termux** et s'ouvre dans **Chrome** (`http://localhost:8000`).

## Installation (une seule fois)

Partager `cardscan.zip` à Termux, puis :

```bash
pkg install -y unzip python
unzip -o ~/downloads/cardscan.zip -d ~ && rm ~/downloads/cardscan*.zip
bash ~/cardscan/scripts/install-termux.sh
source ~/.bashrc
```

(Avec GitHub : `git clone https://github.com/heymric1-arch/cardscan ~/cardscan` à la place du zip.)

## Utilisation

| Commande | Effet |
|---|---|
| `cardscan` | lance l'app |
| `cardscan-maj` | installe le dernier zip partagé à Termux (ou `git pull`) puis lance l'app |

Ou avec le widget **Termux:Widget** → `Card-Scan`.

## Structure

```
server.py              serveur local, relais des sources (TCGdex, optcgapi, tcgcsv, Claude), copies de secours
web/index.html         page de l'app            web/style.css   design
web/core.js            outils, gradations, base locale, journal des erreurs
web/prices.js          prix                     web/recognition.js  lecture gratuite + IA
web/scan.js            écran de scan, caméra    web/vault.js        Vault
web/backup.js          sauvegarde               web/library.js      bibliothèque
web/portfolio.js       graphique, inventaires, scellé, état des sources
web/sales.js           ventes                   web/main.js         onglets et démarrage
tests/                 tests automatiques
scripts/               installation Termux et widget
```

## Tests

```bash
python -m unittest discover -s tests -p "test_server.py"     # serveur (marche aussi dans Termux)
pip install pytest playwright && playwright install chromium
pytest tests/test_ui.py -q                                    # parcours complets (sur ordinateur)
node --test tests/test_worker.mjs                             # version en ligne
CARDSCAN_TARGET=worker pytest tests/test_ui.py -q             # parcours complets sur la version en ligne
```

## Données

- Cartes, photos, historique : stockés dans **Chrome** (IndexedDB) → pense à **Exporter** depuis le Vault.
- Clé API Claude : `~/.anthropic_key` sur le téléphone, **jamais** dans ce dépôt.
