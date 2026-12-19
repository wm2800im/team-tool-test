# Provenance du retour arrière des règles TEST — vérification hors ligne

## Fonction préparée

`verifyRulesRollbackProvenance`, dans `phase4-rules-release.mjs`, analyse des valeurs déjà fournies par l’appelant. Elle n’importe aucun client réseau, ne lit aucun secret et ne publie rien. Son raccordement est proposé dans une [PR de workflow séparée](PHASE4_WORKFLOW_ROLLBACK_REVIEW.md), laissée non fusionnée en revue manuelle.

Entrées :

| Paramètre | Contenu attendu |
| --- | --- |
| releaseBytes | Octets exacts du release.json déchiffré |
| rulesetBytes | Octets exacts du ruleset.json déchiffré |
| checksumsBytes | Octets exacts de SHA256SUMS, avec les deux fichiers fixes |
| expectedChecksumsSha256 | Empreinte de SHA256SUMS provenant d’une référence indépendante et de confiance |
| rollbackRuleset | Nom complet de la cible demandée, uniquement projects/team-tool-test-data/rulesets/... |
| targetRuleset | Réponse de lecture de cette cible déjà obtenue par un appelant autorisé, ou fixture en simulation |
| current | Instantané de la release courante fourni à l’appelant |
| deployedRuleset | Ruleset courant explicitement attendu |

Les octets peuvent être des chaînes UTF-8 ou des Buffers Node. Les lignes SHA256SUMS doivent référencer exactement release.json et ruleset.json, sans doublon ni chemin alternatif.

## Contrôles effectués

1. Vérifier l’empreinte indépendante de SHA256SUMS, puis les empreintes exactes des deux fichiers.
2. Lire les deux JSON et vérifier que la sauvegarde décrit la release Firestore du seul projet TEST, avec son ruleset actif et une source non vide.
3. Exiger que la cible demandée soit exactement le ruleset de cette release sauvegardée ; l’existence d’un autre ruleset de même contenu ne suffit pas.
4. Comparer les noms et contenus des fichiers source de la cible à ceux sauvegardés, indépendamment de l’ordre des fichiers et des métadonnées REST. Refuser les noms dupliqués ou vides.
5. Vérifier que l’instantané courant correspond au ruleset explicitement attendu et diffère de la cible historique.

Le retour contient uniquement `plan` (nom de release et ruleset visé), `checksumsSha256` et `sourceSha256`. Aucun contenu de règles n’est recopié dans le retour ou les erreurs contrôlées. La fonction ne réalise pas le PATCH proposé.

## Référence indépendante et limites

**Ne pas calculer expectedChecksumsSha256 depuis la seule archive à contrôler juste avant l’appel.** Cela annulerait sa valeur de référence. L’empreinte attendue doit être conservée au moment de la sauvegarde dans un enregistrement de confiance distinct, avec l’identité du dépôt, du workflow, du commit et de l’artefact à vérifier. Le choix et l’authentification de cet enregistrement restent à intégrer puis à revoir séparément.

Ce module vérifie la cohérence avec la référence fournie ; il n’authentifie pas l’auteur de cette référence. Il ne déchiffre pas l’archive, ne prouve pas sa conservation ni la restauration Firestore complète et ne démontre aucun droit IAM réel.

L’instantané current ne garantit pas une opération atomique ultérieure. Le risque d’un écrivain externe entre GET et PATCH, décrit dans [l’audit](AUDIT_RACCORDEMENT_TEST.md), reste à traiter. Les approbations humaines, la protection de main et le contrôle de l’environnement GitHub restent également nécessaires avant mise en service.

## Validation et intégration future

Les essais hors ligne couvrent la référence correcte, la corruption, le remplacement du manifeste, un autre projet, un ruleset existant de même contenu mais d’un autre nom, une source modifiée ou renommée, les doublons, l’ordre des fichiers, la dérive de release et les JSON illisibles.

La PR distincte de raccordement avec référence d’artefact contrôlée est préparée et reste en revue manuelle. Ni sa préparation ni les tests n’autorisent publication, retour arrière réel ou modification d’accès.
