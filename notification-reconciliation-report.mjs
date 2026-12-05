import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const hash = value => createHash('sha256').update(value).digest('hex');
const isHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const isId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const intentKeys = ['schemaVersion', 'index', 'status', 'recipientCount', 'recipientHashes', 'manifestSha256'];
const receiptKeys = [...intentKeys, 'acceptedCount', 'rejectedCount', 'responses'];
const keysAllowed = (value, allowed) => value && typeof value === 'object' &&
  !Array.isArray(value) && Object.keys(value).every(key => allowed.includes(key));

// Analyse d'un export local uniquement. Aucune connexion, écriture ou décision de reprise.
export function reportNotificationReconciliation(input) {
  const issues = new Set();
  const fail = code => issues.add(code);
  const request = input?.request;
  const state = ['pending', 'processing', 'needs_review', 'sent'].includes(request?.status)
    ? request.status : 'unknown';
  const base = { schemaVersion: 1, requestState: state, evidenceScope: 'observed_batches_only',
    completenessProven: false, requiresReview: true, canRetry: false, deliveryProven: false };
  if (!isId(input?.teamId) || !/^[a-z0-9][a-z0-9_-]*$/.test(input.teamId) ||
      !isId(input?.requestId) || state === 'unknown' ||
      typeof request?.title !== 'string' || !request.title.trim() ||
      typeof request?.body !== 'string' || !request.body.trim() ||
      !Array.isArray(input?.batches) || input.batches.length > 1000)
    return { ...base, integrity: 'invalid', counts: null, issues: ['invalid_input'] };
  const batches = input.batches;
  if (!isId(request.attemptId))
    return { ...base, integrity: batches.length ? 'invalid' : 'unavailable', counts: null,
      issues: [batches.length ? 'missing_attempt' : 'no_attempt_evidence'] };
  const counts = { observedBatches: batches.length, observedRecipients: 0, acceptedByTransport: 0,
    rejectedByTransport: 0, unknown: 0 };
  const seen = new Set();
  const indices = new Set();
  for (const row of batches) {
    const data = row?.data;
    if (!data || !Number.isInteger(data.index) || data.index < 0 || data.index >= 1000 ||
        row.path !== 'teams/' + input.teamId + '/notificationRequests/' + input.requestId +
          '/attempts/' + request.attemptId + '/batches/' + String(data.index).padStart(6, '0') ||
        indices.has(data.index)) {
      fail('invalid_batch_scope_or_index');
      continue;
    }
    indices.add(data.index);
    const acknowledged = ['acknowledged', 'partial'].includes(data.status);
    if (!keysAllowed(data, acknowledged ? receiptKeys : intentKeys) || data.schemaVersion !== 1 ||
        !['prepared', 'acknowledged', 'partial', 'invalid_ack'].includes(data.status) ||
        !Number.isInteger(data.recipientCount) || data.recipientCount < 1 || data.recipientCount > 500 ||
        !Array.isArray(data.recipientHashes) || data.recipientHashes.length !== data.recipientCount ||
        !Array.from(data.recipientHashes).every(isHash) || !isHash(data.manifestSha256)) {
      fail('invalid_batch_schema');
      continue;
    }
    for (const recipient of data.recipientHashes) {
      if (seen.has(recipient)) fail('duplicate_recipient');
      seen.add(recipient);
    }
    const expected = hash(JSON.stringify([
      input.teamId, input.requestId, request.attemptId, data.index, data.recipientHashes,
      hash(JSON.stringify([request.title, request.body]))
    ]));
    if (expected !== data.manifestSha256) {
      fail('manifest_mismatch');
      continue;
    }
    counts.observedRecipients += data.recipientCount;
    if (!acknowledged) {
      counts.unknown += data.recipientCount;
      continue;
    }
    if (!Array.isArray(data.responses) || data.responses.length !== data.recipientCount ||
        !Array.from(data.responses).every(response =>
          keysAllowed(response, ['accepted', 'messageIdSha256']) && typeof response.accepted === 'boolean' &&
          (response.messageIdSha256 === undefined ||
            (response.accepted && isHash(response.messageIdSha256))))) {
      fail('invalid_receipt_schema');
      continue;
    }
    const accepted = data.responses.filter(response => response.accepted).length;
    const rejected = data.recipientCount - accepted;
    if (data.acceptedCount !== accepted || data.rejectedCount !== rejected ||
        (data.status === 'acknowledged' && rejected !== 0) || (data.status === 'partial' && rejected === 0)) {
      fail('receipt_count_mismatch');
      continue;
    }
    counts.acceptedByTransport += accepted;
    counts.rejectedByTransport += rejected;
  }
  for (let i = 0; i < batches.length; i++) if (!indices.has(i)) fail('missing_batch');
  if (state === 'needs_review') {
    const confirmed = request.confirmedRecipientCount;
    const uncertain = request.uncertainRecipientCount;
    const remaining = request.remainingRecipientCount;
    if (![confirmed, uncertain, remaining].every(value => Number.isSafeInteger(value) && value >= 0) ||
        uncertain < 1 || uncertain > 500 || confirmed % 500 !== 0 ||
        !Number.isSafeInteger(confirmed + uncertain + remaining) ||
        counts.observedRecipients !== confirmed + uncertain || counts.acceptedByTransport < confirmed)
      fail('review_evidence_mismatch');
  }
  if (state === 'sent' && (!Number.isInteger(request.recipientCount) || request.recipientCount < 0 ||
      request.recipientCount !== counts.observedRecipients || counts.unknown ||
      counts.rejectedByTransport)) fail('sent_evidence_mismatch');
  if (!issues.size && !batches.length && !(state === 'sent' && request.recipientCount === 0))
    return { ...base, integrity: 'unavailable', counts: null, issues: ['no_batch_evidence'] };
  return { ...base, integrity: issues.size ? 'invalid' : 'valid',
    counts: issues.size ? null : counts, issues: [...issues].sort() };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw new Error();
    const bytes = await readFile(process.argv[2]);
    const report = reportNotificationReconciliation(JSON.parse(bytes.toString('utf8')));
    process.stdout.write(JSON.stringify({ ...report, inputSha256: hash(bytes) }, null, 2) + '\n');
    if (report.integrity !== 'valid') process.exitCode = 2;
  } catch {
    // Ne jamais recopier un chemin privé, une erreur brute ou le contenu de l'export.
    process.stderr.write('{"error":"input_unreadable_or_invalid"}\n');
    process.exitCode = 2;
  }
}
