# Recette du traitement des demandes de notification

Le processeur `processTeamNotificationRequest` est préparé pour un futur service privilégié. Il reste sans raccordement au runner, à l’application et aux workflows de livraison. Aucun transport Firebase Messaging n’est initialisé. Les essais utilisent exclusivement un transport fictif et le projet d’émulation `demo-teamtool-multiteam`.

La prise en charge pending → processing est transactionnelle et précède le transport, qui reste hors transaction. Deux exécutants concurrents ne peuvent pas prendre la même demande. Une demande sent ne déclenche aucun nouvel envoi. Un échec avant le premier appel transport remet pending ; la reprise est alors possible. Une erreur pendant le transport donne needs_review avec les nombres de destinataires confirmés, incertains et restants. Un arrêt brutal ou une écriture finale sans réponse laisse processing ou sent : aucune reprise automatique de ces états.

Cette stratégie privilégie l’absence de renvoi aveugle ; elle ne garantit pas la livraison exactement une fois. Le rapprochement des états processing et needs_review doit être conçu avant le raccordement au service réel. Les accusés doivent contenir les réponses individuelles. Aucun jeton ni message d’erreur du transport n’est copié au journal.

La suite `tests/phase4-copy.emulator.mjs`, déjà exécutée par la CI candidate, vérifie la concurrence, la reprise avant transport, la perte de réponse transport, l’indisponibilité du journal, le refus de permission et deux équipes ayant la même demande. Les règles candidates et les accès du futur service restent des contrôles séparés. Aucune publication ou activation n’est autorisée par cette recette.
