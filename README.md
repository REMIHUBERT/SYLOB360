# Espace client

Démonstration d'un espace client relié à un ERP : commandes, factures, chiffrages. L'ERP est simulé pour l'instant. Hébergé sur Cloudflare Workers, avec une base D1.

## Versions
- Chaque évolution est préparée dans une branche, puis proposée dans une demande de fusion (pull request).
- La fusion dans `main` met la nouvelle version en ligne.
- Le numéro de version est dans `package.json` et s'affiche dans le volet ERP. Les changements sont listés dans [CHANGELOG.md](CHANGELOG.md).
- Retour arrière : dans Cloudflare, ouvrir l'application, **Deployments**, et remettre la version précédente.

## Réglages dans Cloudflare
| Nom | Rôle |
|---|---|
| `MOT_DE_PASSE` | Secret obligatoire, 10 caractères au moins. Code des présentateurs, volet ERP compris. |
| `CODE_CLIENT` | Secret facultatif, 6 caractères au moins. Accès invité, espace client seul. |
| `SYLOB_…` | Secrets de la liaison Sylob, listés en tête de `src/erp-sylob.js`. Les codes de requête et d'action peuvent aussi se choisir dans l'onglet Liaison. |

Les saisir dans **Settings**, **Variables and Secrets**, avec le type **Secret**. Les variables de la section **Builds** ne servent qu'à la mise en ligne : l'application ne les voit pas.

Aucun code d'accès ni clé d'API ne doit figurer dans ce dépôt.

Relier le dépôt : **Workers & Pages**, **Create application**, **GitHub**. Nom `espace-client`, commande de build `npm test`, commande de déploiement `npx wrangler deploy`. Si un test échoue, rien n'est mis en ligne.

Si l'application existe déjà dans Cloudflare : **Settings**, **Builds**, **Connect**, avec la branche de production `main` et les mêmes commandes. Relier le dépôt ne lance pas de mise en ligne : c'est l'envoi suivant sur `main` qui la déclenche.

## Code
- `src/erp-fictif.js` : connecteur ERP, à remplacer par le vrai.
- `src/erp-sylob.js` : lecture de Sylob (test de liaison, commandes, livraisons, factures) commentaire d'une commande, téléchargement et dépôt de documents. Le classement des états est dans `REGLES_ETAT`.
- `src/serveur.js` : accès et routes.
- `src/app.*` : écrans.
- `npm test` vérifie le parcours. `npm run dev` lance l'application en local, avec `MOT_DE_PASSE=...` dans un fichier `.dev.vars`.
