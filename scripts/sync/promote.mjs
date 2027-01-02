// Always loaded from the pinned main checkout, never from a PR or workflow artifact.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';
import { collect, workflowInput } from './observe.mjs';
import { eligible, repo, validSha } from './release.mjs';

function github(args) {
  return execFileSync('gh', args, { encoding: 'utf8', timeout: 20000, stdio: 'pipe' });
}
const adapter = {
  collect,
  reviews: number => JSON.parse(github(['api', 'repos/' + repo + '/pulls/' + number + '/reviews?per_page=1'])),
  ready: number => github(['pr', 'ready', number, '--repo', repo]),
  merge: (number, head) => JSON.parse(github(['api', '--method', 'PUT', 'repos/' + repo + '/pulls/' + number + '/merge',
    '-f', 'merge_method=merge', '-f', 'sha=' + head])),
};

// No admin override, squash, rebase, unattended retries of a merge, or reuse of existing PRs.
export async function promote(input, policy, io = adapter) {
  const { number, head } = input;
  const first = await io.collect(input);
  if (!eligible(input, first, policy) || io.reviews(number)?.length !== 0) return 'review';
  io.ready(number);
  // Marking ready can invalidate the mergeability calculation. Wait only for that transition.
  let latest;
  for (let i = 0; i < 3; i++) {
    latest = await io.collect(input);
    if (latest.pr?.mergeable !== null && latest.pr?.mergeable_state !== 'unknown') break;
    await pause(2000);
  }
  if (!eligible(input, latest, policy, false) || latest.pr.mergeable_state !== 'clean' ||
      latest.preview.id !== first.preview.id || latest.rollback.id !== first.rollback.id ||
      latest.diff !== first.diff || io.reviews(number)?.length !== 0) return 'review';
  const result = io.merge(number, head);
  if (result?.merged !== true || !validSha(result.sha)) throw Error('Could not confirm the merge');
  return 'merged ' + result.sha;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const input = workflowInput(env);
  if (env.GITHUB_REF !== 'refs/heads/main' || input.main !== env.GITHUB_SHA ||
      !['schedule', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME)) throw Error('Unexpected release context');
  const result = await promote(input, env.SYNC_AUTO_MERGE || 'docs');
  appendFileSync(env.GITHUB_STEP_SUMMARY, '\n### 自动合并\n\n' + (result === 'review'
    ? '复核条件发生变化，已停止自动合并。请检查 PR 状态、评审与部署记录。'
    : '已使用保留上游历史的合并提交。' + result) + '\n');
  if (result === 'review') console.warn('::warning::Automatic merge withheld. Check PR state and deployments.');
}
