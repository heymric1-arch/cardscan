# Mettre Card Scan en ligne (Cloudflare, gratuit)

Le fichier à installer est **`dist/worker.js`** : il contient toute l'app (page + serveur).
À faire **une seule fois**, de préférence sur un ordinateur (pour copier-coller le fichier).

## 1. Créer le Worker
1. Cloudflare → **Workers & Pages** → **Create** → **Create Worker** (modèle « Hello World »).
2. Nom : `cardscan` → **Deploy**.

## 2. Mettre le code de l'app
1. Sur la page du Worker : **Edit code**.
2. Dans l'éditeur, sélectionne tout le code existant et **supprime-le**.
3. Ouvre `worker.js` (Bloc-notes / TextEdit), **Ctrl+A** puis **Ctrl+C**, et colle-le dans l'éditeur.
4. **Deploy** (en haut à droite).

## 3. Ajouter tes secrets
Page du Worker → **Settings** → **Variables and Secrets** → **Add** :

| Type | Nom | Valeur |
|---|---|---|
| Secret | `ACCESS_CODE` | ton code d'accès personnel (8 caractères ou plus, pas ton mot de passe habituel) |
| Secret | `ANTHROPIC_API_KEY` | ta clé Claude `sk-ant-…` |

→ **Deploy** pour enregistrer.

## 4. Ouvrir l'app
- Adresse : `https://cardscan.<ton-sous-domaine>.workers.dev` (affichée sur la page du Worker, rubrique *Domains & Routes*).
- Entre ton **code d'accès** : chaque appareil le demande **une seule fois**.

## 5. Récupérer tes données (une fois)
1. Dans l'**ancienne** app (Termux) : Vault → 💾 Sauvegarde → **Enregistrer sur le tél**.
2. Dans la **nouvelle** : Vault → **⬆ Restaurer une sauvegarde** → choisis ce fichier.

## 6. L'installer comme une appli
Chrome → **⋮** → **Ajouter à l'écran d'accueil** (ou **Installer l'application**).

## Mettre à jour plus tard
Nouveau `worker.js` → **Edit code** → tout remplacer → **Deploy**. Rien d'autre à faire, tes données restent sur tes appareils.

## En cas de souci
- « ACCESS_CODE n'est pas configuré » → étape 3.
- L'IA dit « clé non configurée » → secret `ANTHROPIC_API_KEY` (étape 3).
- Autre chose → Vault → 🐞 Journal → **Copier**, et colle le texte dans la conversation.

La version Termux reste utilisable en secours (même code, même données si tu restaures une sauvegarde).
