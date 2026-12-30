// Controlled experiment on the v1.23.0 registry, independent of historical PR runs.
// This tests textual integration, not source availability or protocol compatibility.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const file = 'danmu_api/sources/registry.js';
const snapshot = ref => execFileSync('git', ['show', ref + ':' + file], { encoding: 'utf8' });
const upstream = snapshot('81c7bb17c7fb27c6f58a8236e7b0a8bd771fc719');
const before = snapshot('11b2635532d6a49641c1966c2ba7118e2bc97779');
const local = readFileSync(file, 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'danmu-registry-'));
const path = name => join(dir, name);
try {
  writeFileSync(path('base'), upstream);
  writeFileSync(path('before'), before);
  writeFileSync(path('after'), local);
  let total = 0;
  const clean = { before: 0, after: 0 };
  for (const [line, name] of upstream.matchAll(/^import (\w+Source) from '\.\/[\w-]+\.js';$/gm)) {
    const row = upstream.split('\n').find(l => l.includes('new ' + name + '()') && l.endsWith(' },'));
    if (!row) continue;
    total++;
    const candidate = upstream
      .replace(line, line + "\nimport ExtraSource from './extra.js';")
      .replace(row, row + "\n  { key: 'extra', logName: '', factory: () => new ExtraSource(), deps: [], displayName: 'Extra' },");
    writeFileSync(path('incoming'), candidate);
    for (const tag of Object.keys(clean)) {
      const result = spawnSync('git', ['merge-file', '-p', path(tag), path('base'), path('incoming')], { encoding: 'utf8' });
      if (result.error || result.status == null || result.status > 127) throw Error('Cannot replay registry edit');
      if (result.status) continue;
      if (result.stdout.split("key: 'extra'").length !== 2 || result.stdout.split('import ExtraSource').length !== 2) {
        throw Error('Unexpected registry output');
      }
      clean[tag]++;
    }
  }
  if (!total) throw Error('Missing fixture');
  console.log(JSON.stringify({ total, clean }));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
