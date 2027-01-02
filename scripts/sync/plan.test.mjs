import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { plan } from './plan.mjs';
import { mergeRecords, resolveFile } from './records.mjs';

const cli = fileURLToPath(new URL('cli.mjs', import.meta.url));
const workflow = '.github/workflows/test.yml';
const publisher = '.github/workflows/build-plugins.yml';
const api = 'danmu_api/apis/favorite-api.js';
const a = "import { a } from './one.js';", b = "import { b } from './two.js';";
const aa = a.replace(' a ', ' a, c '), bb = b.replace(' b ', ' b, d ');
const body = (x, y) => [x, y, 'export const example = true;', ''].join('\n');

function fixture(t, base, fork, upstream) {
  const cwd = mkdtempSync(join(tmpdir(), 'test-sync-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const commit = changes => {
    for (const [name, value] of Object.entries(changes)) {
      const path = join(cwd, name);
      mkdirSync(dirname(path), { recursive: true });
      if (value === null) rmSync(path);
      else writeFileSync(path, value);
    }
    git('add', '-A');
    git('commit', '-qm', 'fixture', '--allow-empty');
  };
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  commit(base);
  git('branch', 'upstream');
  commit(fork);
  git('switch', '-q', 'upstream');
  commit(upstream);
  git('switch', '-q', 'main');
  const invoke = (mode, env = {}) => execFileSync(process.execPath, [cli, 'main', 'upstream', mode],
    { cwd, encoding: 'utf8', env: { ...process.env, ...env }, stdio: 'pipe' });
  return { cwd, git, invoke, inspect: () => plan(cwd, 'main', 'upstream') };
}

test('clean change and no change are distinct, no checkout or write to main', t => {
  const { cwd, git, inspect } = fixture(t, {}, { 'local.md': 'local' }, { 'new.md': 'new' });
  const before = git('rev-parse', 'HEAD');
  const r = inspect();
  assert.equal(r.state, 'draft');
  assert.deepEqual(r.changed, ['new.md']);
  assert.equal(git('rev-parse', 'HEAD'), before);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(plan(cwd, 'main', 'main^').state, 'aligned');
  assert.throws(() => plan(cwd, 'main', 'missing'), /rev-parse/);
});

test('adjacent edits and automation conflicts produce a two-parent proposal without executing upstream', t => {
  const { cwd, git, invoke, inspect } = fixture(t, { [api]: body(a,b), [workflow]: 'base' },
    { [api]: body(aa,b), [workflow]: 'fork' },
    { [api]: body(a,bb), [workflow]: 'upstream', [publisher]: 'publish', 'scripts/upload-plugins-gist.mjs': 'throw Error()' });
  const before = git('rev-parse', 'HEAD');
  const r = inspect();
  assert.equal(r.state, 'draft');
  assert.deepEqual(r.adapted, [api]);
  assert.deepEqual(r.changed, [api]);
  assert.equal(git('show', r.tree + ':' + api), body(aa,bb).trim());
  assert.equal(git('show', r.tree + ':' + workflow), 'fork');
  assert.equal(git('ls-tree', r.tree, publisher), '');
  const output = join(cwd, '.git', 'outputs');
  invoke('--prepare', { GITHUB_STEP_SUMMARY: output + '.md', GITHUB_OUTPUT: output, RUNNER_TEMP: join(cwd, '.git') });
  const head = readFileSync(output, 'utf8').match(/head_sha=([a-f0-9]{40})/)[1];
  assert.equal(git('show', '-s', '--format=%P', head), before + ' ' + r.upstream);
  assert.equal(git('rev-parse', 'HEAD'), before);
  assert.equal(plan(cwd, head, r.upstream).state, 'aligned');
});

test('blocked merge can only be staged on a clean review branch, retaining all unresolved records', t => {
  const same = 'danmu_api/apis/dandan-api.js';
  const { git, invoke, inspect, cwd } = fixture(t, { [api]: body(a,b), [same]: 'base', [workflow]: 'base' },
    { [api]: body(aa,b), [same]: 'ours', [workflow]: 'ours' },
    { [api]: body(a,bb), [same]: 'theirs', [workflow]: 'theirs', [publisher]: 'publish' });
  const r = inspect();
  assert.equal(r.state, 'review');
  assert.equal(r.tree, undefined);
  assert.deepEqual(r.blocked, [same]);
  assert.throws(() => invoke('--stage'));
  git('switch', '-qc', 'review/fixture');
  writeFileSync(join(cwd, 'dirty'), 'human input');
  assert.throws(() => invoke('--stage'));
  rmSync(join(cwd, 'dirty'));
  invoke('--stage');
  assert.equal(git('diff', '--name-only', '--diff-filter=U'), same);
  assert.equal(git('show', ':' + api), body(aa,bb).trim());
  assert.equal(git('show', ':' + workflow), 'ours');
  assert.equal(git('ls-files', publisher), '');
  assert.throws(() => invoke('--stage'));
});

test('even clean changes cannot overwrite the fork integration engine or protected tests', t => {
  const paths = ['scripts/sync/plan.mjs', 'danmu_api/compat/episode-policy.js',
    'danmu_api/downstream.test.js', 'danmu_api/utils/device-identity-util.js'];
  const { inspect } = fixture(t, {}, {}, Object.fromEntries(paths.map(p => [p, 'new'])));
  assert.deepEqual(inspect().blocked, paths.sort());
});

test('same-field edits, deletions, duplicate keys, moves and unrecognized syntax stay unresolved', () => {
  for (const [base, left, right] of [
    [[a], [aa], [a.replace(' a ', ' x ')]], [[a,b], [a], [aa,b]],
    [[a], [a,b], [a,bb]], [[a,b], [b,a], [aa,b]], [[a], [a,a], [a]],
    [[], ['execute()'], [b]], [[a], [], [aa]],
  ]) assert.equal(mergeRecords(api, base, left, right), null);
  assert.equal(resolveFile(api, '<<<<<<< fork\nnot complete\n'), null);
});

test('config insertions, test commands and source keys can merge only when independent', () => {
  const setting = key => "      '" + key + "': { category: 'source' },";
  const order = setting('SOURCE_ORDER');
  const fallback = setting('SOURCE_FALLBACK_ORDER');
  const channels = setting('SOURCE_CHANNELS');
  assert.deepEqual(mergeRecords('danmu_api/configs/envs.js', [order], [order, fallback], [order, channels]), [order, fallback, channels]);
  const test = '    "test": "node --test",', local = '    "test": "node --test --test-concurrency=1",';
  const verify = '    "verify": "node verify.js",';
  assert.deepEqual(mergeRecords('package.json', [test], [local], [test,verify]), [local,verify]);
  const row = key => "  { key: '" + key + "', deps: [] },";
  assert.deepEqual(mergeRecords('danmu_api/sources/registry.js', [], [row('local')], [row('jcy')]), [row('local'), row('jcy')]);
});

test('preview status must belong to the exact candidate and configured project', async () => {
  const { previewStatus } = await import('./preview.mjs');
  const sha = 'a'.repeat(40);
  const ok = { context: 'Vercel', state: 'success', target_url: 'https://vercel.com/genn3/danmu-api/Ab1' };
  const check = (...statuses) => previewStatus({ sha, statuses }, sha);
  assert.equal(check(ok), 'ready');
  assert.equal(check(), 'unknown');
  assert.equal(check(ok, ok), 'unknown');
  assert.equal(check({ ...ok, state: 'pending' }), 'pending');
  assert.equal(check({ ...ok, state: 'error' }), 'failed');
  assert.equal(check({ ...ok, target_url: 'https://vercel.com/other/danmu-api/Ab1' }), 'unknown');
  assert.equal(previewStatus({ sha, statuses: [ok] }, 'b'.repeat(40)), 'unknown');
});

test('inspection maps clean and conflicting files to compatible modules and runnable tests once', t => {
  const source = 'danmu_api/sources/hongguo.js';
  const { invoke, inspect } = fixture(t, { [source]: 'base' }, { [source]: 'ours' }, {
    [source]: 'theirs', 'danmu_api/sources/maiduidui-web.js': 'new',
    'danmu_api/apis/dandan-api.js': 'new', 'danmu_api/sources/registry.js': 'new',
  });
  const report = invoke('--inspect');
  assert.equal(inspect().state, 'review');
  for (const name of ['HONGGUO-001', '埋堆堆', 'MATCH-001', 'SEARCH-001']) assert.ok(report.includes(name));
  const command = report.split('\n').find(line => line.startsWith('node --test '));
  const tests = command.split(' ').slice(3);
  assert.ok(tests.length >= 10);
  assert.equal(new Set(tests).size, tests.length);
  for (const filename of tests) {
    const file = new URL('../../' + filename, import.meta.url);
    assert.ok(readFileSync(file, 'utf8').length, filename);
  }
});

test('an unrelated change does not trigger compatibility hints or change the draft decision', t => {
  const { invoke, inspect } = fixture(t, {}, {}, { 'docs/notes.md': 'notes' });
  assert.equal(inspect().state, 'draft');
  assert.doesNotMatch(invoke('--inspect'), /兼容性核对建议/);
});

test('a clean text merge can still declare logUrl twice, and checking never executes candidate code', t => {
  const file = 'danmu_api/utils/http-util.js';
  const gap = "throw Error('never run');\n// a\n// b\n// c\n";
  const { inspect, git, invoke, cwd } = fixture(t, { [file]: gap },
    { [file]: "const logUrl = 'local';\n" + gap }, { [file]: gap + "const logUrl = 'remote';\n" });
  const report = inspect();
  assert.deepEqual(report.conflicts, []);
  assert.deepEqual(report.invalid, [file]);
  assert.equal(report.state, 'review');
  invoke('--prepare', { GITHUB_OUTPUT: join(cwd, 'output'), GITHUB_STEP_SUMMARY: join(cwd, 'summary'), RUNNER_TEMP: cwd });
  const record = JSON.parse(readFileSync(join(cwd, 'upstream-report.json'), 'utf8'));
  assert.deepEqual(record.blocked, [file]);
  assert.equal(record.main, git('rev-parse', 'main'));
  assert.doesNotMatch(readFileSync(join(cwd, 'output'), 'utf8'), /head_sha/);
});

test('stage keeps both deleted publishers absent while leaving real code conflicts untouched', t => {
  const upload = 'scripts/upload-plugins-gist.mjs';
  const base = { [publisher]: 'old', [upload]: 'old', [api]: 'old' };
  const { git, invoke } = fixture(t, base, { [publisher]: null, [upload]: null, [api]: 'ours' },
    { [publisher]: 'changed', [upload]: 'changed', [api]: 'remote' });
  git('switch', '-qc', 'review/fixture');
  invoke('--stage');
  assert.equal(git('diff', '--name-only', '--diff-filter=U'), api);
  assert.equal(git('ls-files', publisher, upload), '');
});

test('source overlays accept only the unchanged upstream default and no other fork edits', async () => {
  const { renderLoon, mergeLoonNote } = await import('./source-labels.mjs');
  const base = ['插件参数：留空与 Docker 一致、默认 `douban,360,renren,hanjutv` 4 源 /admin'];
  const fork = [base[0].replace('douban,360,renren,hanjutv` 4', 'tencent,iqiyi,youku,imgo,bilibili,migu` 6')];
  assert.deepEqual(mergeLoonNote(base, fork, [base[0].replace('/admin', '/')]), [fork[0].replace('/admin', '/')]);
  assert.equal(mergeLoonNote(base, [fork[0] + 'extra'], base), null);
  assert.equal(mergeLoonNote(base, fork, [base[0].replace('douban', 'new')]), null);
  const template = '#!desc=v1 留空=Docker 默认 2 源 a,b，管理 UI /\nsources = input,"",desc=留空=Docker默认2源(a,b)';
  assert.match(renderLoon(template), /默认 6 源 tencent,iqiyi,youku,imgo,bilibili,migu，管理 UI \/\n.*默认6源/);
  assert.throws(() => renderLoon(template + '\n' + template));
  assert.throws(() => renderLoon('unknown'));
});
