import { readFile, appendFile } from 'node:fs/promises';
import { parseRollbackArtifactReference, makeRollbackArtifactReference,
  verifyRollbackArtifactReference } from '../phase4-rollback-artifact.mjs';
import { verifyRulesRollbackProvenance } from '../phase4-rules-release.mjs';

const readJson = async path => JSON.parse(await readFile(path, 'utf8'));
try {
  const mode = process.argv[2];
  if (process.argv.length !== 3) throw new Error();
  if (mode === 'create-reference') {
    if (process.env.GITHUB_REPOSITORY !== 'wm2800im/team-tool-test') throw new Error();
    const reference = makeRollbackArtifactReference({
      runId: process.env.GITHUB_RUN_ID, runAttempt: process.env.GITHUB_RUN_ATTEMPT,
      headSha: process.env.GITHUB_SHA, artifactId: process.env.NEW_ARTIFACT_ID,
      artifactDigest: process.env.NEW_ARTIFACT_DIGEST,
      checksumsSha256: process.env.BACKUP_CHECKSUMS_SHA256
    });
    process.stdout.write(JSON.stringify(reference) + '\n');
  } else {
    const reference = parseRollbackArtifactReference(process.env.ROLLBACK_REFERENCE);
    if (mode === 'reference') {
      if (!process.env.GITHUB_OUTPUT) throw new Error();
      await appendFile(process.env.GITHUB_OUTPUT, [
        'run_id=' + reference.runId, 'run_attempt=' + reference.runAttempt,
        'artifact_id=' + reference.artifactId
      ].join('\n') + '\n', 'utf8');
    } else {
      verifyRollbackArtifactReference({
        reference, run: await readJson('rollback-run.json'), artifact: await readJson('rollback-artifact.json')
      });
      if (mode === 'backup' || mode === 'provenance') {
        if (!/^[A-Za-z0-9_-]+$/.test(process.env.PREVIOUS ?? '') ||
            !/^[A-Za-z0-9_-]+$/.test(process.env.EXPECTED ?? '')) throw new Error();
        const root = 'projects/team-tool-test-data';
        const rulesetBytes = await readFile('rollback-backup/ruleset.json');
        const deployedRuleset = root + '/rulesets/' + process.env.EXPECTED;
        const proof = verifyRulesRollbackProvenance({
          releaseBytes: await readFile('rollback-backup/release.json'), rulesetBytes,
          checksumsBytes: await readFile('rollback-backup/SHA256SUMS'),
          expectedChecksumsSha256: reference.checksumsSha256,
          rollbackRuleset: root + '/rulesets/' + process.env.PREVIOUS,
          // backup ne contrôle que les fichiers locaux ; provenance utilise les lectures API réelles.
          targetRuleset: mode === 'backup' ? JSON.parse(rulesetBytes) : await readJson('rollback-target.json'),
          current: mode === 'backup' ? { name: root + '/releases/cloud.firestore', rulesetName: deployedRuleset }
            : await readJson('rollback-current.json'),
          deployedRuleset
        });
        if (mode === 'provenance') process.stdout.write(JSON.stringify(proof.plan) + '\n');
      } else if (mode !== 'metadata') throw new Error();
    }
  }
} catch {
  process.stderr.write('Vérification de la preuve de retour arrière refusée.\n');
  process.exitCode = 1;
}
