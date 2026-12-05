import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, writeFile, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { reportNotificationReconciliation as report } from '../notification-reconciliation-report.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
function fixture(status = 'acknowledged') {
  const request = { status: 'needs_review', attemptId: 'attempt-1', title: 'Private title', body: 'Private body',
    confirmedRecipientCount: 0, uncertainRecipientCount: 1, remainingRecipientCount: 0 };
  const recipientHashes = [hash('private-token')];
  const data = { schemaVersion: 1, index: 0, recipientCount: 1, status, recipientHashes,
    manifestSha256: hash(JSON.stringify(['team-b', 'request-1', request.attemptId, 0,
      recipientHashes, hash(JSON.stringify([request.title, request.body]))])) };
  if (['acknowledged', 'partial'].includes(status)) Object.assign(data, {
    acceptedCount: status === 'acknowledged' ? 1 : 0, rejectedCount: status === 'partial' ? 1 : 0,
    responses: [{ accepted: status === 'acknowledged' }]
  });
  return { teamId: 'team-b', requestId: 'request-1', request,
    batches: [{ path: 'teams/team-b/notificationRequests/request-1/attempts/attempt-1/batches/000000', data }] };
}

test('Le rapport distingue les accusés, rejets et inconnus sans autoriser un envoi', () => {
  for (const [status, accepted, rejected, unknown] of [
    ['acknowledged', 1, 0, 0], ['partial', 0, 1, 0], ['prepared', 0, 0, 1], ['invalid_ack', 0, 0, 1]
  ]) {
    const input = fixture(status), before = JSON.stringify(input);
    const result = report(input);
    assert.equal(result.integrity, 'valid');
    assert.equal(result.counts.acceptedByTransport, accepted);
    assert.equal(result.counts.rejectedByTransport, rejected);
    assert.equal(result.counts.unknown, unknown);
    assert.equal(result.canRetry, false);
    assert.equal(result.deliveryProven, false);
    assert.equal(result.requiresReview, true);
    assert.equal(JSON.stringify(input), before);
    assert.equal(JSON.stringify(result).includes('Private'), false);
    assert.equal(JSON.stringify(result).includes(hash('private-token')), false);
  }
});

test('Les preuves altérées, étrangères ou incomplètes ne produisent aucun compte réputé fiable', () => {
  const changes = [
    x => { x.teamId = 'team-a'; },
    x => { x.request.body = 'Other body'; },
    x => { x.request.attemptId = 'other-attempt'; },
    x => { x.batches[0].data.recipientHashes[0] = hash('other'); },
    x => { x.batches[0].data.responses = []; },
    x => { x.batches[0].data.responses = new Array(1); },
    x => { x.batches[0].data.responses[0].messageIdSha256 = 'private-token'; },
    x => { x.batches[0].data.acceptedCount = 0; },
    x => { x.batches[0].data.token = 'private-token'; },
    x => { x.batches.push(structuredClone(x.batches[0])); },
    x => { x.batches[0].data.index = 1; x.batches[0].path = x.batches[0].path.replace('000000', '000001'); },
    x => { x.batches[0].data.recipientCount = 501; },
    x => { x.batches = new Array(1001); }
  ];
  for (const change of changes) {
    const input = fixture(); change(input);
    const result = report(input);
    assert.equal(result.integrity, 'invalid');
    assert.equal(result.counts, null);
    assert.equal(JSON.stringify(result).includes('private-token'), false);
  }
});

test('Un statut sent exige la preuve des comptes et ne prouve pas la réception sur téléphone', () => {
  const input = fixture();
  input.request.status = 'sent'; input.request.recipientCount = 1;
  assert.equal(report(input).integrity, 'valid');
  input.request.recipientCount = 2;
  assert.equal(report(input).integrity, 'invalid');
  input.batches = [];
  assert.equal(report(input).integrity, 'invalid');
  input.request.recipientCount = 0;
  assert.equal(report(input).integrity, 'valid');
  input.request.status = 'processing';
  assert.equal(report(input).integrity, 'unavailable');
  assert.equal(report(null).integrity, 'invalid');
});

test('La commande lit un export local et ne révèle pas son contenu en cas d’erreur', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'teamtool-report-'));
  try {
    const path = join(directory, 'export privé.json');
    await writeFile(path, JSON.stringify(fixture()));
    const cli = fileURLToPath(new URL('../notification-reconciliation-report.mjs', import.meta.url));
    const result = spawnSync(process.execPath, [cli, path], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const output = JSON.parse(result.stdout);
    assert.match(output.inputSha256, /^[a-f0-9]{64}$/);
    assert.equal(output.canRetry, false);
    assert.equal(result.stdout.includes('Private'), false);
    await writeFile(path, 'private-token');
    const invalid = spawnSync(process.execPath, [cli, path], { encoding: 'utf8' });
    assert.equal(invalid.status, 2);
    assert.equal(invalid.stdout, '');
    assert.equal(invalid.stderr, '{"error":"input_unreadable_or_invalid"}\n');
    assert.equal(await (await import('node:fs/promises')).readFile(path, 'utf8'), 'private-token');
  } finally {
    await rm(join(directory, 'export privé.json'), { force: true });
    await rmdir(directory);
  }
});

test('Un export tronqué ne masque pas le dernier lot incertain enregistré par la demande', () => {
  const input = fixture();
  input.request.confirmedRecipientCount = 500;
  input.request.uncertainRecipientCount = 1;
  const first = input.batches[0].data;
  first.recipientCount = 500;
  first.recipientHashes = Array.from({ length: 500 }, (_, i) => hash('synthetic-' + i));
  first.responses = Array.from({ length: 500 }, () => ({ accepted: true }));
  first.acceptedCount = 500;
  const last = { schemaVersion: 1, index: 1, status: 'prepared', recipientCount: 1,
    recipientHashes: [hash('synthetic-last')] };
  const manifest = data => hash(JSON.stringify(['team-b', 'request-1', input.request.attemptId,
    data.index, data.recipientHashes, hash(JSON.stringify([input.request.title, input.request.body]))]));
  first.manifestSha256 = manifest(first);
  last.manifestSha256 = manifest(last);
  input.batches.push({ path: input.batches[0].path.replace('000000', '000001'), data: last });
  assert.equal(report(input).counts.unknown, 1);
  input.batches.pop();
  assert.equal(report(input).integrity, 'invalid');
  assert.equal(report(input).counts, null);
  assert.ok(report(input).issues.includes('review_evidence_mismatch'));

  // Sans état final, aucun export hors ligne ne peut prouver l'absence d'une suite omise.
  input.request.status = 'processing';
  const observed = report(input);
  assert.equal(observed.evidenceScope, 'observed_batches_only');
  assert.equal(observed.completenessProven, false);
  assert.equal(observed.canRetry, false);
});
