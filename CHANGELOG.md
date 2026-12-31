# Versions

## 2.1.0
- Les requêtes et les actions Sylob se choisissent dans l'onglet Liaison, sans passer par Cloudflare. Chaque code est essayé avant d'être enregistré. Les secrets Cloudflare existants restent valables tant qu'aucun choix ne les remplace.
- Deux requêtes « catalogue » facultatives remplissent les listes de choix.
- L'adresse, l'identifiant et le secret de Sylob restent dans Cloudflare.

## 2.0.3
- Dépôt d'un document : les accents et caractères spéciaux sont retirés du nom envoyé, car Sylob refusait le fichier (code 500). Le contenu ne change pas.
- Documents de livraison : l'identifiant du bon est reconnu même si le nom de sa colonne cite aussi le client ou la commande. L'onglet Liaison montre les colonnes reconnues et un exemple de document sans pièce.

## 2.0.2
- Les documents se téléchargent en bout de ligne dans les trois listes : la colonne « Documents » des factures et des livraisons existe aussi pour les commandes. Sur écran étroit, ils passent sous la commande.
- Quand Sylob refuse un téléchargement ou un dépôt, le présentateur voit la réponse complète de Sylob et les identifiants envoyés. Le client garde un message simple.
- Si le téléchargement direct échoue, un second essai demande le même fichier en base64, l'autre voie de la documentation Sylob.

## 2.0.1
- Téléchargement d'un document : l'appel à Sylob accepte tous les formats de fichier. Sylob le refusait avec le code 406, car il n'acceptait que du JSON.

## 2.0.0
- Documents Sylob des commandes, livraisons et factures (`SYLOB_REQUETE_DOCUMENTS`), dans le détail d'une commande et dans les onglets Livraisons et Factures. Le lien est reconnu par la valeur des identifiants.
- Téléchargement d'un document (`SYLOB_ACTION_TELECHARGER`), seulement s'il est affiché dans l'espace client.
- Dépôt de documents sur une commande (`SYLOB_ACTION_TELEVERSER`) : 10 Mo au plus, types courants. Le numéro de commande est ajouté devant le nom, car Sylob refuse deux documents du même nom.
- L'onglet Liaison vérifie la requête et les deux actions, et montre les derniers dépôts.

## 1.9.0
- Commentaire visible et modifiable depuis la liste des commandes : une colonne sur grand écran, un bouton et une ligne sous la commande sur écran étroit.
- La recherche trouve aussi un mot du commentaire, et la liste peut être triée par commentaire.

## 1.8.0
- Commentaire général de la commande affiché dans son détail, si la requête des commandes donne la colonne `CommentaireGeneral`.
- Première écriture dans Sylob : le client peut modifier ce commentaire tant que la commande n'est pas livrée. Désactivé tant que le secret `SYLOB_ACTION_COMMENTAIRE` n'est pas ajouté.
- Le commentaire est relu dans Sylob juste avant l'écriture : un texte changé entre-temps n'est pas écrasé sans prévenir. L'ancien texte, le nouveau et la date sont gardés dans l'application.
- L'onglet Liaison vérifie l'action et montre les dernières modifications, sans rien écrire.

## 1.7.0
- Commandes, livraisons et factures triées de la plus récente à la plus ancienne. Un clic sur un titre de colonne change le tri ; sur téléphone, une liste de choix.
- Date de création des commandes affichée. Les 200 commandes gardées sont les plus récentes par date de création, et non par numéro.
- Un message signale une requête de commandes trop longue pour être lue en entier.

## 1.6.0
- Onglet Livraisons : la liste des bons de livraison Sylob, avec leurs commandes, articles et factures.
- Recherche dans les livraisons et les factures, et liens entre commande, bon et facture.

## 1.5.0
- Factures Sylob (`SYLOB_REQUETE_FACTURES`), reliées aux livraisons par l'identifiant de ligne de livraison : onglet Factures, avec l'état du règlement.
- Dans le détail d'une commande, chaque livraison dit si elle est facturée, sur quelle facture, et si elle est réglée.
- Une ligne entièrement livrée dont toutes les livraisons sont facturées passe à « Facturée ».

## 1.4.0
- Livraisons partielles, y compris à la ligne : nouveau secret facultatif `SYLOB_REQUETE_LIVRAISONS`, relié aux commandes par `IdentifiantInterneLigne`.
- Nouveau statut « Livrée en partie », avec la quantité livrée, le reste et chaque livraison dans le détail de la commande.
- L'onglet Liaison teste aussi cette requête et dit quelles colonnes sont utilisées.

## 1.3.0
- Liste des commandes condensée, une ligne par commande, avec un statut coloré au bout. Même statut au bout de chaque ligne d'article.
- Compteurs colorés par statut, qui filtrent la liste d'un clic.
- Logo et charte graphique Sylob Forterro. Le thème sombre est retiré.

## 1.2.2
- Lecture du format réel de Sylob, où chaque ligne est dans un bloc `ligneResultatWS`.
- L'étape d'une commande peut venir de trois colonnes : `EtatProduction` (Vrai : terminée), `EtatLivraison` et `EtatFacturation`. Une commande revue (`RevueCommande`) est « En production », sauf si la requête donne une colonne `ProductionLancee`, qui est alors prioritaire. `LigneCommande` est accepté pour `NumeroLigne`.

## 1.2.1
- Les espaces collés par erreur autour des réglages Sylob sont ignorés.
- En cas de refus, le test de liaison dit lequel des deux services refuse, MyForterro ou Sylob, et pourquoi.

## 1.2.0
- Affichage des commandes Sylob, en lecture seule, avec retour possible aux données fictives (volet ERP, onglet Liaison).
- Sylob est relu au plus toutes les 10 secondes. S'il ne répond pas, les dernières commandes lues restent affichées.
- La requête des factures devient facultative.

## 1.1.2
- Le test de liaison liste les réglages Sylob que l'application voit, sans leur valeur.
- Les variables saisies dans Cloudflare sont conservées à chaque mise en ligne.

## 1.1.1
- Numéro de version affiché sur la page de connexion.

## 1.1.0
- Test de liaison avec Sylob dans le volet ERP, en lecture seule : connexion, requêtes des commandes et des factures, colonnes reçues.
- Les écrans utilisent toujours les données fictives.

## 1.0.0
- Espace client avec données fictives : commandes, factures, chiffrages, dépôt de documents (nom du fichier seulement).
- Volet ERP simulé, synchronisé entre appareils.
- Code d'accès unique, accès invité facultatif.
