import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const workflow = readFileSync(new URL('../.github/workflows/firebase-test-deploy.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const release = workflow.split('\n  release:\n')[1];

test('La correction conserve le déclenchement manuel TEST et la protection déclarée du job privilégié', () => {
  assert.ok(release);
  const gate = release.split('\n')[0];
  for (const required of [
    "github.repository_id == '1356239565'", "github.ref == 'refs/heads/main'",
    "github.event_name == 'workflow_dispatch'", "inputs.operation == 'publish'",
    "inputs.operation == 'rollback'", "vars.FIREBASE_TEST_RELEASE_APPROVED_ENVIRONMENT_READY == 'true'"
  ]) assert.ok(gate.includes(required), required);
  assert.match(release, /environment: firebase-test-rules/);
  assert.match(release, /needs: plan/);
  assert.match(release, /actions: read/);
  assert.doesNotMatch(release, /contents: write|actions: write/);
  assert.doesNotMatch(workflow.split('\n  release:\n')[0], /google-github-actions\/auth|firebaserules.googleapis.com/);
});

test('La référence et les fichiers sont vérifiés avant authentification, puis la cible avant PATCH', () => {
  const localProof = release.indexOf('node release-plan/scripts/phase4-rollback-proof.mjs backup');
  const auth = release.indexOf('- id: auth');
  assert.ok(localProof >= 0 && localProof < auth);
  assert.ok(release.indexOf('phase4-rollback-proof.mjs metadata') < localProof);
  assert.match(release, /artifact-ids: \$\{\{ steps.rollback_reference.outputs.artifact_id \}\}/);
  assert.match(release, /repository: wm2800im\/team-tool-test/);
  const proof = release.indexOf('phase4-rollback-proof.mjs provenance > rollback-plan.json');
  const patch = release.indexOf('request -X PATCH');
  assert.ok(proof > auth && proof < patch);
  assert.match(release, /next=\$\(jq -er \.rulesetName rollback-plan.json\)/);
  assert.doesNotMatch(release, /next="\$ROOT\/rulesets\/\$PREVIOUS"/);
  assert.doesNotMatch(release, /tar -xz -C rollback-backup/);
  assert.match(release, /tar -xzOf rollback.tar.gz/);
});

test('Les scripts Bash du workflow sont syntaxiquement valides sans les exécuter', t => {
  const lines = workflow.split('\n'), scripts = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] !== '        run: |') continue;
    const script = [];
    while (++i < lines.length && (/^ {10}/.test(lines[i]) || !lines[i].trim()))
      script.push(lines[i].slice(10));
    i--;
    scripts.push(script.join('\n'));
  }
  assert.ok(scripts.length >= 5);
  if (process.platform === 'win32') {
    t.skip('Bash absent du poste Windows ; contrôle obligatoire sur le runner Linux CI');
    return;
  }
  for (const script of scripts) {
    const result = spawnSync('bash', ['--noprofile', '--norc', '-n'], { input: script + '\n', encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
  }
});
