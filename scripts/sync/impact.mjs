// Advice only. Select from trusted, static paths and commands on main. Never
// derive commands from incoming filenames, and never narrow the full CI suite.
const contracts = [
  {
    name: 'HTTP 请求与隐私',
    affected: /^(?:utils\/(?:http-util|request-budget-util|ai-util)|compat\/http-policy)\.js$/,
    focus: '核对超时取消、签名参数和模型凭据脱敏，检查文本和二进制错误响应。',
    modules: ['compat/http-policy.js'],
    tests: ['compat/http-policy', 'utils/http-util', 'utils/ai-util'],
  },
  {
    name: '存储与运行环境',
    affected: /^(?:worker|apis\/(?:favorite-api|dandan-api)|compat\/storage-policy|utils\/(?:cache-util|redis-util|local-redis-util|comment-cache-store|danmu-util))\.js$/,
    focus: '核对查询与收藏旧键、断连只读、分段与格式缓存的代次和移动端降级。',
    modules: ['compat/storage-policy.js'],
    tests: ['compat/storage-policy', 'configs/cache-persistence', 'utils/comment-cache-store'],
  },
  {
    name: '配置目录与脱敏',
    affected: /^(?:configs\/(?:envs|globals)|compat\/config-schema|apis\/system-api|utils\/pipeline-trace)\.js$/,
    focus: '检查默认值、旧名称、访问权限和配置示例，运行 node scripts/config-example.mjs --check。',
    modules: ['compat/config-schema.js'],
    tests: ['compat/config-schema', 'configs/envs', 'utils/pipeline-trace'],
  },
  {
    name: '红果 · HONGGUO-001',
    affected: /^(?:sources\/hongguo(?:[-/].*)?\.js|compat\/providers\/(?:hongguo|search-pages)\.js)$/,
    focus: '检查合集过滤、翻页游标、网页与 App 集号合并、并发缓存。',
    modules: ['compat/providers/hongguo.js', 'compat/providers/search-pages.js'],
    tests: ['sources/hongguo', 'apis/hongguo-api', 'compat/catalog-contracts', 'compat/provider-policies'],
  },
  {
    name: '埋堆堆 · SOURCE-001',
    affected: /^(?:sources\/maiduidui(?:[-/].*)?\.js|compat\/providers\/(?:maiduidui|search-gate)\.js|utils\/source-channels\.js)$/,
    focus: '检查默认网页通道、显式顺序、空结果重试、限流与详情格式。',
    modules: ['compat/providers/maiduidui.js', 'compat/providers/search-gate.js'],
    tests: ['sources/maiduidui', 'sources/maiduidui-web', 'sources/maiduidui-channels', 'sources/search-compat', 'compat/catalog-contracts', 'compat/provider-policies'],
  },
  {
    name: '剧集匹配 · MATCH-001',
    affected: /^(?:apis\/dandan-api|compat\/episode-(?:policy|selection)|utils\/(?:common-util|platform-util))\.js$/,
    focus: '检查正片选择、特别篇、年份、同名电影和 AI 回退。',
    modules: ['compat/episode-selection.js', 'compat/episode-policy.js'],
    tests: ['apis/match-regression', 'apis/s00-matching', 'apis/match-year-compatibility', 'compat/catalog-contracts'],
  },
  {
    name: '来源注册与检索 · SOURCE-001 / SEARCH-001',
    affected: /^(?:sources\/(?:registry|base)|configs\/envs|compat\/(?:search-pipeline|source-adapters|source-policy)|utils\/request-budget-util)\.js$/,
    focus: '检查来源能力、惰性构造、超时取消和回退次序。',
    modules: ['compat/source-adapters.js', 'compat/source-policy.js', 'compat/search-pipeline.js'],
    tests: ['sources/registry', 'compat/downstream-boundaries', 'compat/provider-policies'],
  },
];

export function reviewHints(paths) {
  const files = paths.filter(path => path.startsWith('danmu_api/')).map(path => path.slice('danmu_api/'.length));
  const selected = contracts.filter(rule => files.some(path => rule.affected.test(path)));
  if (!selected.length) return [];
  const tests = new Set(selected.flatMap(rule => rule.tests.map(name => 'danmu_api/tests/' + name + '.test.js')));
  return [
    '### 兼容性核对建议', '',
    ...selected.flatMap(rule => [
      '- **' + rule.name + '** ' + rule.focus,
      '  对照 ' + rule.modules.map(path => '`danmu_api/' + path + '`').join('、'),
    ]),
    '', '以下命令供复核候选代码时使用，完整 CI 仍会独立运行。', '',
    '```sh', 'node --test --test-concurrency=1 ' + [...tests].join(' '), '```', '',
  ];
}
