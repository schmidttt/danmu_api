import test from 'node:test';
import assert from 'node:assert/strict';
import { assess, docsOnly, repo, upstreamRepo, smoke } from './release.mjs';
import { tally } from './outcomes.mjs';
import { collect } from './observe.mjs';

const main = 'a'.repeat(40), upstream = 'b'.repeat(40), head = 'c'.repeat(40);
const input = { main, upstream, head, repository: repo, branch: 'automation/upstream-' + upstream.slice(0, 12),
  number: '17', testId: '18', dockerId: '19' };
const owner = { full_name: repo };
const creator = { login: 'vercel[bot]' };
const url = n => 'https://danmu-abcdef00' + n + '-genn3.vercel.app';
const version = { version: '1.23.0' };
const diff = ':100644 100644 ' + main + ' ' + head + ' M\0docs/guide.md\0';
const git = args => ({ 'rev-parse': main, show: main + ' ' + upstream, diff })[args[0]];

function responses() {
  const map = new Map();
  const put = (path, value) => map.set(repo + '/' + path, value);
  put('git/ref/heads/main', { object: { sha: main } });
  map.set(upstreamRepo + '/git/ref/heads/main', { object: { sha: upstream } });
  put('pulls/17', { state: 'open', draft: true, head: { repo: owner, sha: head, ref: input.branch },
    base: { repo: owner, sha: main, ref: 'main' } });
  for (const id of [18, 19]) {
    const path = 'actions/runs/' + id;
    put(path, { id, repository: owner, head_repository: owner, head_sha: head, head_branch: input.branch,
      event: 'workflow_dispatch', status: 'completed', conclusion: 'success', run_attempt: 1,
      path: '.github/workflows/' + (id === 18 ? 'test.yml' : 'docker-image.yml') });
    const names = id === 18 ? ['test'] : ['validate (ubuntu-24.04, linux/amd64)', 'validate (ubuntu-24.04-arm, linux/arm64)'];
    const steps = id === 18 ? ['Check generated configuration reference', 'Run upstream and downstream tests',
      'Build and smoke-test standalone Forward widget', 'Replay fork integrations on real Git history'] :
      ['Build Docker image without publishing', 'Smoke-test image imports'];
    put(path + '/jobs?filter=latest&per_page=100', { total_count: names.length, jobs: names.map(name => ({
      name, head_sha: head, run_id: id, run_attempt: 1, conclusion: 'success',
      steps: steps.map(name => ({ name, conclusion: 'success' })),
    })) });
  }
  put('commits/' + head + '/status', { sha: head, statuses: [{ context: 'Vercel', state: 'success',
    target_url: 'https://vercel.com/genn3/danmu-api/Abc' }] });
  for (const [id, environment, sha] of [[1, 'Preview', head], [2, 'Production', main]]) {
    put('deployments?environment=' + environment + (id === 1 ? '&sha=' + sha : '') + '&per_page=1',
      [{ creator, environment, sha, id }]);
    put('deployments/' + id + '/statuses?per_page=1', [{ creator, state: 'success', environment_url: url(id),
      deployment_url: 'https://api.github.com/repos/' + repo + '/deployments/' + id }]);
  }
  return map;
}

const sample = () => collect(input, path => responses().get(path), git, async () => true);

test('complete documentation-only observation never grants merge permission', async () => {
  const evidence = await sample();
  assert.deepEqual(assess(input, evidence), { mode: 'shadow', scope: 'docs', decision: 'would-qualify', allowMerge: false, missing: [] });
  for (const path of ['danmu_api/worker.js', 'docs/key.js', '.github/workflows/test.yml', 'docs/../README.md', 'docs/name\n.md']) {
    const result = assess(input, { ...evidence, diff: diff.replace('docs/guide.md', path) });
    assert.equal(result.decision, 'manual');
    assert.equal(result.allowMerge, false);
  }
});

test('mode changes, deletes, malformed or empty git data never qualify for the documentation trial', () => {
  for (const raw of [null, '', diff.trimEnd().slice(0, -1), diff.replace('100644', '120000'),
    diff.replace(' M', ' D'), diff.replace('100644', '100755'), diff + 'extra\0']) assert.equal(docsOnly(raw), false);
  assert.equal(docsOnly(diff + diff.replace('docs/guide.md', 'README.md')), true);
});

test('reject stale heads, wrong job provenance, partial matrices and missing deployment evidence', async () => {
  const cases = [
    ['main', e => e.mainNow = upstream], ['upstream', e => e.upstreamNow = main],
    ['candidate', e => e.pr.head.sha = main], ['candidate', e => e.pr.state = 'closed'],
    ['parents', e => e.parents = upstream + ' ' + main],
    ['tests', e => e.validation.info.head_sha = main], ['tests', e => e.validation.info.conclusion = 'failure'],
    ['tests', e => e.validation.info.event = 'pull_request'], ['tests', e => e.validation.results.jobs[0].steps.pop()],
    ['docker', e => e.docker.results.jobs[1].run_attempt++], ['docker', e => e.docker.results.jobs.pop()],
    ['docker', e => e.docker.results.jobs[0].steps[1].conclusion = 'skipped'],
    ['preview', e => e.status.sha = main], ['preview', e => e.preview.sha = main],
    ['anonymous', e => e.preview.smoke = false], ['rollback', e => e.rollback = null],
    ['rollback', e => e.rollback.id = e.preview.id], ['rollback', e => e.rollback.smoke = false],
  ];
  for (const [expected, change] of cases) {
    const evidence = await sample();
    change(evidence);
    const result = assess(input, evidence);
    assert.equal(result.decision, 'blocked');
    assert.ok(result.missing.includes(expected), expected);
    assert.equal(result.allowMerge, false);
  }
  assert.equal(assess(input, {}).decision, 'blocked');
});

test('foreign deployments, aliases and wrong environments are rejected before probing', async () => {
  for (const patch of [{ environment_url: 'https://danmu-api-abcdef001-genn3.vercel.app' }, { environment_url: url(1) + '.example.net' }, { environment_url: 'https://danmu-api-git-main-genn3.vercel.app' },
    { creator: { login: 'other' } }, { state: 'pending' }, { deployment_url: 'https://api.github.com/repos/other' }]) {
    const map = responses();
    Object.assign(map.get(repo + '/deployments/1/statuses?per_page=1')[0], patch);
    const visited = [];
    const evidence = await collect(input, path => map.get(path), git, async origin => visited.push(origin));
    assert.deepEqual(visited, [url(2)]);
    assert.equal(evidence.preview, null);
  }
  assert.deepEqual(await collect({ ...input, head: '--help' }, assert.fail, assert.fail, assert.fail), {});
});

test('anonymous smoke requires real app 401 responses, no credentials and no redirects', async () => {
  const request = async (target, options) => {
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers, undefined);
    if (target.pathname === '/') return new Response('ok', { headers: { 'content-type': 'text/html' } });
    if (target.pathname === '/api/config') return Response.json(version);
    return Response.json({ errorCode: 401, success: false }, { status: 401 });
  };
  assert.equal(await smoke(url(1), request), true);
  for (const path of ['/', '/api/config', '/api/cache/animes', '/api/v2/search/anime']) {
    assert.equal(await smoke(url(1), (target, opts) => target.pathname === path ?
      Response.json({ ok: true }) : request(target, opts)), false);
  }
  assert.equal(await smoke(url(1), async () => { throw Error('network'); }), false);
  assert.equal(await smoke('http://localhost', assert.fail), false);
});

test('count only the latest observation per head and distinguish unreviewed runs from mistakes', () => {
  const row = { head, mode: 'shadow', schema: 1, decision: 'blocked' };
  assert.deepEqual(tally([row, { ...row, decision: 'would-qualify' }, { ...row, head: main }, { ...row, head: upstream }], {
    [head]: { eligible: false, rolledBack: true }, [main]: { eligible: true, rolledBack: false },
  }), { candidates: 3, pending: 1, judged: 2, falsePositive: 1, falseNegative: 1, rollbacks: 1 });
  assert.throws(() => tally([row], { [head]: {} }));
});

test('missing workflow outputs produce a blocked observation without consulting GitHub', async () => {
  for (const incomplete of [{}, { ...input, main: undefined }, { ...input, upstream: '' }, { ...input, head: undefined }]) {
    const evidence = await collect(incomplete, assert.fail, assert.fail, assert.fail);
    const result = assess(incomplete, evidence);
    assert.equal(result.decision, 'blocked');
    assert.ok(result.missing.includes('rollback') && result.missing.includes('preview'));
    assert.equal(result.allowMerge, false);
  }
});
