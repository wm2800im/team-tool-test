import { randomUUID, createHash } from 'node:crypto';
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
    requireClaim(data, attemptId);
    tx.update(ref, { status, ...counts });
  });
  let batchIndex = 0;
  let transportCalls = 0;
  let recipientCount;
  try {
    recipientCount = await deliverTeamNotification({
      db, teamId, title: request.title, body: request.body,
      send: async message => {
        const index = batchIndex++;
        const batch = ref.collection('attempts').doc(attemptId)
          .collection('batches').doc(String(index).padStart(6, '0'));
        const recipientHashes = message.tokens.map(token => digest(token));
        const manifestSha256 = digest(JSON.stringify([
          teamId, requestId, attemptId, index, recipientHashes,
          digest(JSON.stringify([message.title, message.body]))
        ]));
        // L'intention durable précède l'appel non transactionnel du transport.
        await db.runTransaction(async tx => {
          const [currentTeam, currentRequest] = await tx.getAll(team, ref);
          requireClaim(currentRequest.data(), attemptId);
          if (currentTeam.data()?.status !== 'active') throw new Error('Équipe inactive');
          tx.create(batch, {
            schemaVersion: 1, index, status: 'prepared',
            recipientCount: message.tokens.length, recipientHashes, manifestSha256
          });
        });
        transportCalls++;
        const result = await send(message);
        const receipt = safeReceipt(result, message.tokens.length);
        await db.runTransaction(async tx => {
          const [currentRequest, currentBatch] = await tx.getAll(ref, batch);
          requireClaim(currentRequest.data(), attemptId);
          if (currentBatch.data()?.status !== 'prepared' ||
              currentBatch.data()?.manifestSha256 !== manifestSha256)
            throw new Error('Journal de lot modifié : rapprochement requis');
          tx.update(batch, receipt);
        });
        if (receipt.status !== 'acknowledged')
          throw new Error('Accusé de transport incomplet ou partiel');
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

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

function requireClaim(data, attemptId) {
  if (data?.status !== 'processing' || data.attemptId !== attemptId)
    throw new Error('Prise en charge modifiée : rapprochement requis');
}

function safeReceipt(result, size) {
  // Copie une liste blanche ; jamais les erreurs, jetons ou réponses brutes.
  if (!Array.isArray(result?.responses) || result.responses.length !== size)
    return { status: 'invalid_ack' };
  const responses = Array.from(result.responses);
  if (responses.some(response => typeof response?.success !== 'boolean'))
    return { status: 'invalid_ack' };
  const acceptedCount = responses.filter(response => response.success).length;
  const rejectedCount = size - acceptedCount;
  if ((result.successCount !== undefined && result.successCount !== acceptedCount) ||
      (result.failureCount !== undefined && result.failureCount !== rejectedCount))
    return { status: 'invalid_ack' };
  return {
    status: rejectedCount ? 'partial' : 'acknowledged',
    acceptedCount, rejectedCount,
    responses: responses.map(response => ({
      accepted: response.success,
      ...(response.success && typeof response.messageId === 'string' && response.messageId
        ? { messageIdSha256: digest(response.messageId) } : {})
    }))
  };
}
