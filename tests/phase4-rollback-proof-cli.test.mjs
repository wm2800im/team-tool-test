import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { makeRollbackArtifactReference } from '../phase4-rollback-artifact.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const cli = fileURLToPath(new URL('../scripts/phase4-rollback-proof.mjs', import.meta.url));
const root = 'projects/team-tool-test-data';
async function sandbox(run) {
  const directory = await mkdtemp(join(tmpdir(), 'teamtool-rollback-proof-'));
  const files = ['rollback-run.json', 'rollback-artifact.json', 'rollback-current.json', 'rollback-target.json', 'outputs'];
  const backupFiles = ['release.json', 'ruleset.json', 'SHA256SUMS'];
  try {
    await mkdir(join(directory, 'rollback-backup'));
    const release = { name: root + '/releases/cloud.firestore', rulesetName: root + '/rulesets/before' };
    const ruleset = { name: release.rulesetName, source: { files: [{ name: 'firestore.rules', content: 'synthetic-private-rule-body' }] } };
    const bytes = [JSON.stringify(release), JSON.stringify(ruleset)];
    const checksums = hash(bytes[0]) + '  release.json\n' + hash(bytes[1]) + '  ruleset.json\n';
    await Promise.all(backupFiles.map((name, i) => writeFile(join(directory, 'rollback-backup', name), [bytes[0], bytes[1], checksums][i])));
    const reference = makeRollbackArtifactReference({
      runId: '123', runAttempt: '2', headSha: 'a'.repeat(40), artifactId: '456',
      artifactDigest: 'b'.repeat(64), checksumsSha256: hash(checksums)
    });
    const repo = { id: 1356239565, full_name: 'wm2800im/team-tool-test' };
    const metadata = { id: 123, run_attempt: 2, workflow_id: 418171446,
      path: '.github/workflows/firebase-test-deploy.yml', event: 'workflow_dispatch',
      status: 'completed', conclusion: 'success', head_branch: 'main', head_sha: reference.headSha,
      repository: repo, head_repository: repo };
    const artifact = { id: 456, name: reference.artifactName, digest: reference.artifactDigest,
      expired: false, expires_at: '2099-01-01T00:00:00Z',
      workflow_run: { id: 123, repository_id: repo.id, head_repository_id: repo.id, head_branch: 'main', head_sha: reference.headSha } };
    await writeFile(join(directory, 'rollback-run.json'), JSON.stringify(metadata));
    await writeFile(join(directory, 'rollback-artifact.json'), JSON.stringify(artifact));
    await writeFile(join(directory, 'rollback-current.json'), JSON.stringify({ ...release, rulesetName: root + '/rulesets/after' }));
    await writeFile(join(directory, 'rollback-target.json'), JSON.stringify(ruleset));
    const env = { ...process.env, ROLLBACK_REFERENCE: JSON.stringify(reference),
      EXPECTED: 'after', PREVIOUS: 'before', GITHUB_OUTPUT: join(directory, 'outputs'),
      GITHUB_REPOSITORY: repo.full_name, GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2',
      GITHUB_SHA: reference.headSha, NEW_ARTIFACT_ID: '456', NEW_ARTIFACT_DIGEST: 'b'.repeat(64),
      BACKUP_CHECKSUMS_SHA256: reference.checksumsSha256 };
    const invoke = (mode, extra = {}) => spawnSync(process.execPath, [cli, mode], { cwd: directory, env: { ...env, ...extra }, encoding: 'utf8' });
    await run({ directory, reference, release, invoke });
  } finally {
    for (const name of files) await rm(join(directory, name), { force: true });
    for (const name of backupFiles) await rm(join(directory, 'rollback-backup', name), { force: true });
    await rmdir(join(directory, 'rollback-backup'));
    await rmdir(directory);
  }
}

test('La CLI raccorde référence, métadonnées et fichiers locaux sans réseau ni contenu privé en sortie', async () => {
  await sandbox(async ({ directory, reference, release, invoke }) => {
    const initial = await readFile(join(directory, 'rollback-backup/ruleset.json'), 'utf8');
    assert.equal(invoke('reference').status, 0);
    assert.equal(await readFile(join(directory, 'outputs'), 'utf8'), 'run_id=123\nrun_attempt=2\nartifact_id=456\n');
    for (const mode of ['metadata', 'backup']) {
      const result = invoke(mode);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, '');
    }
    const proof = invoke('provenance');
    assert.equal(proof.status, 0, proof.stderr);
    assert.deepEqual(JSON.parse(proof.stdout), release);
    assert.equal(proof.stdout.includes('synthetic-private'), false);
    const created = invoke('create-reference');
    assert.equal(created.status, 0, created.stderr);
    assert.deepEqual(JSON.parse(created.stdout), reference);
    assert.equal(await readFile(join(directory, 'rollback-backup/ruleset.json'), 'utf8'), initial);
  });
});

test('Les métadonnées ou la source altérées bloquent la CLI avant toute proposition', async () => {
  await sandbox(async ({ directory, invoke }) => {
    await writeFile(join(directory, 'rollback-target.json'), JSON.stringify({
      name: root + '/rulesets/before', source: { files: [{ name: 'firestore.rules', content: 'private-altered-content' }] }
    }));
    const proof = invoke('provenance');
    assert.equal(proof.status, 1);
    assert.equal(proof.stdout, '');
    assert.equal(proof.stderr, 'Vérification de la preuve de retour arrière refusée.\n');
    await writeFile(join(directory, 'rollback-artifact.json'), '{"id":999}');
    for (const mode of ['metadata', 'backup', 'provenance']) {
      const result = invoke(mode);
      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
      assert.equal(result.stderr.includes('private-altered'), false);
    }
  });
});

test('La référence malformée et un dépôt étranger ne créent pas de sortie injectable', async () => {
  await sandbox(async ({ directory, invoke }) => {
    const result = invoke('reference', { ROLLBACK_REFERENCE: 'private-json-invalid\nartifact_id=999' });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, 'Vérification de la preuve de retour arrière refusée.\n');
    await assert.rejects(readFile(join(directory, 'outputs')), { code: 'ENOENT' });
    assert.equal(invoke('create-reference', { GITHUB_REPOSITORY: 'foreign/repo' }).status, 1);
  });
});

test('Le format tar du workflow permet de lire uniquement les trois fichiers fixes sur stdout', async () => {
  await sandbox(async ({ directory }) => {
    const archive = join(directory, 'fixture.tar.gz');
    try {
      const created = spawnSync('tar', ['-czf', archive, '-C', join(directory, 'rollback-backup'), '.'], { encoding: 'utf8' });
      assert.equal(created.status, 0, created.stderr);
      for (const name of ['release.json', 'ruleset.json', 'SHA256SUMS']) {
        const extracted = spawnSync('tar', ['-xzOf', archive, './' + name]);
        assert.equal(extracted.status, 0, extracted.stderr.toString());
        assert.deepEqual(extracted.stdout, await readFile(join(directory, 'rollback-backup', name)));
      }
    } finally { await rm(archive, { force: true }); }
  });
});
