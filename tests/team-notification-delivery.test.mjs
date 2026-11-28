import test from 'node:test';
import assert from 'node:assert/strict';
import { deliverTeamNotification, previewPendingTeamNotifications, previewTeamNotificationDelivery, rehearseTeamNotificationRequest } from '../team-notification-delivery.mjs';

test('Seuls les jetons actifs de l’équipe demandée sont transmis', async () => {
  const reads = [];
  const messages = [];
  const db = { collection(root) {
    assert.equal(root, 'teams');
    return { doc(team) {
      reads.push(team);
      return {
        get: async () => ({ data: () => ({ status: team === 'draft' ? 'draft' : 'active' }) }),
        collection(name) {
          assert.equal(name, 'pushTokens');
          return { get: async () => ({ docs: [
            { token: team + '-enabled', enabled: true },
            { token: team + '-enabled', enabled: true },
            { token: team + '-disabled', enabled: false }
          ].map(data => ({ data: () => data })) }) };
        }
      };
    } };
  } };
  const input = { db, title: 'Planning', body: 'Test', send: message => messages.push(message) };
  assert.equal(await deliverTeamNotification({ ...input, teamId: 'team-b' }), 1);
  assert.deepEqual(messages, [{ tokens: ['team-b-enabled'], title: 'Planning', body: 'Test' }]);
  await assert.rejects(deliverTeamNotification({ ...input, teamId: '../team-a' }), /invalide/);
  await assert.rejects(deliverTeamNotification({ ...input, teamId: 'draft' }), /inactive/);
  assert.deepEqual(reads, ['team-b', 'draft']);
  assert.equal(messages.length, 1);
});

test('La prévisualisation lit uniquement les demandes en attente de l’équipe active', async () => {
  const db = { collection(root) {
    assert.equal(root, 'teams');
    return { doc(team) {
      assert.equal(team, 'team-b');
      return {
        get: async () => ({ data: () => ({ status: 'active' }) }),
        collection(name) {
          if (name === 'pushTokens') return { get: async () => ({ docs: [{ data: () => ({ enabled: true, token: 'synthetic-b' }) }] }) };
          assert.equal(name, 'notificationRequests');
          return { where(...filter) {
            assert.deepEqual(filter, ['status', '==', 'pending']);
            return { limit(max) {
              assert.equal(max, 50);
              return { get: async () => ({ docs: [{ id: 'request-b' }] }) };
            } };
          } };
        }
      };
    } };
  } };
  assert.deepEqual(await previewPendingTeamNotifications({ db, teamId: 'team-b' }), [{ id: 'request-b' }]);
  assert.deepEqual(await previewTeamNotificationDelivery({ db, teamId: 'team-b' }), {
    requests: [{ id: 'request-b' }], recipientCount: 1
  });
});

test('Une équipe active sans destinataire valide ne déclenche aucun transport', async () => {
  const db = { collection: () => ({ doc: () => ({
    get: async () => ({ data: () => ({ status: 'active' }) }),
    collection: name => {
      assert.equal(name, 'pushTokens');
      return { get: async () => ({ docs: [
        { data: () => ({ enabled: false, token: 'disabled' }) },
        { data: () => ({ enabled: true, token: ' ' }) },
        { data: () => ({ enabled: true, token: null }) }
      ] }) };
    }
  }) }) };
  assert.equal(await deliverTeamNotification({
    db, teamId: 'team-b', title: 'Planning', body: 'Test',
    send: () => assert.fail('Le transport ne doit pas être appelé')
  }), 0);
});

test('Une demande est vérifiée dans le même espace que ses destinataires', async () => {
  const reads = [];
  const db = { collection(root) {
    assert.equal(root, 'teams');
    return { doc(team) {
      assert.equal(team, 'team-b');
      return {
        get: async () => ({ data: () => ({ status: 'active' }) }),
        collection(name) {
          reads.push(name);
          if (name === 'notificationRequests') return { doc: id => ({
            get: async () => ({ data: () => id === 'b-1' ? { status: 'pending' } : undefined })
          }) };
          assert.equal(name, 'pushTokens');
          return { get: async () => ({ docs: [{ data: () => ({ enabled: true, token: 'synthetic-b' }) }] }) };
        }
      };
    } };
  } };
  await assert.rejects(rehearseTeamNotificationRequest({ db, teamId: 'team-b', requestId: 'a-1' }), /introuvable/);
  assert.deepEqual(reads, ['notificationRequests']);
  assert.deepEqual(await rehearseTeamNotificationRequest({ db, teamId: 'team-b', requestId: 'b-1' }),
    { requestId: 'b-1', recipientCount: 1 });
  assert.deepEqual(reads, ['notificationRequests', 'notificationRequests', 'pushTokens']);
});

test('La livraison borne les lots et propage un échec du transport', async () => {
 const tokens=Array.from({length:1001},(_,i)=>'synthetic-'+i);
 const db={collection:()=>({doc:()=>({
  get:async()=>({data:()=>({status:'active'})}),
  collection:()=>({get:async()=>({docs:tokens.map(token=>({data:()=>({token,enabled:true})}))})})
 })})};
 const batches=[];
 assert.equal(await deliverTeamNotification({db,teamId:'team-b',send:async message=>{batches.push(message.tokens);}}),1001);
 assert.deepEqual(batches.map(batch=>batch.length),[500,500,1]);
 assert.deepEqual(batches.flat(),tokens);
 let calls=0;
 await assert.rejects(deliverTeamNotification({db,teamId:'team-b',send:async()=>{
  calls++;
  if(calls===2)throw new Error('Transport indisponible');
 }}),error=>{
  assert.equal(error.cause.message,'Transport indisponible');
  assert.equal(error.confirmedRecipientCount,500);
  assert.equal(error.uncertainRecipientCount,500);
  assert.equal(error.remainingRecipientCount,1);
  assert.equal(JSON.stringify(error).includes('synthetic-'),false);
  return true;
 });
 assert.equal(calls,2);
});

test('Un résultat partiel arrête la livraison avant le lot suivant', async () => {
 const db={collection:()=>({doc:()=>({
  get:async()=>({data:()=>({status:'active'})}),
  collection:()=>({get:async()=>({docs:Array.from({length:501},(_,i)=>({
   data:()=>({enabled:true,token:'synthetic-'+i})
  }))})})
 })})};
 let calls=0;
 await assert.rejects(deliverTeamNotification({db,teamId:'team-b',send:async()=>{
  calls++;
  return {successCount:499,failureCount:1};
 }}),error=>{
  assert.equal(error.confirmedRecipientCount,0);
  assert.equal(error.uncertainRecipientCount,500);
  assert.equal(error.remainingRecipientCount,1);
  return true;
 });
 assert.equal(calls,1);
});

test('Une réponse individuelle incomplète laisse le lot incertain', async () => {
 const db={collection:()=>({doc:()=>({
  get:async()=>({data:()=>({status:'active'})}),
  collection:()=>({get:async()=>({docs:[{data:()=>({enabled:true,token:'synthetic'})}]})})
 })})};
 for(const responses of [[],{},[{success:true},{success:true}]]){
  await assert.rejects(deliverTeamNotification({db,teamId:'team-b',send:async()=>({responses})}),error=>{
   assert.equal(error.cause.message,'Réponse du transport incomplète');
   assert.equal(error.confirmedRecipientCount,0);
   assert.equal(error.uncertainRecipientCount,1);
   return true;
  });
 }
 assert.equal(await deliverTeamNotification({db,teamId:'team-b',send:async()=>({responses:[{success:true}]})}),1);
});
