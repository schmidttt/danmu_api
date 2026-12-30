// Advisory only. A commit status is not a playback test or a release approval.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function previewStatus(payload, expected) {
  if (!/^[0-9a-f]{40}$/.test(expected) || payload?.sha !== expected || !Array.isArray(payload.statuses)) return 'unknown';
  const statuses = payload.statuses.filter(s => s.context === 'Vercel');
  if (statuses.length !== 1) return 'unknown';
  const [status] = statuses;
  if (status.state === 'failure' || status.state === 'error') return 'failed';
  if (status.state === 'pending') return 'pending';
  if (status.state !== 'success' || !/^https:\/\/vercel\.com\/genn3\/danmu-api\/[a-zA-Z0-9]+$/.test(status.target_url)) return 'unknown';
  return 'ready';
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_REPOSITORY, GITHUB_STEP_SUMMARY, HEAD_SHA } = process.env;
  let state = 'unknown';
  if (GITHUB_REPOSITORY === 'schmidttt/danmu_api' && /^[a-f0-9]{40}$/.test(HEAD_SHA)) {
    try {
      const raw = execFileSync('gh', ['api', 'repos/' + GITHUB_REPOSITORY + '/commits/' + HEAD_SHA + '/status'],
        { encoding: 'utf8', timeout: 15000, stdio: 'pipe' });
      state = previewStatus(JSON.parse(raw), HEAD_SHA);
    } catch {
      console.warn('Vercel status unavailable. Manual verification remains required.');
    }
  }
  appendFileSync(GITHUB_STEP_SUMMARY, '\n### Vercel Preview\n\n候选提交的部署状态为 `' + state +
    '`。上线前仍需在预览环境核对首页、鉴权和代表性请求。\n');
  if (state !== 'ready') console.warn('::warning::Vercel Preview has not been verified for this commit.');
}
