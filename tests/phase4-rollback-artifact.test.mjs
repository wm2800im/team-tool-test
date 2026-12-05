import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRollbackArtifactReference as make, parseRollbackArtifactReference as parse, verifyRollbackArtifactReference as verify } from '../phase4-rollback-artifact.mjs';

const seed = { runId: '123', runAttempt: '2', headSha: 'a'.repeat(40), artifactId: '456', artifactDigest: 'b'.repeat(64), checksumsSha256: 'c'.repeat(64) };
const fixture = () => {
  const reference = make(seed);
  const repo = { id: 1356239565, full_name: 'wm2800im/team-tool-test' };
  return { reference, now: Date.parse('2026-01-01T00:00:00Z'),
    run: { id: 123, run_attempt: 2, workflow_id: 418171446, path: '.github/workflows/firebase-test-deploy.yml', event: 'workflow_dispatch', status: 'completed', conclusion: 'success', head_branch: 'main', head_sha: seed.headSha, repository: { ...repo }, head_repository: { ...repo } },
    artifact: { id: 456, name: reference.artifactName, digest: reference.artifactDigest, expired: false, expires_at: '2026-02-01T00:00:00Z', workflow_run: { id: 123, repository_id: 1356239565, head_repository_id: 1356239565, head_branch: 'main', head_sha: seed.headSha } } };
};
const rejects = action => assert.throws(action, { message: 'Invalid rollback artifact reference or metadata' });

test('constructs, parses and verifies a fresh reference without mutation', () => {
  const value = fixture();
  const before = JSON.stringify(value);
  assert.equal(value.reference.artifactDigest, `sha256:${seed.artifactDigest}`);
  assert.deepEqual(parse(JSON.stringify(value.reference)), value.reference);
  assert.notEqual(parse(value.reference), value.reference);
  assert.deepEqual(verify(value), value.reference);
  assert.notEqual(verify(value), value.reference);
  assert.equal(JSON.stringify(value), before);
  value.run.path += '@refs/heads/main';
  value.run.id = '123';
  assert.deepEqual(verify(value), value.reference);
});

test('strict reference schema rejects missing, unknown and malformed fields', () => {
  const ref = make(seed);
  for (const key of Object.keys(ref)) { const copy = { ...ref }; delete copy[key]; rejects(() => parse(copy)); }
  for (const patch of [{ unknown: true }, { schemaVersion: '1' }, { repository: 'evil/repo' }, { runId: 123 }, { runId: '01' }, { runAttempt: '0' }, { artifactId: '1000000000000000' }, { runId: '-1' }, { headSha: 'A'.repeat(40) }, { artifactDigest: seed.artifactDigest }, { checksumsSha256: 'C'.repeat(64) }, { artifactName: 'wrong' }]) rejects(() => parse({ ...ref, ...patch }));
  rejects(() => parse('SECRET invalid JSON'));
  rejects(() => parse(null));
  const symbolic = { ...ref, [Symbol('extra')]: true };
  rejects(() => parse(symbolic));
});

test('rejects forged run identity, fork, PR, failure and attempt metadata', () => {
  for (const patch of [{ id: 124 }, { run_attempt: 1 }, { workflow_id: 1 }, { path: '.github/workflows/evil.yml' }, { path: '.github/workflows/firebase-test-deploy.yml@refs/heads/evil' }, { event: 'pull_request' }, { status: 'in_progress' }, { conclusion: 'failure' }, { head_branch: 'other' }, { head_sha: 'd'.repeat(40) }, { repository: { id: 1, full_name: 'wm2800im/team-tool-test' } }, { head_repository: { id: 1, full_name: 'fork/repo' } }, { head_repository: { id: 1356239565, full_name: 'fork/repo' } }]) {
    const value = fixture(); Object.assign(value.run, patch); rejects(() => verify(value));
  }
});

test('rejects substituted artifact, digest, expired metadata and linked identity', () => {
  for (const patch of [{ id: 457 }, { name: 'wrong' }, { digest: `sha256:${'d'.repeat(64)}` }, { expired: true }, { expired: undefined }, { expires_at: 'bad' }, { expires_at: '2026-01-01T00:00:00Z' }]) {
    const value = fixture(); Object.assign(value.artifact, patch); rejects(() => verify(value));
  }
  for (const patch of [{ id: 124 }, { repository_id: 1 }, { head_repository_id: 1 }, { head_branch: 'other' }, { head_sha: 'd'.repeat(40) }]) {
    const value = fixture(); Object.assign(value.artifact.workflow_run, patch); rejects(() => verify(value));
  }
  for (const now of [NaN, Infinity, '2026-01-01']) rejects(() => verify({ ...fixture(), now }));
});

test('failures never echo caller-controlled data or accessor exceptions', () => {
  const value = fixture(); value.run.head_branch = 'SECRET';
  rejects(() => verify(value));
  const ref = make(seed);
  Object.defineProperty(ref, 'runId', { get() { throw new Error('SECRET'); } });
  rejects(() => parse(ref));
  rejects(() => make({ get runId() { throw new Error('SECRET'); } }));
  rejects(() => verify(null));
  rejects(() => verify({ get reference() { throw new Error('SECRET'); } }));
});

