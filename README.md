# Card Scan

App perso pour cartes à collectionner (Pokémon, One Piece, Riftbound…) :
scan des slabs gradés (PSA, CGC, BGS, PCA…), reconnaissance des cartes loose par IA,
liens ventes réussies eBay / Cardmarket, Vault de collection avec photos.

Elle tourne sur le téléphone avec **Termux** et s'ouvre dans **Chrome** (`http://localhost:8000`).

## Installation (une seule fois)

```bash
pkg install -y git python
git clone https://github.com/heymric1-arch/cardscan ~/cardscan
bash ~/cardscan/scripts/install-termux.sh
source ~/.bashrc
```

## Utilisation

| Commande | Effet |
|---|---|
| `cardscan` | lance l'app |
| `cardscan-maj` | récupère la dernière version (`git pull`) puis lance l'app |

Ou avec le widget **Termux:Widget** → `Card-Scan`.

## Structure

```
server.py        serveur local + relais API (PSA, TCGdex, optcgapi, Claude)
web/index.html   page de l'app
web/style.css    design
web/app.js       logique (scan, reconnaissance, historique, Vault)
scripts/         installation Termux et widget
```

## Données

- Cartes, photos, historique : stockés dans **Chrome** (IndexedDB) → pense à **Exporter** depuis le Vault.
- Clé API Claude : `~/.anthropic_key` sur le téléphone, **jamais** dans ce dépôt.
