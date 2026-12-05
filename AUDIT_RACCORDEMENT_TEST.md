# Audit du raccordement TEST — 5 décembre 2026

## Conclusion et périmètre

La préparation sur émulateur est vérifiée ; la mise en service réelle reste bloquée. **main n’est pas protégé selon l’API GitHub consultée.** Le ruleset actif connu protège une autre branche. Les règles candidates, IAM, publication et activation ne sont pas modifiés par cet audit.

Audit en lecture seule du dépôt `wm2800im/team-tool-test`, au commit `262e92b0169c2a44a51383878351d4dc688c17be`. Preuves techniques minimisées dans [le relevé JSON](audit-evidence/github-test-2026-12-05.json). Aucun accès Firebase réel, aucun lancement de workflow manuel, aucun accès PROD et aucune modification de paramètre GitHub.

## Constats GitHub

| Contrôle | Résultat observé | Conséquence |
| --- | --- | --- |
| [Branche main](https://api.github.com/repos/wm2800im/team-tool-test/branches/main) | protected=false ; contrôles obligatoires exposés vides | Les validations suivies par l’agent ne sont pas imposées par cette protection serveur |
| [Ruleset 27311218](https://github.com/wm2800im/team-tool-test/rules/27311218) | Actif, mais uniquement refs/heads/relais-test/recette-integration | Il ne protège pas main |
| Détail main/protection | HTTP 403, Resource not accessible by integration | Le connecteur ne possède pas le droit d’administration nécessaire pour lire ce détail ; aucun contournement |
| Environnement firebase-test-rules | Endpoint hors des capacités du connecteur | Réviseurs, prévention de l’auto-approbation et restrictions de déploiement non vérifiés ; leur absence n’est pas affirmée |
| Workflow firebase-test-deploy.yml | Actif ; source blob 2bd8a246502379c463a20c460218f62c929745ec | Actif ne signifie pas autorisé à publier |
| Dernière PR de code #52 | tests, rules, candidate et préparation réussis ; release ignoré | Le job ignoré n’est ni une publication ni une preuve d’approbation humaine |

Les contrôles de main au SHA audité sont réussis. Le fait que l’agent ait attendu les contrôles et fourni le SHA attendu lors des fusions est une discipline d’exécution ; cela ne remplace pas une protection GitHub.

## Proposition concrète de protection de main — non appliquée

À valider puis appliquer avec un accès administrateur autorisé, uniquement sur ce dépôt TEST :

- cibler exactement `refs/heads/main`, sans modifier le ruleset de recette existant ;
- imposer une pull request et les contrôles `tests`, `rules`, `candidate`, issus de GitHub Actions (application 15368), avec branche à jour ;
- interdire suppression et push non fast-forward de main, sans dérogation générale pour l’exécutant ;
- conserver zéro approbation humaine obligatoire pour les PR ordinaires afin de préserver l’autonomie autorisée ; les changements de workflow, IAM et règles restent soumis à une revue séparée et ne sont pas fusionnés automatiquement par l’agent ;
- vérifier après application le ruleset effectif et un essai négatif prouvant qu’un contrôle absent ou échoué bloque une PR TEST, sans envoyer de changement sensible.

Cette proposition minimale n’impose pas à elle seule une revue humaine par chemin de fichier. Un mécanisme de revue sensible imposé par GitHub et une identité de réviseur distincte restent à définir si cette garantie doit être assurée côté serveur. Les paramètres de l’environnement de publication doivent séparément imposer une approbation humaine et une restriction à main ; un simple nom environment dans YAML ne le prouve pas.

La présente PR documentaire n’applique aucune de ces règles. Le connecteur courant ne permet pas de réaliser cette administration. La modification effective des protections exige un accord distinct et un accès ou une intervention administrateur ; aucune élévation de droits n’est réalisée automatiquement.

## Audit statique du workflow de règles

Garde-fous présents dans [firebase-test-deploy.yml](.github/workflows/firebase-test-deploy.yml) :

- dépôt fixé à 1356239565, branche main et lancement workflow_dispatch pour release ;
- opération plan par défaut, variable FIREBASE_TEST_RELEASE_APPROVED_ENVIRONMENT_READY exigée pour release, environnement firebase-test-rules nommé ;
- dépendance aux tests application/règles et au plan ; paquet SHA-256 et commit vérifiés ;
- cible API limitée à team-tool-test-data ; authentification fédérée et fournisseur de publication paramétré séparément ;
- règles actives sauvegardées, chiffrées, redéchiffrées et vérifiées, puis artefact téléversé avant toute modification ;
- ruleset attendu relu avant PATCH, puis release relue après modification.

Lacunes démontrables avant une publication ou un retour arrière réel :

1. **Provenance du retour arrière non vérifiée.** rollback_ruleset est contrôlé par format, existence et nom. Le workflow ne télécharge pas une archive antérieure pour vérifier que sa source correspond à cette cible. La sauvegarde créée pendant ce lancement protège l’état courant, sans prouver que le ruleset demandé est celui de l’ancien état sauvegardé.
2. **Lecture puis écriture distinctes.** Le GET du ruleset attendu puis le PATCH ne portent pas de précondition atomique dans le code. La concurrence du workflow sérialise ses propres lancements, sans exclure un écrivain externe entre ces requêtes. Il faut définir et vérifier le contrôle des autres écrivains avant d’affirmer que le retour arrière est sûr.
3. **Protections effectives non prouvées.** Réviseurs de l’environnement, valeurs de variables, fournisseur de publication et permissions IAM réelles ne sont pas validés par cet audit. Aucun succès de CI ne remplace ces preuves.
4. **Restauration Firestore non prouvée.** La recette de sauvegarde des règles et les 3 377 documents fictifs sur émulateur ne prouvent pas la restauration d’une sauvegarde complète de la base réelle.

Revue statique indépendante : version du workflow confirmée identique à main ; les deux premières lacunes ont été vérifiées séparément. Aucun essai de publication n’a été réalisé.

## Raccordement des notifications et suite autorisée

Le workflow examiné publie des règles ; il ne déploie ni processeur de notifications, ni déclencheur, ni raccordement Messaging. La [recette SDK sur émulateur](NOTIFICATION_RECONCILIATION.md) ne valide pas l’interface navigateur ni la livraison réelle.

Le runner historique initialise Firebase Admin et Messaging depuis FIREBASE_SERVICE_ACCOUNT_JSON et conserve une URL historique par défaut. Ne pas le réutiliser comme entrée du nouveau service TEST sans contrôle explicite du projet, routage par équipe et séparation d’identité. Il n’est ni exécuté ni modifié ici.

Le [vérificateur de provenance hors ligne](PHASE4_ROLLBACK_PROVENANCE.md) est préparé et testé. Il relie la cible aux fichiers sauvegardés et à une empreinte indépendante fournie par l’appelant ; il n’est pas raccordé au workflow, dont la lacune reste ouverte. Prochaine tâche prête : préparer ce raccordement dans une PR de workflow distincte avec contrôle de la référence d’artefact. Toute correction ultérieure du workflow doit passer par une PR distincte laissée en revue manuelle. Les simulations et corrections ordinaires peuvent continuer pendant que les protections administratives restent à valider.

La référence à une autorisation historique dans ACTIVATION_TEST_GATES.md ne vaut pas autorisation pour les opérations présentes. Toute publication, activation, modification d’accès ou opération sur données réelles nécessite l’accord séparé prévu par les consignes actuelles.
