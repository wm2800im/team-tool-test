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
      if (++transactions === 2) throw new Error('Journal indisponible');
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
