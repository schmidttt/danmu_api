// Automated decisions run on pinned main. Manual verification is read-only.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { assess, eligible, repo, upstreamRepo, smoke, trustedDeployment, validSha } from './release.mjs';

function read(command, args) {
  try {
    return execFileSync(command, args, { encoding: 'utf8', timeout: 12000, stdio: 'pipe', maxBuffer: 4 * 1024 * 1024 });
  } catch {
    return null;
  }
}
function api(path) {
  try { return JSON.parse(read('gh', ['api', '--method', 'GET', 'repos/' + path])); }
  catch { return null; }
}

const id = value => typeof value === 'string' && /^[1-9]\d*$/.test(value);

export async function verifyDeployment(environment, sha, get = api, git = args => read('git', args), probe) {
  if (!validSha(sha) || !['Preview', 'Production'].includes(environment)) return null;
  const local = path => get(repo + '/' + path);
  // Never pin the rollback check to a historical deployment that happens to be green.
  const filter = environment === 'Preview' ? '&sha=' + sha : '';
  const record = local('deployments?environment=' + environment + filter + '&per_page=1')?.[0];
  if (!Number.isSafeInteger(record?.id) || record.id <= 0) return null;
  const status = local('deployments/' + record.id + '/statuses?per_page=1')?.[0];
  const proof = trustedDeployment(record, status, sha, environment);
  if (!proof) return null;
  if (probe) return { ...proof, smoke: await probe(proof.url) };
  const source = git(['show', sha + ':danmu_api/configs/globals.js']);
  const versions = [...(source || '').matchAll(/^ *VERSION: ['"]([\w.+-]+)['"],? *$/gm)];
  const expectedVersion = versions.length === 1 ? versions[0][1] : null;
  const ok = Boolean(expectedVersion) && await smoke(proof.url, fetch, {
    expectedVersion, protection: process.env.VERCEL_AUTOMATION_BYPASS_SECRET,
  });
  return { ...proof, smoke: ok, expectedVersion };
}

export async function collect(input, get = api, git = args => read('git', args), probe) {
  const { main, upstream, head, branch, number, testId, dockerId } = input;
  if (input.repository !== repo || ![main, upstream, head].every(validSha) ||
      !id(number) || branch !== 'automation/upstream-' + upstream.slice(0, 12) ||
      git(['rev-parse', 'HEAD'])?.trim() !== main) return {};
  const local = path => get(repo + '/' + path);
  function validation(runId) {
    if (!id(runId)) return null;
    const path = 'actions/runs/' + runId;
    return { runId, info: local(path), results: local(path + '/jobs?filter=latest&per_page=100') };
  }
  const deployment = (env, sha) => verifyDeployment(env, sha, get, git, probe);

  const parents = git(['show', '-s', '--format=%P', head])?.trim();
  const diff = git(['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-abbrev', '--raw', '-z', main, head, '--']);
  const [preview, rollback] = await Promise.all([deployment('Preview', head), deployment('Production', main)]);
  return {
    parents, diff, preview, rollback, validation: validation(testId), docker: validation(dockerId),
    status: local('commits/' + head + '/status'), pr: local('pulls/' + number),
    upstreamNow: get(upstreamRepo + '/git/ref/heads/main')?.object?.sha,
    mainNow: local('git/ref/heads/main')?.object?.sha,
  };
}

export function workflowInput(env) {
  return { repository: env.GITHUB_REPOSITORY, main: env.MAIN_SHA, upstream: env.UPSTREAM_SHA, head: env.HEAD_SHA,
    branch: env.SYNC_BRANCH, number: env.PR_NUMBER, testId: env.TEST_RUN_ID, dockerId: env.DOCKER_RUN_ID };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const input = workflowInput(env);
  const evidence = await collect(input);
  const result = assess(input, evidence);
  if (!env.VERCEL_AUTOMATION_BYPASS_SECRET && [evidence.preview, evidence.rollback].some(d => d && !d.smoke)) {
    console.warn('::warning::Deployment smoke failed. For protected deployments check the Actions secret VERCEL_AUTOMATION_BYPASS_SECRET.');
  }
  const allowed = eligible(input, evidence, env.SYNC_AUTO_MERGE || 'docs');
  appendFileSync(env.GITHUB_OUTPUT, 'eligible=' + Boolean(allowed) + '\n');
  const safeSha = value => validSha(value) ? value : 'unknown';
  const record = { schema: 1, ...result, main: safeSha(input.main), upstream: safeSha(input.upstream),
    head: safeSha(input.head), previewId: evidence.preview?.id ?? null, rollbackId: evidence.rollback?.id ?? null,
    test: id(input.testId) ? input.testId : null, docker: id(input.dockerId) ? input.dockerId : null };
  console.log('release-observation ' + JSON.stringify(record));
  appendFileSync(env.GITHUB_STEP_SUMMARY, [
    '### 发布条件观察（只读）', '',
    '判断结果 **' + result.decision + '**，范围 **' + result.scope + '**。' + (allowed ? '已交给独立任务复查。' : '保留候选供人工复核。'),
    '', '未通过或未取得的证据为 ' + (result.missing.join(', ') || '无') + '。', '',
    '```json', JSON.stringify(record, null, 2), '```', '',
  ].join('\n'));
}
