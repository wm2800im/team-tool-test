# Raccordement du retour arrière — PR de workflow à revoir

Cette proposition raccorde le vérificateur hors ligne au workflow TEST. **Elle doit rester en revue manuelle et ne doit pas être fusionnée automatiquement.** La fusion éventuelle ne vaut pas autorisation de lancer publish ou rollback. Les protections, IAM et restauration réelle restent des prérequis distincts.

## Flux proposé

1. La préparation produit un paquet avec règles candidates, modules de vérification, CLI et empreintes de ces fichiers. Aucun secret ni accès Google dans les jobs de PR.
2. Chaque sauvegarde créée par un lancement autorisé reçoit une référence JSON après son téléversement. Elle contient dépôt, lancement/tentative, commit, identifiant/nom/digest de l’artefact et empreinte indépendante de SHA256SUMS. Cette référence est conservée dans le résumé du lancement, hors de l’archive chiffrée.
3. Pour rollback, l’opérateur fournit expected_ruleset, rollback_ruleset et le JSON rollback_reference copié depuis le lancement approuvé. Les archives antérieures sans référence contrôlée ne sont pas automatiquement admises comme sûres.
4. Avant toute authentification Google, la CLI vérifie le format de la référence. Des GET sur le seul dépôt GitHub TEST relisent la tentative source et l’artefact : même workflow, dépôt, branche main et commit, lancement manuel terminé avec succès, identifiant et digest exacts, artefact non expiré. Un fork, une PR ou un lancement échoué est refusé.
5. Le téléchargement est limité à cet identifiant d’artefact et à ce dépôt/lancement. Le déchiffrement utilise la clé de sauvegarde existante. tar écrit uniquement les trois fichiers fixes sur stdout vers des chemins contrôlés, avec une borne de 2 Mio par fichier ; aucun chemin d’archive n’est extrait sur le système de fichiers.
6. La preuve locale de la sauvegarde est contrôlée avant l’authentification Google. Cette première passe ne prétend pas avoir lu la release actuelle.
7. Le flux protégé sauvegarde l’état courant avant toute mutation. Pour rollback, il relit ensuite la source cible et la release actuelle TEST, puis exécute de nouveau le vérificateur de provenance avec ces instantanés. La cible du PATCH provient exclusivement du plan vérifié, sans repli vers une cible non contrôlée.

La seule permission GitHub supplémentaire proposée est actions:read, dans le job release, pour lire les métadonnées et télécharger une sauvegarde antérieure. Aucun changement de fournisseur OIDC, de rôle Google, de règles Firestore ou de données n’est inclus.

## Référence et approbation

La référence doit provenir d’un lancement dont le commit et les approbations ont été examinés. La vérification des métadonnées lie cette référence à l’artefact GitHub ; elle ne prouve pas qu’un humain a approuvé ce code ou ce lancement. main et l’environnement de publication doivent donc être effectivement protégés avant toute opération réelle.

Un lancement source échoué ou encore en cours est refusé, même si une sauvegarde y existe : sa récupération éventuelle relève d’une procédure d’incident examinée séparément. Le contrôle n’autorise pas à recomposer une référence uniquement depuis une archive non approuvée.

Les modules et la CLI ne font aucun appel réseau. Les seuls appels ajoutés au workflow sont des lectures GitHub et les lectures Google TEST nécessaires à la preuve, à l’intérieur du job manuel protégé. Les tâches planifiées n’exécutent pas ce job.

## Validation et limites

- Tests de format, périmètre, fork/PR/échec, tentative, identité et substitution d’artefact/digest.
- Tests CLI hors réseau sur fichiers fictifs, erreurs génériques, absence de contenu privé en sortie et conservation des entrées.
- Essai du format tar sur données fictives, lecture stdout des seuls fichiers fixes.
- Contrôles des garde-fous du workflow, de l’ordre des vérifications et de la provenance de la cible du PATCH.
- Validation syntaxique YAML locale. Le contrôle Bash -n est obligatoire dans les tests CI Linux ; il est explicitement ignoré sur le poste Windows sans Bash.
- Sur la PR, le job release doit rester ignoré. Ce statut ne prouve aucune publication, approbation humaine, authentification Google ou restauration réelle.

Le GET puis PATCH restent non atomiques vis-à-vis d’un écrivain externe. La clé, l’archive réelle, les autorisations et le téléchargement d’une sauvegarde réelle ne sont pas testés ici. L’absence de migration, de publication et d’activation pendant la préparation est impérative.

## Sources de format vérifiées

Le téléchargement d’artefacts d’un autre lancement utilise les entrées github-token, repository et run-id ; artifact-ids permet de sélectionner un identifiant précis. [Documentation download-artifact v4](https://github.com/actions/download-artifact/blob/v4/README.md).

L’action de téléversement fournit l’identifiant et le digest de l’artefact ; la référence les conserve après l’upload. [Documentation upload-artifact v4](https://github.com/actions/upload-artifact/blob/v4/README.md).

Les champs de métadonnées contrôlés sont ceux des endpoints officiels des [artefacts](https://docs.github.com/en/rest/actions/artifacts#get-an-artifact) et des [tentatives de workflow](https://docs.github.com/en/rest/actions/workflow-runs#get-a-workflow-run-attempt). Leur forme a aussi été examinée en lecture seule sur un lancement de préparation TEST existant, sans télécharger sa sauvegarde ni accéder à Firebase.
