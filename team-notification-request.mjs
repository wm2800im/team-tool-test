import { randomUUID } from 'node:crypto';
import { deliverTeamNotification } from './team-notification-delivery.mjs';

// Préparation du futur service : aucun appel depuis le runner ou l'application actuels.
// Le transport ne doit jamais être appelé dans une transaction Firestore réessayable.
export async function processTeamNotificationRequest({ db, teamId, requestId, send }) {
  if (typeof teamId !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/.test(teamId) ||
      typeof requestId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(requestId))
    throw new Error('Identifiant invalide');
  if (typeof send !== 'function') throw new Error('Transport obligatoire');
  const team = db.collection('teams').doc(teamId);
  const ref = team.collection('notificationRequests').doc(requestId);
  const attemptId = randomUUID();
  const request = await db.runTransaction(async tx => {
    const [teamSnapshot, requestSnapshot] = await tx.getAll(team, ref);
    if (teamSnapshot.data()?.status !== 'active') throw new Error('Équipe inactive');
    const data = requestSnapshot.data();
    if (data?.status === 'sent') return null;
    if (data?.status !== 'pending') throw new Error('Demande indisponible : rapprochement requis');
    if (typeof data.title !== 'string' || !data.title.trim() ||
        typeof data.body !== 'string' || !data.body.trim())
      throw new Error('Contenu de notification invalide');
    tx.update(ref, { status: 'processing', attemptId });
    return data;
  });
  if (!request) return { status: 'sent', alreadyProcessed: true };

  // Un arrêt après la prise en charge conserve processing : jamais de reprise aveugle.
  const settle = (status, counts = {}) => db.runTransaction(async tx => {
    const snapshot = await tx.get(ref);
    const data = snapshot.data();
    if (data?.status !== 'processing' || data.attemptId !== attemptId)
      throw new Error('Prise en charge modifiée : rapprochement requis');
    tx.update(ref, { status, ...counts });
  });
  let transportCalls = 0;
  let recipientCount;
  try {
    recipientCount = await deliverTeamNotification({
      db, teamId, title: request.title, body: request.body,
      send: async message => {
        transportCalls++;
        const result = await send(message);
        if (!Array.isArray(result?.responses))
          throw new Error('Accusé de transport obligatoire');
        return result;
      }
    });
  } catch (error) {
    // Avant tout appel transport, la demande peut être retentée sans doublon.
    // Dès qu'un lot a pu partir, un opérateur doit rapprocher son résultat.
    try {
      await settle(transportCalls ? 'needs_review' : 'pending', {
        confirmedRecipientCount: error.confirmedRecipientCount ?? 0,
        uncertainRecipientCount: error.uncertainRecipientCount ?? 0,
        remainingRecipientCount: error.remainingRecipientCount ?? 0
      });
    } catch (journalError) {
      throw new AggregateError([error, journalError], 'Livraison et journal à rapprocher');
    }
    throw error;
  }
  // Une perte de réponse à cette écriture laisse sent ou processing.
  // Aucun de ces états ne permet un nouvel envoi automatique.
  await settle('sent', { recipientCount });
  return { status: 'sent', recipientCount, alreadyProcessed: false };
}

