// Join observations with explicit maintainer verdicts. A merge by itself is not
// evidence that a change would have been safe without review.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { validSha } from './release.mjs';

export function tally(records, verdicts) {
  const latest = new Map();
  for (const record of records) {
    if (!validSha(record?.head) || record.mode !== 'shadow' || record.schema !== 1 ||
        !['blocked', 'manual', 'would-qualify'].includes(record.decision)) throw Error('Unexpected observation');
    latest.set(record.head, record);
  }
  const count = { candidates: latest.size, pending: 0, judged: 0, falsePositive: 0, falseNegative: 0, rollbacks: 0 };
  for (const [sha, record] of latest) {
    const verdict = verdicts[sha];
    if (!verdict) { count.pending++; continue; }
    if (typeof verdict.eligible !== 'boolean' || typeof verdict.rolledBack !== 'boolean') throw Error('Invalid verdict for ' + sha);
    const qualify = record.decision === 'would-qualify';
    count.judged++;
    if (qualify && !verdict.eligible) count.falsePositive++;
    if (!qualify && verdict.eligible) count.falseNegative++;
    if (verdict.rolledBack) count.rollbacks++;
  }
  return count;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const lines = readFileSync(process.argv[2], 'utf8').split(/\r?\n/);
  const prefix = 'release-observation ';
  const rows = lines.filter(line => line.includes(prefix)).map(line => JSON.parse(line.slice(line.indexOf(prefix) + prefix.length)));
  console.log(JSON.stringify(tally(rows, JSON.parse(readFileSync(process.argv[3], 'utf8'))), null, 2));
}
