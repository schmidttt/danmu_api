import test from 'node:test';
import assert from 'node:assert/strict';
import { promote } from './promote.mjs';
import { assess, eligible, scopeOf, docsOnly, repo, upstreamRepo, smoke } from './release.mjs';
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
    const steps = id === 18 ? ['Exercise the integration planner and downstream policies', 'Check generated configuration reference', 'Run upstream and downstream tests',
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

async function proof() {
  const evidence = await sample();
  Object.assign(evidence.pr, { user: { login: 'github-actions[bot]' }, number: 17,
    labels: [], requested_reviewers: [], requested_teams: [], review_comments: 0, locked: false, mergeable: true });
  evidence.status.state = 'success';
  return evidence;
}

test('only documentation by default, optional single-source policy never covers mixed changes', async () => {
  const evidence = await proof();
  assert.equal(eligible(input, evidence, 'docs'), true);
  for (const policy of ['off', 'unknown', '', undefined]) assert.equal(scopeOf(diff, policy), null);
  const source = diff.replace('docs/guide.md', 'danmu_api/sources/bilibili.js');
  assert.equal(scopeOf(source, 'docs'), null);
  assert.equal(scopeOf(source, 'docs-and-sources'), 'source');
  for (const unsafe of [source + diff, source.replace('bilibili', 'hongguo'), source.replace(' M', ' D'),
    source.replace('100644', '120000'), source.replace('sources/bilibili', 'utils/http-util')]) {
    assert.equal(scopeOf(unsafe, 'docs-and-sources'), null);
  }
  for (const mutation of [
    { user: { login: 'another' } }, { number: 9 }, { draft: false }, { locked: true },
    { labels: ['hold'] }, { requested_reviewers: ['alice'] }, { mergeable: null }, { review_comments: 1 },
  ]) assert.equal(eligible(input, { ...evidence, pr: { ...evidence.pr, ...mutation } }, 'docs'), false);
});

test('recheck immutable head, base, upstream, deployments, reviewer holds and jobs just before writing', async () => {
  const attempt = async (change, review = false) => {
    let n = 0;
    const events = [];
    const io = {
      collect: async () => {
        const data = await proof();
        if (++n === 2) {
          Object.assign(data.pr, { draft: false, mergeable_state: 'clean' });
          change(data);
        }
        return data;
      },
      reviews: () => review && n > 1 ? [{}] : [],
      ready: number => events.push(['ready', number]),
      merge: (number, sha) => {
        events.push(['merge', number, sha]);
        return { merged: true, sha: 'd'.repeat(40) };
      },
    };
    return [await promote(input, 'docs', io), events];
  };
  assert.deepEqual(await attempt(() => {}), ['merged ' + 'd'.repeat(40), [['ready','17'],['merge','17',head]]]);
  for (const change of [
    e => { e.pr.head.sha = main; }, e => { e.mainNow = head; }, e => { e.upstreamNow = main; },
    e => { e.rollback.id++; }, e => { e.preview.id += 5; }, e => { e.preview.smoke = false; },
    e => { e.docker.results.jobs.pop(); }, e => { e.validation.info.conclusion = 'failure'; },
    e => { e.pr.mergeable_state = 'blocked'; }, e => { e.status.state = 'failure'; },
  ]) assert.deepEqual(await attempt(change), ['review', [['ready','17']]]);
  assert.deepEqual(await attempt(() => {}, true), ['review', [['ready','17']]]);
  assert.equal(await promote(input, 'off', { collect: proof }), 'review');
});

test('protected Vercel checks require exact version and retain anonymous application authorization', async () => {
  const seen = [];
  const request = async (target, options) => {
    seen.push([target.origin, target.search, options.credentials, options.redirect, options.headers]);
    if (target.pathname === '/') return new Response('ok', { headers: { 'content-type': 'text/html' } });
    if (target.pathname === '/api/config') return Response.json(version);
    return Response.json({ errorCode: 401, success: false }, { status: 401 });
  };
  const options = { protection: 'example-only', expectedVersion: version.version };
  assert.equal(await smoke(url(1), request, options), true);
  assert.deepEqual(seen, Array(4).fill([url(1), '', 'omit', 'error', { 'x-vercel-protection-bypass': 'example-only' }]));
  assert.equal(await smoke(url(1), request, { ...options, expectedVersion: '0.0.1' }), false);
  assert.equal(await smoke(url(1) + '.invalid', assert.fail, options), false);
  assert.equal(await smoke(url(1), async () => Response.redirect('https://vercel.com/'), options), false);
});
