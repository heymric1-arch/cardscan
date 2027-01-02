# Historique des versions

## 40 — Connexion
- Code d'accès : les espaces en trop (clavier du téléphone, secret copié-collé) sont ignorés ; plus de majuscule ni de correction automatiques ; bouton 👁 pour voir ce qu'on tape.

## 39 — Appli Android (APK) avec scanner natif
- Nouvelle appli Android (dossier android-app, construite par GitHub Actions et publiée dans les Releases) : l'interface vient du site en ligne, le scan de code-barres utilise le scanner Google ML Kit (caméra pleine qualité).
- Dans l'APK, « Scanner » ouvre directement le scanner natif ; sur le web rien ne change.
- ⚙️ Réglages : lien de téléchargement de l'APK.

## 38 — Scan code-barres plus net
- Caméra zoomée ×2 pour les dalles (bouton 1×/2×/3× en haut à gauche) : on tient le téléphone plus loin, l'autofocus reste net.
- Cadre en forme d'étiquette ; le détecteur lit la zone du cadre en pleine résolution, agrandie, et seulement les formats de code-barres utiles.
- Après 6 s sans lecture : conseil à l'écran (s'éloigner, toucher pour la mise au point, ou Capturer une photo haute qualité).

## 37 — Pop par nom visible
- La recherche de population PSA par nom et numéro n'est plus repliée : visible directement sur l'écran Scan (carte gradée PSA et carte brute).

## 36 — Interface simplifiée
- Scan : choix « Carte gradée / Carte brute » en haut, un gros bouton Scanner. Pour une dalle, le code-barres est lu tout seul dans la caméra (ou capture pour l'IA) ; le n° se tape juste dessous.
- Mode d'emploi en 3 étapes tant qu'aucune carte n'est ouverte ; la fiche (dalle, population, prix, ajout au Vault) n'apparaît qu'après un scan, avec « Terminé » pour enchaîner.
- Pop PSA par nom rangée dans un volet repliable.
- Nouvel onglet ⚙️ Réglages : sauvegarde, clé IA, prix selon l'état, état des sources et journal des erreurs (sortis du Vault, qui ne montre plus que ta collection).
- Barre du bas à 5 onglets avec icônes.

## 35 — Recherche PSA officielle
- « Pop » ouvre la recherche de psacard.com (liste des cartes avec leur numéro) au lieu du 1er résultat DuckDuckGo, qui pouvait ouvrir une autre carte (ex. Pikachu BW-P 229).
- Noms de séries alignés sur ceux de PSA (BW-P = Black & White Promo, S-P = S Promo), numéros sur 3 chiffres, « 101/109 » → 101.

## 34 — Lien PSA direct, sans IA
- « Pop » affiche tout de suite un lien qui ouvre la fiche PSA de la carte (1er résultat DuckDuckGo limité à psacard.com/spec) : gratuit, sans attente.
- Les chiffres dans l'app via l'IA deviennent optionnels (bouton ✨), avec une seule recherche web au lieu de trois.
- Erreur 429 de l'API Claude : message exact (limite par minute du compte) au lieu de « Service saturé ».

## 33 — Population PSA par nom de carte
- Onglet Scan (PSA et Loose) : tape un nom, une extension et un numéro, ex. « Eevee (SM-P 399) » → PSA 10, PSA 9, total gradé et lien vers la fiche PSA de la carte.
- Claude trouve la fiche PSA par recherche web (3 recherches max), puis la population vient de l'API officielle PSA (PSA_TOKEN). Sans jeton, les chiffres trouvés sur le web sont affichés avec leur source.
- Recherche gardée 30 jours et population 24 h : la même carte ne coûte pas deux fois.

## 32 — Beckett visible
- La gradation BGS s'affiche « Beckett » dans la liste (la recherche eBay garde « BGS »).

## 31 — Beckett
- BGS : le bouton « Fiche » ouvre la vérification officielle Beckett (au lieu d'une recherche Google) et copie le n° de série à coller. Beckett n'offre pas d'API publique : pas de pop automatique comme pour PSA.

## 30 — Fiche PSA dans l'app
- En tapant ou scannant un n° de certificat PSA (code-barres, photo de la dalle), l'app affiche la fiche officielle : note, population, pop plus haute, photos recto/verso de la dalle.
- Nom, note, langue, jeu et série sont remplis automatiquement (la note officielle fait foi ; un nom déjà saisi n'est pas remplacé).
- API publique PSA : jeton gratuit à mettre en secret PSA_TOKEN dans Cloudflare (ou variable PSA_TOKEN / fichier ~/.psa_token pour Termux). 100 recherches par jour : fiches gardées en cache 24 h et avec la carte.
- L'estimation PSA et l'historique des ventes ne sont pas fournis par l'API : le bouton « Fiche PSA » les ouvre sur psacard.com.

## 29 — Prix Cardmarket aberrants
- La tendance Cardmarket (via TCGdex) est écartée quand elle est très loin des moyennes 1/7/30 jours (ex. 0,02 € pour une carte à plusieurs dizaines d'euros) : la médiane des moyennes est utilisée.
- Quand les chiffres divergent trop, le prix est marqué « ⚠️ prix peu fiable » (à vérifier sur Cardmarket).

## 28 — Poor à 20 %
- Défaut de l'état Poor abaissé à 20 % du prix Near Mint (plus proche des annonces Cardmarket sur les cartes chères).
- Seuls les pourcentages modifiés à la main sont enregistrés : les futurs changements de défauts s'appliquent automatiquement.

## 27 — Prix selon l'état
- Les prix marché (Near Mint) sont ajustés selon l'état des cartes loose : MT/NM 100 %, EX 85 %, GD 70 %, LP 60 %, PL 45 %, PO 30 % par défaut, réglables dans Vault → Prix selon l'état.
- Vault, total, graphique, top cartes et ventes utilisent la valeur ajustée ; une valeur saisie à la main n'est jamais modifiée.

## 26 — IA plus robuste
- Lecture de la réponse IA tolérante (texte autour, ```json, guillemets typographiques, virgule en trop, réponse coupée) ; si un modèle répond mal, le suivant est essayé ; le texte brut est gardé dans le journal d'erreurs.
- Recherche par numéro : plan B par les séries de même taille si la recherche directe ne donne rien.

## 25 — Appareil photo du téléphone
- Bouton « 📷 Appareil photo du téléphone » dans la caméra : pleine résolution, autofocus et HDR natifs (meilleur pour l'IA).
- Option « Toujours ouvrir l'appareil photo du téléphone » (caméra ou Vault → IA Claude).
- Si Android recharge la page pendant la prise de vue, un message invite à reprendre la photo.

## 24 — Version en ligne (Cloudflare)
- `cloudflare/worker.src.js` : le serveur réécrit pour Cloudflare (mêmes routes, cache + copies de secours, IA, état des sources).
- `scripts/build_worker.py` → `dist/worker.js` : toute l'app en un fichier à coller dans Cloudflare.
- Code d'accès personnel (cookie sécurisé, une fois par appareil), bouton de déconnexion.
- App installable sur l'écran d'accueil (icône, plein écran) et ouverture hors ligne.
- Tests : `tests/test_worker.mjs` (7) + la suite navigateur relancée contre la version en ligne.
- Guide : `docs/CLOUDFLARE.md`.

## 23 — Fiabilité du code
- Code découpé par thème (`web/core.js`, `prices.js`, `recognition.js`, `scan.js`, `vault.js`, `backup.js`, `main.js`, + `library.js`, `portfolio.js`, `sales.js`), comportement inchangé.
- Tests automatiques : `tests/test_server.py` (14 tests, lançables dans Termux) et `tests/test_ui.py` (13 parcours complets dans un navigateur, sur ordinateur).
- Journal des erreurs (🐞 dans le Vault) avec bouton « Copier ».
- Bug corrigé : dans la bibliothèque, une réponse lente d'une ancienne vue pouvait écraser la vue affichée.

## 22 — Protection des sources externes
- Copies de secours des dernières réponses valides (TCGdex, optcgapi, tcgcsv, taux $→€).
- Un prix connu n'est jamais effacé ; variation ×20 ignorée et signalée.
- Panneau « 🩺 État des sources », test automatique quotidien, bandeau d'alerte.
- IA : remplacement automatique d'un modèle retiré.

## 21 — Rappel de sauvegarde
- Bandeau de rappel, fréquence réglable, envoi de la sauvegarde (Drive, mail…).

## 20 — Ventes
- Vendre par scan, par recherche ou depuis le Vault ; quantité vendue ; annulation.
- Chiffre d'affaires, bénéfice, marge, CA mois par mois.

## 19 — Scellé dans la bibliothèque
- Catalogue TCGplayer (via tcgcsv) : Pokémon EN/JP, One Piece, Riftbound, avec prix.

## 18 — Recherches eBay / Cardmarket du scellé
- Mots-clés courts pour eBay, noms anglais pour Cardmarket, liens dans le Vault.

## 17 — Scan IA du scellé et dates
- Plusieurs produits scellés reconnus sur une photo ; date d'achat et date d'ajout.

## 16 — Portfolio
- Graphique d'évolution (7J → MAX), cartes les plus chères, inventaires, scellé manuel.

## 15 — Bibliothèque et mastersets
- Séries / extensions / cartes FR, EN, JP (Pokémon) et One Piece ; progression par set.

## 14 — Dalle depuis la galerie
## 13 — Photo de dalle lue par l'IA
## 12 — Prix Cardmarket, choix de version, valeur du Vault
## 11 — App découpée en plusieurs fichiers, installation par zip et `cardscan-maj`
