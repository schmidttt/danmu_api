import { PRIMARY_SOURCES } from './source-policy.js';

// Only fork additions and overrides live here. Upstream owns all other parsers.
export const isPrivateSetting = key => key === 'AI_BASE_URL';

export function extendSettings(env, upstream) {
  const local = {
    'SOURCE_ORDER': { category: 'source', type: 'multi-select', options: env.ALLOWED_SOURCES, description: '主搜索源排序，默认' + PRIMARY_SOURCES + '；添加 local 可搜索已上传的本地弹幕，按配置顺序排列', accessor: 'sourceOrderArr' },
    'SOURCE_FALLBACK_ORDER': { category: 'source', type: 'multi-select', options: env.ALLOWED_SOURCES, description: '主搜索源无结果时启用的兜底源；已在SOURCE_ORDER中的源会自动跳过', accessor: 'sourceFallbackOrderArr' },
    'SEARCH_TIMEOUT_MS': { category: 'source', type: 'number', description: '服务端多源搜索与跨季扩展总预算，默认18000毫秒；有兜底源时为兜底预留一半时间，超时保留已完成源且不缓存不完整搜索', min: 1000, max: 60000, accessor: 'searchTimeoutMs', initial: 18000, normalize: 'budget' },
    'TENCENT_DANMU_DEADLINE_MS': { category: 'source', type: 'number', description: '腾讯弹幕分片整体等待截止时间，默认8000毫秒；超时后返回已成功分片', min: 1000, max: 30000, accessor: 'tencentDanmuDeadlineMs', initial: 8000, normalize: 'bounded' },
    'YOUKU_CONCURRENCY': { category: 'source', type: 'number', description: '优酷并发配置，默认16', min: 1, max: 16, accessor: 'youkuConcurrency', initial: 16, normalize: 'bounded' },
    'COMMENT_CACHE_MIN_COUNT': { category: 'cache', type: 'number', description: '弹幕缓存最少条数，低于该值时重新获取；旧缓存多于新结果时可回退，默认1，设置0关闭条数下限', min: 0, max: 10000, accessor: 'commentCacheMinCount', initial: 1 },
  };
  const after = {
    SOURCE_ORDER: ['SOURCE_FALLBACK_ORDER'],
    VOD_REQUEST_TIMEOUT: ['SEARCH_TIMEOUT_MS', 'TENCENT_DANMU_DEADLINE_MS'],
  };
  const envVarConfig = {};
  const settings = { sourceFallbackOrderArr: env.resolveSourceFallbackOrder() };
  function add(key, original) {
    if (Object.hasOwn(envVarConfig, key)) throw Error('Duplicate setting ' + key);
    if (original && local[key] && original.accessor !== local[key].accessor) throw Error('Changed accessor ' + key);
    const { initial, normalize, ...meta } = { ...original, ...local[key] };
    if (isPrivateSetting(key)) meta.sensitive = true;
    envVarConfig[key] = meta;
    if (initial === undefined) return;
    const raw = env.get(key, initial, typeof initial, meta.sensitive === true);
    const value = normalize === 'budget' ? raw || initial : raw;
    settings[meta.accessor] = normalize ? Math.min(meta.max, Math.max(meta.min, value)) : value;
  }
  for (const [key, original] of Object.entries(upstream)) {
    add(key, original);
    for (const extra of after[key] || []) add(extra);
  }
  for (const key of Object.keys(local)) {
    if (!envVarConfig[key]) throw Error('Missing configuration anchor for ' + key);
  }
  return { envVarConfig, settings };
}
