// Read-only evidence checks shared by observation and final revalidation.
import { previewStatus } from './preview.mjs';

export const repo = 'schmidttt/danmu_api';
export const upstreamRepo = 'huangxd-/danmu_api';
export const validSha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const deploymentUrl = /^https:\/\/danmu-[a-z0-9]{9}-genn3\.vercel\.app\/?$/;
const byVercel = obj => obj?.creator?.login === 'vercel[bot]';

// Check both add/modify and file modes. Never include incoming paths in log commands.
export function docsOnly(raw) {
  if (typeof raw !== 'string' || !raw.endsWith('\0')) return false;
  const parts = raw.slice(0, -1).split('\0');
  if (!parts.length || parts.length % 2) return false;
  for (let i = 0; i < parts.length; i += 2) {
    const match = /^:(000000|100644) 100644 [a-f0-9]{40} [a-f0-9]{40} ([AM])$/.exec(parts[i]);
    if (!match || (match[1] === '000000') !== (match[2] === 'A')) return false;
    if (!/^(?:README|docs\/(?:[\w-]+\/)*[\w-]+)\.md$/.test(parts[i+1])) return false;
  }
  return true;
}

function passed(run, expected, path, jobs) {
  const { info, results, runId } = run || {};
  if (!info || !/^[1-9]\d*$/.test(runId) || String(info.id) !== runId ||
      info.repository?.full_name !== repo || info.head_repository?.full_name !== repo ||
      info.path !== '.github/workflows/' + path || info.event !== 'workflow_dispatch' ||
      info.head_sha !== expected.head || info.head_branch !== expected.branch ||
      info.status !== 'completed' || info.conclusion !== 'success' ||
      !Array.isArray(results?.jobs) || results.total_count !== results.jobs.length) return false;
  return jobs.every(([name, steps]) => {
    const matches = results.jobs.filter(job => job.name === name);
    const job = matches[0];
    return matches.length === 1 && job.head_sha === expected.head && job.run_id === info.id &&
      job.run_attempt === info.run_attempt && job.conclusion === 'success' &&
      steps.every(step => job.steps?.some(s => s.name === step && s.conclusion === 'success'));
  });
}

export function trustedDeployment(deployment, status, sha, environment) {
  if (!validSha(sha) || !byVercel(deployment) || !byVercel(status) ||
      deployment.sha !== sha || deployment.environment !== environment ||
      !Number.isSafeInteger(deployment.id) || deployment.id <= 0 ||
      status.deployment_url !== 'https://api.github.com/repos/' + repo + '/deployments/' + deployment.id ||
      status.state !== 'success' || !deploymentUrl.test(status.environment_url)) return null;
  return { id: deployment.id, sha, url: new URL(status.environment_url).origin };
}

// The platform credential is only sent to the exact Vercel deployment. No application
// token, cookies, query-string credentials or redirects are accepted by this probe.
export async function smoke(origin, request = fetch, { protection, expectedVersion } = {}) {
  if (typeof origin !== 'string' || !deploymentUrl.test(origin)) return false;
  const get = path => request(new URL(path, origin), {
    redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(8000),
    ...(protection ? { headers: { 'x-vercel-protection-bypass': protection } } : {}),
  });
  try {
    const home = await get('/');
    if (home.status !== 200 || !home.headers.get('content-type')?.includes('text/html')) return false;
    await home.body?.cancel();
    const config = await get('/api/config');
    if (config.status !== 200) return false;
    const { version } = await config.json();
    if (expectedVersion !== undefined && version !== expectedVersion) return false;
    if (!/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version)) return false;
    for (const path of ['/api/v2/search/anime', '/api/cache/animes']) {
      const res = await get(path);
      if (res.status !== 401) return false;
      const body = await res.json();
      if (body?.errorCode !== 401 || body.success !== false) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function assess(input, evidence, { draft = true } = {}) {
  const { main, upstream, head, branch } = input;
  const { pr, parents, mainNow, upstreamNow, validation, docker, preview, rollback, status } = evidence;
  const pinned = [main, upstream, head].every(validSha) && new Set([main, upstream, head]).size === 3;
  const checks = {
    parents: pinned && parents === main + ' ' + upstream,
    main: pinned && mainNow === main,
    upstream: pinned && upstreamNow === upstream,
    candidate: pinned && branch === 'automation/upstream-' + upstream.slice(0, 12) &&
      pr?.state === 'open' && pr.draft === draft && pr.head?.repo?.full_name === repo &&
      pr.head.ref === branch && pr.head.sha === head && pr.base?.repo?.full_name === repo &&
      pr.base.ref === 'main' && pr.base.sha === main,
    tests: passed(validation, input, 'test.yml', [['test', [
      'Exercise the integration planner and downstream policies', 'Check generated configuration reference', 'Run upstream and downstream tests',
      'Build and smoke-test standalone Forward widget', 'Replay fork integrations on real Git history',
    ]]]),
    docker: passed(docker, input, 'docker-image.yml', ['ubuntu-24.04, linux/amd64', 'ubuntu-24.04-arm, linux/arm64']
      .map(label => ['validate (' + label + ')', ['Build Docker image without publishing', 'Smoke-test image imports']])),
    preview: pinned && previewStatus(status, head) === 'ready' && preview?.sha === head &&
      Number.isSafeInteger(preview.id) && deploymentUrl.test(preview.url),
    anonymous: pinned && preview?.sha === head && preview?.smoke === true,
    rollback: pinned && rollback?.sha === main && Number.isSafeInteger(rollback.id) && rollback.id !== preview?.id &&
      deploymentUrl.test(rollback.url) && rollback.url !== preview?.url && rollback.smoke === true,
  };
  const missing = Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name);
  const scope = docsOnly(evidence.diff) ? 'docs' : 'review';
  return { mode: 'shadow', allowMerge: false, scope, missing,
    decision: missing.length ? 'blocked' : scope === 'docs' ? 'would-qualify' : 'manual' };
}

const providerChange = /^:100644 100644 [a-f0-9]{40} [a-f0-9]{40} M\0danmu_api\/sources\/(bilibili|tencent|youku|iqiyi)\.js\0$/;

export function scopeOf(diff, policy) {
  if (!['docs', 'docs-and-sources'].includes(policy)) return null;
  if (docsOnly(diff)) return 'docs';
  if (policy === 'docs-and-sources' && typeof diff === 'string' && providerChange.test(diff)) return 'source';
  return null;
}

export function eligible(input, evidence, policy, draft = true) {
  const { pr, status } = evidence;
  return input.repository === repo && /^[1-9]\d*$/.test(input.number) &&
    String(pr?.number) === input.number && pr?.user?.login === 'github-actions[bot]' &&
    pr.draft === draft && pr.mergeable === true && pr.locked === false &&
    Array.isArray(pr.labels) && !pr.labels.length && pr.requested_reviewers?.length === 0 &&
    pr.requested_teams?.length === 0 && pr.review_comments === 0 &&
    status?.state === 'success' && status.statuses?.every(s => s.state === 'success') &&
    Boolean(scopeOf(evidence.diff, policy)) &&
    assess(input, evidence, { draft }).missing.length === 0;
}
