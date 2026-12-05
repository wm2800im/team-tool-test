import test from 'node:test';
import assert from 'node:assert/strict';
import { initializeTestEnvironment, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { fixture } from './phase4-copy-rehearsal.test.mjs';
import { sealRehearsalBackup, prepareRehearsal } from '../phase4-copy-rehearsal.mjs';
import { openCopyEmulator, applyEmulatorPlan } from '../phase4-firestore-emulator.mjs';

test('Firestore : reprise durable, comparaison complète et retour arrière', async () => {
  const { db, close } = openCopyEmulator();
  try {
    const backup = sealRehearsalBackup(fixture());
    const plan = prepareRehearsal(backup.bytes, backup.sha256);
    const target = db.doc('teams/wm-original');
    const legacy = db.doc('deviceLinks/igor-device-0');
    await legacy.create({ profileId: 'igor' });
    await target.create({ status: 'existing' });
    await assert.rejects(applyEmulatorPlan({ db, plan }), /préexistant/);
    assert.equal((await target.get()).data().status, 'existing');
    await target.delete();
    // Simule un échec RPC avant que Firestore n'ait commencé la transaction.
    const disconnected = {
      projectId: db.projectId,
      doc: db.doc.bind(db),
      runTransaction: async () => { throw Object.assign(new Error('Transport indisponible'), { code: 14 }); }
    };
    await assert.rejects(applyEmulatorPlan({ db: disconnected, plan }), { code: 14 });
    assert.equal((await target.get()).exists, false);
    await assert.rejects(applyEmulatorPlan({ db, plan, afterBatch() { throw new Error('Réponse perdue'); } }), /Réponse perdue/);
    await applyEmulatorPlan({ db, plan });
    await applyEmulatorPlan({ db, plan, afterBatch() { assert.fail('Lot inattendu'); } });
    assert.equal(plan.stats.sourceDocuments, 3377);
    assert.equal((await target.collection('delleTrips').get()).size, 3);
    assert.equal((await db.collection('teamDeviceLinks').get()).size, 9);
    assert.equal((await db.collection('platformAdmins').get()).size, 1);
    const env = await initializeTestEnvironment({ projectId: db.projectId });
    try {
      const client = env.authenticatedContext('igor-device-1').firestore();
      const journal = (await db.collectionGroup('batches').get()).docs[0];
      await assertFails(getDoc(doc(client, journal.ref.path)));
      await assertFails(setDoc(doc(client, journal.ref.path), { paths: [] }));
      await assertFails(setDoc(doc(client, 'teams/wm-original/tripDays/2030-01-01'), { date: '2030-01-01' }));
    } finally {
      await env.cleanup();
    }
    await applyEmulatorPlan({ db, plan, rollback: true });
    assert.equal((await target.get()).exists, false);
    assert.equal((await target.collection('delleTrips').get()).size, 0);
    assert.deepEqual((await legacy.get()).data(), { profileId: 'igor' });
  } finally {
    await close();
  }
});

test('Notification de bout en bout : journal durable, concurrence et reprise sans double envoi', async () => {
  const { db, close } = openCopyEmulator();
  try {
    const { processTeamNotificationRequest: processRequest } = await import('../team-notification-request.mjs');
    const teamId = 'notification-rehearsal';
    const team = db.collection('teams').doc(teamId);
    const other = db.collection('teams').doc('notification-other');
    const request = team.collection('notificationRequests').doc('same-id');
    const otherRequest = other.collection('notificationRequests').doc('same-id');
    const pending = { status: 'pending', title: 'Planning fictif', body: 'Simulation uniquement' };
    await team.set({ status: 'active' });
    await other.set({ status: 'active' });
    await request.set(pending);
    await otherRequest.set(pending);
    await team.collection('pushTokens').doc('device').set({ enabled: true, token: 'synthetic-own' });
    await other.collection('pushTokens').doc('device').set({ enabled: true, token: 'synthetic-other' });
    const input = { db, teamId, requestId: 'same-id' };
    let calls = 0;
    let entered, release;
    const started = new Promise(resolve => { entered = resolve; });
    const waiting = new Promise(resolve => { release = resolve; });
    const first = processRequest({ ...input, send: async message => {
      calls++;
      assert.deepEqual(message.tokens, ['synthetic-own']);
      entered();
      await waiting;
      return { responses: [{ success: true }] };
    } });
    try {
      await started;
      await assert.rejects(processRequest({ ...input, send: () => assert.fail('Envoi concurrent') }), /rapprochement/);
    } finally { release(); }
    assert.equal((await first).status, 'sent');
    assert.equal((await request.get()).data().recipientCount, 1);
    assert.deepEqual((await otherRequest.get()).data(), pending);
    assert.equal((await processRequest({ ...input, send: () => assert.fail('Double envoi') })).alreadyProcessed, true);
    assert.equal(calls, 1);

    // Perte réseau avant le transport : retour à pending et reprise sûre.
    await request.set(pending);
    let teamLookups = 0;
    const disconnected = {
      collection: root => ({ doc: id => {
        const original = db.collection(root).doc(id);
        if (++teamLookups === 2) return {
          get: async () => { throw new Error('Réseau avant transport'); }
        };
        return original;
      } }),
      runTransaction: db.runTransaction.bind(db)
    };
    await assert.rejects(processRequest({ ...input, db: disconnected, send: () => assert.fail('Transport prématuré') }), /Réseau avant transport/);
    assert.equal((await request.get()).data().status, 'pending');
    await processRequest({ ...input, send: async () => ({ responses: [{ success: true }] }) });

    // Réponse transport perdue : arrêt et aucun renvoi automatique.
    await request.set(pending);
    await assert.rejects(processRequest({ ...input, send: async () => { throw new Error('Réponse perdue'); } }), /Livraison interrompue/);
    assert.equal((await request.get()).data().status, 'needs_review');
    assert.equal((await request.get()).data().uncertainRecipientCount, 1);
    await assert.rejects(processRequest({ ...input, send: () => assert.fail('Renvoi incertain') }), /rapprochement/);

    // Arrêt brutal ou journal inaccessible après transport : processing reste bloquant.
    await request.set(pending);
    let transactions = 0;
    const lostJournal = { collection: db.collection.bind(db), runTransaction: (...args) => {
      if (++transactions === 4) throw new Error('Journal indisponible');
      return db.runTransaction(...args);
    } };
    await assert.rejects(processRequest({ ...input, db: lostJournal, send: async () => ({ responses: [{ success: true }] }) }), /Journal indisponible/);
    assert.equal((await request.get()).data().status, 'processing');
    await assert.rejects(processRequest({ ...input, send: () => assert.fail('Renvoi après interruption') }), /rapprochement/);

    // Permissions refusées pendant la prise en charge : aucun transport.
    const denied = { collection: db.collection.bind(db), runTransaction: async () => {
      throw Object.assign(new Error('Permission refusée'), { code: 7 });
    } };
    await assert.rejects(processRequest({ ...input, db: denied, send: () => assert.fail('Permission refusée') }), { code: 7 });
  } finally { await close(); }
});


test('Rapprochement : lot accepté puis résultat inconnu, aucun renvoi automatique', async () => {
  const { db, close } = openCopyEmulator();
  try {
    const { processTeamNotificationRequest: processRequest } = await import('../team-notification-request.mjs');
    const teamId = 'notification-reconciliation';
    const team = db.collection('teams').doc(teamId);
    await team.set({ status: 'active' });
    for (let start = 0; start < 501; start += 500) {
      const batch = db.batch();
      for (let i = start; i < Math.min(start + 500, 501); i++)
        batch.set(team.collection('pushTokens').doc(String(i)), { enabled: true, token: 'synthetic-reconcile-' + i });
      await batch.commit();
    }
    const request = team.collection('notificationRequests').doc('uncertain');
    const pending = { status: 'pending', title: 'Planning fictif', body: 'Simulation uniquement' };
    const input = { db, teamId, requestId: 'uncertain' };
    await request.set(pending);
    let calls = 0;
    await assert.rejects(processRequest({ ...input, send: async message => {
      if (++calls === 2) throw new Error('Résultat du second lot inconnu');
      return { responses: message.tokens.map(() => ({ success: true })) };
    } }), /Livraison interrompue/);
    const journal = (await request.get()).data();
    assert.equal(journal.status, 'needs_review');
    assert.equal(journal.confirmedRecipientCount, 500);
    assert.equal(journal.uncertainRecipientCount, 1);
    assert.equal(journal.remainingRecipientCount, 0);
    assert.ok(journal.attemptId);
    const lots = (await request.collection('attempts').doc(journal.attemptId).collection('batches').get()).docs;
    assert.deepEqual(lots.map(entry => entry.data().status), ['acknowledged', 'prepared']);
    assert.deepEqual(lots.map(entry => entry.data().recipientCount), [500, 1]);
    const { reportNotificationReconciliation: report } = await import('../notification-reconciliation-report.mjs');
    const beforeReport = JSON.stringify(journal);
    const review = report({ teamId, requestId: 'uncertain', request: journal,
      batches: lots.map(entry => ({ path: entry.ref.path, data: entry.data() })) });
    assert.equal(review.integrity, 'valid');
    assert.equal(review.counts.acceptedByTransport, 500);
    assert.equal(review.counts.unknown, 1);
    assert.equal(review.canRetry, false);
    assert.equal(JSON.stringify((await request.get()).data()), beforeReport);
    assert.equal(JSON.stringify(journal).includes('synthetic-reconcile-'), false);
    await assert.rejects(processRequest({ ...input, send: () => assert.fail('Renvoi après lot accepté') }), /rapprochement/);
    assert.equal(calls, 2);
    assert.deepEqual((await request.get()).data(), journal);

    // Sans accusé individuel, un transport résolu ne prouve aucun lot accepté.
    await request.set(pending);
    await assert.rejects(processRequest({ ...input, send: async () => undefined }), /Livraison interrompue/);
    const missingReceipt = (await request.get()).data();
    assert.equal(missingReceipt.status, 'needs_review');
    assert.equal(missingReceipt.confirmedRecipientCount, 0);
    assert.equal(missingReceipt.uncertainRecipientCount, 500);
    assert.equal(missingReceipt.remainingRecipientCount, 1);
    await assert.rejects(processRequest({ ...input, send: () => assert.fail('Renvoi sans accusé') }), /rapprochement/);
  } finally { await close(); }
});

test('Journal par lot : intentions et accusés durables sans jetons ni renvoi aveugle', async () => {
  const { db, close } = openCopyEmulator();
  try {
    const { processTeamNotificationRequest: processRequest } = await import('../team-notification-request.mjs');
    const { createHash } = await import('node:crypto');
    const hash = value => createHash('sha256').update(value).digest('hex');
    const teamId = 'notification-batch-journal';
    const team = db.collection('teams').doc(teamId);
    await team.set({ status: 'active' });
    const batch = db.batch();
    for (let i = 0; i < 3; i++)
      batch.set(team.collection('pushTokens').doc(String(i)), { enabled: true, token: 'synthetic-ledger-' + i });
    await batch.commit();
    const pending = { status: 'pending', title: 'Planning fictif', body: 'Simulation uniquement' };
    const request = team.collection('notificationRequests').doc('request');
    const input = { db, teamId, requestId: 'request' };
    const journals = async () => {
      const current = (await request.get()).data();
      return (await request.collection('attempts').doc(current.attemptId).collection('batches').get()).docs;
    };
    const success = message => ({
      responses: message.tokens.map(() => ({ success: true, messageId: 'synthetic-ledger-secret' }))
    });
    await request.set(pending);
    await processRequest({ ...input, send: async message => {
      const [intent] = await journals();
      assert.equal(intent.data().status, 'prepared');
      assert.deepEqual(intent.data().recipientHashes, message.tokens.map(hash));
      const attemptId = (await request.get()).data().attemptId;
      assert.equal(intent.data().manifestSha256, hash(JSON.stringify([
        teamId, 'request', attemptId, 0, message.tokens.map(hash),
        hash(JSON.stringify([pending.title, pending.body]))
      ])));
      return success(message);
    } });
    const [completed] = await journals();
    assert.equal(completed.data().status, 'acknowledged');
    assert.equal(completed.data().acceptedCount, 3);
    assert.equal(completed.data().responses[0].messageIdSha256, hash('synthetic-ledger-secret'));
    assert.equal(JSON.stringify(completed.data()).includes('synthetic-ledger-'), false);

    // Perte avant intention, après acceptation, puis après écriture de l'accusé.
    for (const [failAt, afterCommit, expectedStatus, expectedBatch, expectedCalls] of [
      [2, false, 'pending', undefined, 0],
      [2, true, 'pending', 'prepared', 0],
      [3, false, 'needs_review', 'prepared', 1],
      [3, true, 'needs_review', 'acknowledged', 1]
    ]) {
      await request.set(pending);
      let transactions = 0, sends = 0;
      const faulty = { collection: db.collection.bind(db), runTransaction: async (...args) => {
        const n = ++transactions;
        if (n === failAt && !afterCommit) throw new Error('Journal indisponible');
        const result = await db.runTransaction(...args);
        if (n === failAt) throw new Error('Réponse du journal perdue');
        return result;
      } };
      await assert.rejects(processRequest({ ...input, db: faulty, send: async message => {
        sends++;
        return success(message);
      } }));
      assert.equal((await request.get()).data().status, expectedStatus);
      assert.equal((await journals())[0]?.data().status, expectedBatch);
      assert.equal(sends, expectedCalls);
      if (expectedStatus === 'needs_review')
        await assert.rejects(processRequest({ ...input, send: () => assert.fail('Renvoi incertain') }), /rapprochement/);
    }

    // Réponses partielles, creuses ou contradictoires : le journal garde uniquement une liste blanche.
    for (const [result, status] of [
      [{ responses: [{ success: true }, { success: false, error: 'synthetic-ledger-secret' }, { success: true }] }, 'partial'],
      [{ responses: new Array(3) }, 'invalid_ack'],
      [{ responses: [{ success: true }, { success: true }, { success: true }], failureCount: 1 }, 'invalid_ack']
    ]) {
      await request.set(pending);
      await assert.rejects(processRequest({ ...input, send: async () => result }), /Livraison interrompue/);
      const [entry] = await journals();
      assert.equal(entry.data().status, status);
      assert.equal(JSON.stringify(entry.data()).includes('synthetic-ledger-'), false);
      assert.equal((await request.get()).data().status, 'needs_review');
    }
  } finally { await close(); }
});
