# Rapprochement des notifications au résultat incertain

## Périmètre et état de préparation

Procédure préparée pour le futur service privilégié TEST. Le processeur reste sans raccordement au runner, à l’application et à Firebase Messaging. Ce document n’autorise aucun accès Firebase réel, aucune modification de données, de droits ou de règles. Les tâches planifiées exécutent uniquement les simulations et les tests sur `demo-teamtool-multiteam`.

La recette de base est fusionnée en [PR #47](https://github.com/wm2800im/team-tool-test/pull/47). La recette du journal par lot complète ce socle ; sa preuve est liée à la PR et au SHA des contrôles GitHub.

## Décisions conservatoires

| État observé | Interprétation | Suite autorisée dans le futur service |
| --- | --- | --- |
| pending | Aucune prise en charge active selon le journal | Prise en charge transactionnelle normale |
| processing | Exécution encore active ou arrêt sans résultat final connu | Bloquer tout nouvel envoi ; vérifier l’exécutant avant toute résolution |
| needs_review | Au moins un appel transport a pu partir et son résultat est incertain | Bloquer tout nouvel envoi ; rapprocher les éléments de preuve |
| sent | Le processeur a enregistré les accusés de tous les lots, ou zéro destinataire | Lecture seule ; aucun renvoi automatique |

Le vieillissement d’une demande ne prouve pas l’absence d’envoi. Aucun délai, bail expiré, redémarrage ou absence de notification sur un téléphone ne doit remettre automatiquement processing ou needs_review à pending. Un appel de transport résolu sans accusé individuel reste incertain. Un accusé positif indique une acceptation par le transport ; il ne prouve pas la réception ou la lecture sur le téléphone.

## Procédure de rapprochement à implémenter avant raccordement réel

1. Identifier exactement projet TEST, équipe, demande, attemptId, statut et version Firestore (updateTime). Consigner le SHA de l’exécutant. Ne pas copier de jeton push, de secret ou de contenu privé dans GitHub ou dans les rapports.
2. Confirmer l’arrêt de l’exécution concernée et l’absence de transport encore en cours. Un journal ancien ne suffit pas. Si l’arrêt ne peut pas être prouvé, conserver l’état bloquant. Il n’existe actuellement aucun mécanisme de clôture sûr pendant qu’un exécutant continue ses appels.
3. Examiner les accusés et le journal correspondant à cette même tentative. Les nombres confirmedRecipientCount, uncertainRecipientCount et remainingRecipientCount servent au diagnostic. Ils ne constituent pas une liste des destinataires ni une preuve exhaustive d’acceptation.
4. Si les preuves sont absentes ou contradictoires, conserver l’incertitude et interdire la reprise. Un échec individuel au sein d’un lot peut coexister avec des acceptations dans ce même lot.
5. Pour une clôture future, enregistrer une décision explicite et sa justification sans déclencher le transport. Le journal d’audit devra conserver équipe, demande, tentative, version examinée, acteur habilité, date, référence de preuve et résultat. Une clôture sans renvoi peut admettre une notification manquée ; elle ne doit pas être présentée comme une livraison réussie.
6. Toute écriture de résolution future doit vérifier transactionnellement la tentative, le statut et la version examinés, puis refuser une demande qui a changé. Elle doit conserver le journal antérieur et être idempotente. Aucun outil de résolution ni nouvel état de clôture n’est implémenté par cette procédure.
7. Si une nouvelle notification reste nécessaire, la traiter comme une nouvelle décision métier avec risque explicite de doublon. Ne pas dupliquer automatiquement l’ancienne demande ni calculer un suffixe à partir du seul nombre de destinataires confirmés.

Une opération réelle de rapprochement sort du périmètre des tâches planifiées actuelles. Sa mise en service exigera des droits séparés, un audit de sécurité et une autorisation appropriée ; les décisions techniques et les essais isolés peuvent continuer sans intervention du directeur.

## Limites constatées et prochaine réalisation

Le processeur conserve désormais une intention durable avant chaque appel transport, sous `teams/{teamId}/notificationRequests/{requestId}/attempts/{attemptId}/batches/{index}`. Le manifeste conserve les empreintes SHA-256 des destinataires dans l’ordre du lot, une empreinte liée à l’équipe, la demande, la tentative, l’index et le contenu du message. Les jetons et le contenu du message ne sont pas recopiés dans le journal. Le lot reste prepared si le résultat est perdu ; un accusé complet devient acknowledged, un résultat partiel partial et une réponse invalide invalid_ack. Les réponses conservées contiennent seulement l’acceptation et, si fourni, l’empreinte du messageId. Les erreurs brutes ne sont jamais conservées.

Les horodatages natifs createTime/updateTime des documents permettent d’examiner l’ordre des écritures. Les empreintes restent des identifiants pseudonymes à protéger ; elles ne rendent pas le journal public. Les clients applicatifs ne peuvent ni lire, ni lister, ni modifier ces journaux selon les règles candidates testées. Un accusé écrit puis sa réponse perdue peut coexister avec un statut parent needs_review : le journal doit être examiné, jamais remis automatiquement en attente.

Après un arrêt brutal avec une intention seule, les destinataires acceptés restent inconnus. Le manifeste ne permet pas de retrouver un jeton supprimé ni de garantir une livraison exactement une fois. Les empreintes ne sont pas une signature contre un service privilégié malveillant.

Le rapport hors ligne `notification-reconciliation-report.mjs` vérifie maintenant les empreintes, les chemins de tentative, les schémas et les compteurs d’accusés, sans renvoi ni écriture de résolution. La recette complète relie désormais une demande créée par un client Firestore autorisé sur émulateur au transport fictif, puis à ce rapport. Elle vérifie aussi le refus d’un membre ordinaire et d’une équipe étrangère, la confidentialité des journaux, le refus de remise en attente par le client et l’absence de renvoi après un résultat incertain. Les demandes de l’autre équipe et de l’ancien chemin racine restent intactes. Il s’agit d’un parcours SDK sur émulateur ; l’interface navigateur et la livraison réelle ne sont pas validées par cet essai. Ensuite vérifier l’identité du futur service, ses droits sur les journaux et la conservation des preuves avant tout raccordement réel. Les tests injectent les pannes avant intention, après acceptation mais avant écriture de l’accusé et après écriture avec réponse perdue ; tous les résultats inconnus restent bloqués.

## Critères vérifiés sur émulateur

- Deux exécutants concurrents ne transportent pas deux fois la même demande.
- Une panne avant transport remet pending et permet une reprise sûre.
- Sur 501 destinataires, le premier lot de 500 accepté puis le second résultat perdu conserve 500 confirmés, 1 incertain, 0 restant et bloque une relance.
- Sans accusé individuel sur le premier lot, le journal conserve 0 confirmé, 500 incertains, 1 restant et bloque une relance.
- Une écriture finale inaccessible conserve processing ; aucune relance automatique.
- La demande d’une autre équipe de même identifiant reste intacte ; aucun jeton brut ne figure dans les compteurs et métadonnées du journal.

Ces essais restent des simulations de transport. Les suites de règles Firestore contrôlent séparément l’isolation des clients. Les privilèges du futur service et l’accès à ses journaux restent à vérifier avant activation.

## Utilisation du rapport hors ligne

Exécuter `node notification-reconciliation-report.mjs "export-simulation.json"` sur un fichier local. Le module n’importe aucun SDK Firebase, ne lit aucun identifiant d’accès et n’effectue aucune requête réseau. Il écrit seulement le rapport JSON sur la sortie standard et ne modifie pas le fichier source. Aucun export Firebase réel n’est ajouté ou lancé.

L’entrée contient `teamId`, `requestId`, `request` (données de la demande, incluant attemptId et le contenu nécessaire au recalcul de l’empreinte) et `batches` sous la forme `[{path, data}]` pour les documents de cette tentative. L’export de simulation peut contenir du contenu privé : le conserver localement, jamais dans GitHub. Les tests produisent exclusivement des données fictives.

La sortie ne recopie ni contenu du message, ni identifiant de destinataire, ni empreinte individuelle. Elle indique les seuls comptes observés : destinataires acceptés ou rejetés par le transport et destinataires au résultat inconnu. Une contradiction avec les compteurs needs_review, un lot manquant détectable, un changement de contenu ou une preuve altérée donne `integrity: invalid` et retire les comptes fiables. L’empreinte inputSha256 de la commande identifie les octets du fichier analysé ; elle n’authentifie pas leur origine.

`integrity: valid` signifie uniquement que les preuves observées sont cohérentes entre elles. Le rapport indique toujours `evidenceScope: observed_batches_only`, `completenessProven: false`, `requiresReview: true`, `canRetry: false` et `deliveryProven: false`. Un export hors ligne ne peut prouver sa fraîcheur, l’arrêt de l’exécutant ni l’absence d’une queue omise lorsque l’état de la demande ne l’expose pas. Il ne faut jamais l’utiliser comme autorisation d’envoi ou de clôture.

La commande termine avec le code 0 pour des preuves observées cohérentes, 2 pour des preuves invalides/indisponibles ou une entrée illisible. Le code 0 ne signifie pas que la livraison est prouvée ou que la reprise est autorisée. Les erreurs de lecture ou JSON restent génériques, sans recopier le chemin ni le contenu.
