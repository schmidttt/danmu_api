// Historical, read-only exercise of the merge planner. No network calls or checkout.
import { appendFileSync } from 'node:fs';
import { plan } from './plan.mjs';

const history = [
  [24, '61dba8289bb2203e96e698a156daecd0db9131b6', 'bf5e8d18460f59063f0af484b6f78644ab41198f'],
  [25, 'e63ab9fc8a2ad275fec74a1447af7389e6462fc3', 'c1c8f4d55f3f2148f4cb9e31f844eed82f419039'],
  [26, 'aeb2fa108581182a196737fa788fd992bd15bd16', '74bb105bdefd9a36693ee5e6776dbefdae59d5ed'],
  [27, 'b03175240c5eac843da327ba89f5e7f17c793052', '90af5972664d9f4efdbe017111f565d62816ab38'],
  [28, '49fee45a253f19e94c7edc36ebc742410cbfcec7', 'a97dc44fc9002182b53dfd49f8758bbb09dddbfb'],
  [29, 'deb9f4319cfe107f2f868bb908301ce2bad15a69', 'a1ffa6ce27a54c758bafae743833a5cfcb759dfe'],
  [30, 'dbd29df560a9946eca6ba574e79c0f67856d2fd6', '43b0ef09f6f4116ee7c0d7c152294132385ecdf7'],
  [31, 'be14777ad78ff961df410921fe4a97f1e60cb0b4', '81c7bb17c7fb27c6f58a8236e7b0a8bd771fc719'],
];
const report = ['## 上游合并回放', '', '| 历史 PR | 原始冲突 | 已处理 | 仍有冲突 | 额外受保护路径 | 结果 |',
  '| --- | ---: | ---: | ---: | ---: | --- |'];
for (const [id, main, upstream] of history) {
  const r = plan('.', main, upstream);
  const remaining = r.conflicts.filter(file => r.blocked.includes(file)).length;
  report.push('| #' + [id, r.conflicts.length, r.conflicts.length - remaining, remaining, r.blocked.length - remaining, r.state].join(' | ') + ' |');
  // A semantic conflict cannot become publishable through an overly broad rule.
  if (id === 26 && r.state !== 'draft') throw Error('Clean Forward change no longer produces a draft');
  if (id === 31 && (!r.blocked.includes('danmu_api/sources/hongguo.js') || r.state !== 'review')) {
    throw Error('Unexpected source protocol decision');
  }
}
console.log(report.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report.join('\n') + '\n');

// Same upstream release, before and after extracting local policies. Never bless
// the HTTP conflict: its resolution also required removing a second logUrl binding.
const release = '17a3efefd20e353dd6706447753f3988ce47d5c7';
const before = plan('.', 'b52ef4385cb77c58986cdbf0e97765f296521ff3', release);
const after = plan('.', '86f1ea0b5f7e69c1c1605385b70ba108d11fb168', release);
const resolved = plan('.', '26e6c42ac491273dc5a8fde4212553d050c5c15b', release);
if (before.blocked.length !== 4 || after.blocked.join() !== 'danmu_api/utils/http-util.js' ||
    after.state !== 'review' || resolved.state !== 'aligned') throw Error('Unexpected v1.23.1 integration decision');
const line = '\n### v1.23.1 同一上游提交对照\n\n适配前需复核 ' + before.blocked.length +
  ' 个文件，拆分后剩 ' + after.blocked.length + ' 个。HTTP 人工适配后确认上游已纳入。\n';
console.log(line);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, line);
