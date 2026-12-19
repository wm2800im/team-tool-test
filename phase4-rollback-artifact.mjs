const REPOSITORY = 'wm2800im/team-tool-test';
const REPOSITORY_ID = '1356239565';
const WORKFLOW_ID = '418171446';
const WORKFLOW_PATH = '.github/workflows/firebase-test-deploy.yml';
const FIELDS = ['schemaVersion', 'repository', 'runId', 'runAttempt', 'headSha', 'artifactId', 'artifactName', 'artifactDigest', 'checksumsSha256'];
const fail = () => { throw new Error('Invalid rollback artifact reference or metadata'); };
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const id = value => typeof value === 'string' && /^[1-9][0-9]{0,14}$/.test(value) && Number.isSafeInteger(Number(value));
const apiId = (value, expected) => (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? String(value) : value) === expected;

/** Parse an exact, versioned reference without retaining caller-owned objects. */
export function parseRollbackArtifactReference(input) {
  try {
    const value = typeof input === 'string' ? JSON.parse(input) : input;
    if (!record(value) || Reflect.ownKeys(value).length !== FIELDS.length || FIELDS.some(key => !Object.hasOwn(value, key))) fail();
    const result = Object.fromEntries(FIELDS.map(key => [key, value[key]]));
    if (result.schemaVersion !== 1 || result.repository !== REPOSITORY ||
        !id(result.runId) || !id(result.runAttempt) || !id(result.artifactId) ||
        typeof result.headSha !== 'string' || !/^[0-9a-f]{40}$/.test(result.headSha) ||
        typeof result.artifactDigest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(result.artifactDigest) ||
        typeof result.checksumsSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(result.checksumsSha256) ||
        result.artifactName !== `firebase-test-rules-backup-${result.runId}-${result.runAttempt}`) fail();
    return result;
  } catch { fail(); }
}

export function makeRollbackArtifactReference(input) {
  try {
    if (!record(input)) fail();
    const { runId, runAttempt, headSha, artifactId, artifactDigest, checksumsSha256 } = input;
    return parseRollbackArtifactReference({
      schemaVersion: 1, repository: REPOSITORY, runId, runAttempt, headSha, artifactId,
      artifactName: `firebase-test-rules-backup-${runId}-${runAttempt}`,
      artifactDigest: typeof artifactDigest === 'string' && /^[0-9a-f]{64}$/.test(artifactDigest) ? `sha256:${artifactDigest}` : artifactDigest,
      checksumsSha256,
    });
  } catch { fail(); }
}

/** Verify caller-supplied GitHub REST metadata; performs no I/O. */
export function verifyRollbackArtifactReference(input = {}) {
  try {
    const { reference, run, artifact, now = Date.now() } = input;
    const ref = parseRollbackArtifactReference(reference);
    const repositoryMatches = repo => record(repo) && apiId(repo.id, REPOSITORY_ID) && repo.full_name === REPOSITORY;
    if (!record(run) || !apiId(run.id, ref.runId) || !apiId(run.run_attempt, ref.runAttempt) ||
        !apiId(run.workflow_id, WORKFLOW_ID) ||
        (run.path !== WORKFLOW_PATH && run.path !== `${WORKFLOW_PATH}@refs/heads/main`) ||
        run.event !== 'workflow_dispatch' || run.status !== 'completed' || run.conclusion !== 'success' ||
        run.head_branch !== 'main' || run.head_sha !== ref.headSha ||
        !repositoryMatches(run.repository) || !repositoryMatches(run.head_repository)) fail();
    const linked = artifact?.workflow_run;
    const expires = typeof artifact?.expires_at === 'string' ? Date.parse(artifact.expires_at) : NaN;
    if (!record(artifact) || !apiId(artifact.id, ref.artifactId) || artifact.name !== ref.artifactName ||
        artifact.digest !== ref.artifactDigest || artifact.expired !== false ||
        typeof now !== 'number' || !Number.isFinite(now) || !Number.isFinite(expires) || expires <= now ||
        !record(linked) || !apiId(linked.id, ref.runId) || !apiId(linked.repository_id, REPOSITORY_ID) ||
        !apiId(linked.head_repository_id, REPOSITORY_ID) || linked.head_branch !== 'main' || linked.head_sha !== ref.headSha) fail();
    return ref;
  } catch { fail(); }
}

