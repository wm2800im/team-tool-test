import { createHash } from 'node:crypto';

const project = 'team-tool-test-data';
const releaseName = 'projects/' + project + '/releases/cloud.firestore';
const rulesetPattern = /^projects\/team-tool-test-data\/rulesets\/[A-Za-z0-9_-]+$/;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

export function backupRules(release, ruleset) {
  if (release?.name !== releaseName || !rulesetPattern.test(release.rulesetName) ||
      ruleset?.name !== release.rulesetName || !Array.isArray(ruleset.source?.files) ||
      !ruleset.source.files.length || ruleset.source.files.some(file =>
        typeof file?.name !== 'string' || typeof file.content !== 'string' || !file.content.trim()))
    throw new Error('Sauvegarde des règles TEST invalide');
  const bytes = JSON.stringify({ release, ruleset });
  return { bytes, sha256: hash(bytes) };
}

export function prepareRulesRollback({ bytes, sha256, current, deployedRuleset }) {
  if (hash(bytes) !== sha256) throw new Error('Empreinte de sauvegarde invalide');
  const { release, ruleset } = JSON.parse(bytes);
  backupRules(release, ruleset);
  if (!rulesetPattern.test(deployedRuleset) || current?.name !== releaseName ||
      current.rulesetName !== deployedRuleset || deployedRuleset === release.rulesetName)
    throw new Error('La release TEST active a changé');
  return { name: releaseName, rulesetName: release.rulesetName };
}

export async function rehearseRulesRollback({ readRelease, readRuleset, expectedRuleset, deployedRuleset, storeBackup }) {
  const initial = await readRelease();
  if (!rulesetPattern.test(expectedRuleset) || initial?.rulesetName !== expectedRuleset)
    throw new Error('Release initiale inattendue');
  const backup = backupRules(initial, await readRuleset(expectedRuleset));
  const stored = await storeBackup(backup);
  return prepareRulesRollback({
    bytes: stored,
    sha256: backup.sha256,
    current: await readRelease(),
    deployedRuleset
  });
}

// Adaptateur pur des fichiers déchiffrés du workflow : aucune lecture distante ni publication.
// L'empreinte attendue de SHA256SUMS doit provenir d'une référence indépendante de l'archive.
export function verifyRulesRollbackProvenance({
  releaseBytes, rulesetBytes, checksumsBytes, expectedChecksumsSha256,
  rollbackRuleset, targetRuleset, current, deployedRuleset
}) {
  if (![releaseBytes, rulesetBytes, checksumsBytes].every(value =>
      typeof value === 'string' || Buffer.isBuffer(value)) ||
      typeof expectedChecksumsSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(expectedChecksumsSha256) ||
      hash(checksumsBytes) !== expectedChecksumsSha256)
    throw new Error('Référence indépendante de sauvegarde invalide');
  const lines = checksumsBytes.toString().trimEnd().split(/\r?\n/);
  const sums = new Map();
  for (const line of lines) {
    const match = /^([a-f0-9]{64}) [ *](release\.json|ruleset\.json)$/.exec(line);
    if (!match || sums.has(match[2])) throw new Error('Manifeste de sauvegarde invalide');
    sums.set(match[2], match[1]);
  }
  if (lines.length !== 2 || sums.get('release.json') !== hash(releaseBytes) ||
      sums.get('ruleset.json') !== hash(rulesetBytes))
    throw new Error('Empreinte des fichiers de sauvegarde invalide');
  let release, ruleset;
  try {
    release = JSON.parse(releaseBytes.toString());
    ruleset = JSON.parse(rulesetBytes.toString());
  } catch {
    throw new Error('Fichiers de sauvegarde invalides');
  }
  const backup = backupRules(release, ruleset);
  if (!rulesetPattern.test(rollbackRuleset) || rollbackRuleset !== release.rulesetName ||
      targetRuleset?.name !== rollbackRuleset)
    throw new Error('Cible absente de la release sauvegardée');
  backupRules({ name: releaseName, rulesetName: targetRuleset.name }, targetRuleset);
  const savedSource = sourceFingerprint(ruleset.source.files);
  if (sourceFingerprint(targetRuleset.source.files) !== savedSource)
    throw new Error('Source cible différente de la sauvegarde');
  const plan = prepareRulesRollback({ ...backup, current, deployedRuleset });
  return { plan, checksumsSha256: expectedChecksumsSha256, sourceSha256: savedSource };
}

function sourceFingerprint(files) {
  const names = new Set();
  const normalized = files.map(file => {
    if (!file.name.trim() || names.has(file.name)) throw new Error('Fichiers source ambigus');
    names.add(file.name);
    return [file.name, file.content];
  }).sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  return hash(JSON.stringify(normalized));
}
