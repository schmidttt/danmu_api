import { appendFileSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { plan } from './plan.mjs';
import { reviewHints } from './impact.mjs';

const [main, upstream, mode = '--inspect'] = process.argv.slice(2);
if (!main || !upstream || !['--inspect', '--prepare', '--stage'].includes(mode)) {
  throw Error('Usage: node scripts/sync/cli.mjs <main> <upstream> [--prepare|--stage]');
}
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const report = plan('.', main, upstream);
const { state, preserved, adapted, blocked, conflicts, invalid } = report;
const labels = { aligned: '已对齐', draft: '可创建草稿', review: '需要人工复核' };
const list = paths => paths.length ? paths.map(p => '- `' + p.replace(/[^\p{L}\p{N}._/ @()+-]/gu, '?') + '`').join('\n') : '无';
const summary = [
  '## 上游同步 · ' + labels[state], '',
  '主分支 `' + report.main + '`，公共基线 `' + report.base + '`，上游 `' + report.upstream + '`。',
  '', '涉及 ' + conflicts.length + ' 个冲突文件。生产分支保持不变。',
  '', '### 保留本仓库的自动化配置', '', list(preserved),
  '', '### 按独立记录或模板合并', '', list(adapted),
  '', '### 未解决的冲突', '', list(blocked.filter(p => conflicts.includes(p))),
  '', '### JavaScript 语法或文件类型异常', '', list(invalid),
  '', '### 需核对的受保护路径', '', list(blocked.filter(p => !conflicts.includes(p) && !invalid.includes(p))), '',
  ...reviewHints([...report.changed, ...conflicts, ...blocked]),
];
if (state === 'review') {
  summary.push('在包含两个提交的本地仓库中继续。Git 会暂存无冲突的改动，脚本再应用已核对的处理结果。检查受保护路径后才能提交。', '',
    '```sh', 'git switch -c review/' + report.upstream.slice(0, 12) + ' ' + report.main,
    'node scripts/sync/cli.mjs ' + report.main + ' ' + report.upstream + ' --stage', '```', '');
}
console.log(summary.join('\n'));
if (mode === '--prepare') {
  if (git('rev-parse', 'HEAD') !== report.main) throw Error('Checkout does not match main');
  const { GITHUB_STEP_SUMMARY, GITHUB_OUTPUT, RUNNER_TEMP } = process.env;
  appendFileSync(GITHUB_STEP_SUMMARY, summary.join('\n') + '\n');
  writeFileSync(RUNNER_TEMP + '/upstream-report.md', summary.join('\n'));
  writeFileSync(RUNNER_TEMP + '/upstream-report.json', JSON.stringify({
    schema: 1, state, main: report.main, upstream: report.upstream, base: report.base,
    conflicts, preserved, adapted, invalid, blocked, changed: report.changed,
  }, null, 2) + '\n');
  const output = ['state=' + state, 'remaining=' + blocked.length];
  if (state === 'draft') {
    const sha = git('commit-tree', report.tree, '-p', report.main, '-p', report.upstream,
      '-m', 'Merge upstream ' + report.upstream.slice(0, 12) + ' for compatibility review');
    if (git('show', '-s', '--format=%P', sha) !== report.main + ' ' + report.upstream) throw Error('Parent check failed');
    output.push('main_sha=' + report.main, 'head_sha=' + sha);
  }
  appendFileSync(GITHUB_OUTPUT, output.join('\n') + '\n');
}
if (mode === '--stage') {
  if (state !== 'review' || git('rev-parse', 'HEAD') !== report.main ||
      !git('branch', '--show-current').startsWith('review/') || git('status', '--porcelain')) {
    throw Error('Staging requires a clean review branch at the specified base');
  }
  const merge = spawnSync('git', ['merge', '--no-ff', '--no-commit', '--no-overwrite-ignore', report.upstream], { stdio: 'inherit' });
  if (merge.status !== (conflicts.length ? 1 : 0) || git('rev-parse', 'MERGE_HEAD') !== report.upstream) {
    throw Error('Unexpected merge result, inspect git status');
  }
  const pending = git('diff', '--name-only', '--diff-filter=U', '-z').split('\0');
  if (pending.filter(Boolean).sort().join('\0') !== [...conflicts].sort().join('\0')) {
    throw Error('Conflict set changed, inspect git status');
  }
  const changed = new Set(git('diff', '--cached', '--name-only', '--no-renames', '-z', report.main).split('\0'));
  const files = [...preserved, ...adapted].filter(p => !blocked.includes(p) && (pending.includes(p) || changed.has(p)));
  // restore refuses unmerged paths absent from the target tree (modify/delete).
  const removed = files.filter(p => pending.includes(p) && !git('--literal-pathspecs', 'ls-tree', report.resolutionTree, '--', p));
  const kept = files.filter(p => !removed.includes(p));
  if (removed.length) git('--literal-pathspecs', 'rm', '--', ...removed);
  if (kept.length) git('--literal-pathspecs', 'restore', '--source=' + report.resolutionTree, '--staged', '--worktree', '--', ...kept);
  console.log('已应用 ' + files.length + ' 个文件的处理结果。请检查全部待复核文件和 git status。');
}
