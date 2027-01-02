// Trusted checkout only. Git's private index never checks out or executes the candidate.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveFile } from './records.mjs';

function git(cwd, args, { allow = [0], input, index } = {}) {
  const env = { ...process.env, GIT_LITERAL_PATHSPECS: '1' };
  if (index) env.GIT_INDEX_FILE = index;
  const result = spawnSync('git', args, { cwd, input, env, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (!allow.includes(result.status)) throw Error('git ' + args[0] + ' failed (' + result.status + ')');
  return result;
}
const paths = text => text.split('\0').filter(Boolean);
const owned = file => file.startsWith('.github/workflows/') ||
  file === '.pr_agent.toml' || file === 'scripts/upload-plugins-gist.mjs';
const reviewOnly = new Set([
  'scripts/config-example.mjs',
  'docs/defaults.env.example',
  'danmu_api/utils/device-identity-util.js',
  'danmu_api/utils/hongguo-portable-sign.js',
  'danmu_api/utils/shumei-util.js',
]);
const protectedPath = file => reviewOnly.has(file) || /^(?:scripts\/sync\/|danmu_api\/(?:tests\/)?compat\/|danmu_api\/(?:downstream|search-reliability)\.test\.js$)/.test(file);
// Parse blobs on stdin. Never import untrusted files, loaders or package configuration.
function validSyntax(file, source) {
  const type = file.endsWith('.cjs') ? 'commonjs' : 'module';
  const check = spawnSync(process.execPath, ['--input-type=' + type, '--check'], {
    input: source, timeout: 10000, env: {}, stdio: ['pipe', 'ignore', 'ignore'],
  });
  return check.status === 0 && !check.error;
}

const regular = line => line.startsWith('100644 blob ');

function reconcile(run, dir, file, commits) {
  if (!(file === 'package.json' || file === 'README.md' || /^danmu_api\/.+\.js$/.test(file))) return null;
  const names = ['fork', 'base', 'upstream'];
  for (const [i, commit] of commits.entries()) {
    if (!regular(run(['ls-tree', commit, '--', file]))) return null;
    const data = run(['show', commit + ':' + file]);
    if (/^(<{7}|>{7}|={7}|\|{7})/m.test(data) || data.includes('\uFFFD') || data.includes('\0')) return null;
    writeFileSync(join(dir, names[i]), data);
  }
  const merged = run(['merge-file', '-p', '--diff3', ...names.flatMap(n => ['-L', n]),
    ...names.map(n => join(dir, n))], { allow: Array.from({ length: 128 }, (_, i) => i) });
  return resolveFile(file, merged);
}

export function plan(cwd, local, remote) {
  const run = (args, opts) => git(cwd, args, opts).stdout;
  const sha = ref => run(['rev-parse', '--verify', '--end-of-options', ref + '^{commit}']).trim();
  const main = sha(local), upstream = sha(remote);
  const bases = run(['merge-base', '--all', main, upstream]).trim().split('\n');
  if (bases.length !== 1) throw Error('Ambiguous merge base');
  const base = bases[0];
  const result = { main, upstream, base, conflicts: [], preserved: [], adapted: [], blocked: [], invalid: [], changed: [] };
  if (base === upstream) return { ...result, state: 'aligned' };

  const diff = (a, b) => paths(run(['diff', '--no-renames', '--name-only', '-z', a, b, '--']));
  const incoming = diff(base, upstream);
  if (incoming.some(p => !/^[\p{L}\p{N}._/ @()+-]+$/u.test(p))) throw Error('Unsupported upstream path');
  const merge = git(cwd, ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', main, upstream], { allow: [0, 1] });
  const [tree, ...conflicts] = paths(merge.stdout);
  if (!/^[a-f0-9]{40}$/.test(tree) || Boolean(conflicts.length) !== Boolean(merge.status)) throw Error('Invalid merge-tree result');
  result.conflicts = conflicts;
  result.preserved = incoming.filter(owned);
  const blocked = new Set(incoming.filter(protectedPath));
  const dir = mkdtempSync(join(tmpdir(), 'danmu-merge-'));
  const index = join(dir, 'index');
  try {
    run(['read-tree', tree], { index });
    for (const file of new Set([...result.preserved, ...conflicts])) {
      if (owned(file)) {
        // Also discard newly added upstream publishers on otherwise clean merges.
        const entry = run(['ls-tree', main, '--', file]);
        if (entry && !regular(entry)) { blocked.add(file); continue; }
        if (entry) run(['restore', '--source=' + main, '--staged', '--', file], { index });
        else run(['update-index', '--force-remove', '--', file], { index });
      } else {
        if (blocked.has(file)) continue;
        const value = reconcile(run, dir, file, [main, base, upstream]);
        if (value === null) { blocked.add(file); continue; }
        const blob = run(['hash-object', '-w', '--stdin'], { input: value }).trim();
        run(['update-index', '--add', '--cacheinfo', '100644', blob, file], { index });
        result.adapted.push(file);
      }
    }
    const candidate = run(['write-tree'], { index }).trim();
    result.changed = diff(main, candidate);
    for (const path of result.changed) {
      if (owned(path) || protectedPath(path)) blocked.add(path);
      if (blocked.has(path) || !/\.[cm]?js$/.test(path)) continue;
      const entry = run(['ls-tree', candidate, '--', path]);
      if (!entry) continue; // deletion
      if (!/^100(?:644|755) blob /.test(entry) ||
          !validSyntax(path, run(['show', candidate + ':' + path]))) {
        result.invalid.push(path);
        blocked.add(path);
      }
    }
    result.blocked = [...blocked].sort();
    if (blocked.size) return { ...result, state: 'review', resolutionTree: candidate };
    // Only a draft may be produced, including for clean merges. Keep both parents.
    return { ...result, state: 'draft', tree: candidate };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
