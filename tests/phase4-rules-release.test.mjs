import test from 'node:test';
import assert from 'node:assert/strict';
import { backupRules, prepareRulesRollback, rehearseRulesRollback } from '../phase4-rules-release.mjs';

const prefix = 'projects/team-tool-test-data/';
const release = { name: prefix + 'releases/cloud.firestore', rulesetName: prefix + 'rulesets/before' };
const ruleset = { name: release.rulesetName, source: { files: [{ name: 'firestore.rules', content: 'service cloud.firestore {}' }] } };
const deployedRuleset = prefix + 'rulesets/after';
const current = { ...release, rulesetName: deployedRuleset };

test('Retour arrière vers la release sauvegardée avec empreinte vérifiée', () => {
  assert.deepEqual(prepareRulesRollback({ ...backupRules(release, ruleset), deployedRuleset, current }), release);
});

test('Refuse une sauvegarde altérée, un autre projet ou une release qui a évolué', () => {
  const backup = backupRules(release, ruleset);
  const args = { ...backup, deployedRuleset, current };
  assert.throws(() => prepareRulesRollback({ ...args, bytes: backup.bytes + ' ' }), /Empreinte/);
  assert.throws(() => prepareRulesRollback({ ...args, current: release }), /a changé/);
  assert.throws(() => backupRules({ ...release, name: release.name.replace('-test', '') }, ruleset), /invalide/);
});

test('La recette relit la sauvegarde et détecte les erreurs et changements côté API', async () => {
  function mock(overrides = {}) {
    const responses = [release, current];
    return {
      readRelease: async () => responses.shift(),
      readRuleset: async name => { assert.equal(name, release.rulesetName); return ruleset; },
      expectedRuleset: release.rulesetName,
      deployedRuleset,
      storeBackup: async ({ bytes }) => bytes,
      ...overrides
    };
  }
  assert.deepEqual(await rehearseRulesRollback(mock()), release);
  await assert.rejects(rehearseRulesRollback(mock({ storeBackup: async () => { throw new Error('Stockage indisponible'); } })), /Stockage indisponible/);
  await assert.rejects(rehearseRulesRollback(mock({ storeBackup: async ({ bytes }) => bytes + ' ' })), /Empreinte/);
  await assert.rejects(rehearseRulesRollback(mock({ readRelease: async () => release })), /a changé/);
});

import { createHash } from 'node:crypto';
import { verifyRulesRollbackProvenance } from '../phase4-rules-release.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
function workflowBackup() {
  const releaseBytes = JSON.stringify(release, null, 2) + '\n';
  const rulesetBytes = JSON.stringify(ruleset, null, 2) + '\n';
  const checksumsBytes = sha(releaseBytes) + '  release.json\n' + sha(rulesetBytes) + '  ruleset.json\n';
  return { releaseBytes, rulesetBytes, checksumsBytes, expectedChecksumsSha256: sha(checksumsBytes),
    rollbackRuleset: ruleset.name, targetRuleset: structuredClone(ruleset), current, deployedRuleset };
}

test('La provenance relie la cible à la release sauvegardée et à une référence indépendante', () => {
  const input = workflowBackup(), before = JSON.stringify(input);
  const proof = verifyRulesRollbackProvenance(input);
  assert.deepEqual(proof.plan, release);
  assert.equal(proof.checksumsSha256, sha(input.checksumsBytes));
  assert.match(proof.sourceSha256, /^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(input), before);
  assert.equal(JSON.stringify(proof).includes('service cloud.firestore'), false);
});

test('Un ruleset existant de même contenu ne suffit pas à prouver la cible du retour arrière', () => {
  const input = workflowBackup();
  const other = prefix + 'rulesets/other-existing';
  assert.throws(() => verifyRulesRollbackProvenance({ ...input, rollbackRuleset: other,
    targetRuleset: { ...input.targetRuleset, name: other } }), /release sauvegardée/);
  assert.throws(() => verifyRulesRollbackProvenance({ ...input,
    targetRuleset: { ...input.targetRuleset, name: other } }), /release sauvegardée/);
  assert.throws(() => verifyRulesRollbackProvenance({ ...input,
    targetRuleset: { ...input.targetRuleset, source: { files: [{ name: 'firestore.rules', content: 'modified' }] } } }), /Source cible/);
  assert.throws(() => verifyRulesRollbackProvenance({ ...input,
    rollbackRuleset: 'projects/team-tool-data/rulesets/before' }), /release sauvegardée/);
});

test('La corruption et les manifestes remplacés sont refusés avant toute proposition', () => {
  const input = workflowBackup();
  for (const field of ['releaseBytes', 'rulesetBytes'])
    assert.throws(() => verifyRulesRollbackProvenance({ ...input, [field]: input[field] + ' ' }), /Empreinte/);
  const forged = input.checksumsBytes.replace(sha(input.rulesetBytes), sha('changed'));
  assert.throws(() => verifyRulesRollbackProvenance({ ...input, checksumsBytes: forged }), /Référence indépendante/);
  for (const checksumsBytes of [
    input.checksumsBytes + input.checksumsBytes,
    input.checksumsBytes.replace('ruleset.json', '../ruleset.json'),
    input.checksumsBytes.replace('ruleset.json', 'release.json'),
    input.checksumsBytes.split('\n')[0]
  ]) {
    assert.throws(() => verifyRulesRollbackProvenance({ ...input, checksumsBytes,
      expectedChecksumsSha256: sha(checksumsBytes) }), /Manifeste|Empreinte/);
  }
  assert.throws(() => verifyRulesRollbackProvenance({ ...input, expectedChecksumsSha256: undefined }), /Référence indépendante/);
});

test('La source est comparée par fichiers sans confondre métadonnées, noms ou doublons', () => {
  const input = workflowBackup();
  input.targetRuleset.createTime = 'metadata-only';
  assert.deepEqual(verifyRulesRollbackProvenance(input).plan, release);
  const secondFile = { name: 'another.rules', content: 'synthetic second file' };
  const savedRuleset = { ...ruleset, source: { files: [...ruleset.source.files, secondFile] } };
  const rulesetBytes = JSON.stringify(savedRuleset) + '\n';
  const checksumsBytes = sha(input.releaseBytes) + '  release.json\n' + sha(rulesetBytes) + '  ruleset.json\n';
  const reordered = { ...input, rulesetBytes, checksumsBytes, expectedChecksumsSha256: sha(checksumsBytes),
    targetRuleset: { ...savedRuleset, source: { files: [...savedRuleset.source.files].reverse() } } };
  assert.deepEqual(verifyRulesRollbackProvenance(reordered).plan, release);
  const duplicate = { ...input.targetRuleset, source: { files: [ruleset.source.files[0], ruleset.source.files[0]] } };
  assert.throws(() => verifyRulesRollbackProvenance({ ...input, targetRuleset: duplicate }), /ambigus/);
  const renamed = { ...input.targetRuleset, source: { files: [{ ...ruleset.source.files[0], name: 'other.rules' }] } };
  assert.throws(() => verifyRulesRollbackProvenance({ ...input, targetRuleset: renamed }), /Source cible/);
});

test('Une release courante différente ou une sauvegarde JSON illisible bloque le plan', () => {
  const input = workflowBackup();
  assert.throws(() => verifyRulesRollbackProvenance({ ...input, current: release }), /a changé/);
  const releaseBytes = 'private-content-invalid-json';
  const checksumsBytes = sha(releaseBytes) + '  release.json\n' + sha(input.rulesetBytes) + '  ruleset.json\n';
  assert.throws(() => verifyRulesRollbackProvenance({ ...input, releaseBytes, checksumsBytes,
    expectedChecksumsSha256: sha(checksumsBytes) }), error =>
      error.message === 'Fichiers de sauvegarde invalides' && !error.message.includes('private-content'));
});
