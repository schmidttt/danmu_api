// Shared by the settings parser and the search pipeline. No registry import here:
// settings are also read while initializing the Forward and Loon bundles.
export const PRIMARY_SOURCES = 'tencent,iqiyi,youku,imgo,bilibili,migu';
export const FALLBACK_SOURCES = PRIMARY_SOURCES + ',360,douban,renren,hanjutv';

export function readSourceOrder(env, fallback = false) {
  const key = fallback ? 'SOURCE_FALLBACK_ORDER' : 'SOURCE_ORDER';
  const configured = env.get(key, fallback ? FALLBACK_SOURCES : PRIMARY_SOURCES, 'string');
  const order = configured.split(',').map(key => key.trim())
    .filter(key => env.ALLOWED_SOURCES.includes(key));
  env.accessedEnvVars.set(key, order);
  return order.length || fallback ? order : PRIMARY_SOURCES.split(',');
}

export function resolveSearchFallbackSources(primaryOrder = [], fallbackOrder = []) {
  const seen = new Set(primaryOrder);
  return fallbackOrder.filter(key => {
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// An upstream addition does not grant direct-ID access or change the search order.
const direct = new Set(['5dm', 'animeko', 'bahamut', 'custom', 'dandan',
  'hanjutv', 'hongguo', 'lanerc', 'local', 'renren']);

export function applySourcePolicy(entries, allowed, mergeAllowed) {
  const search = new Set(allowed);
  const merge = new Set(mergeAllowed);
  return entries.map(entry => {
    const { key } = entry;
    const enabled = key !== 'other' && search.has(key);
    const result = {
      ...entry,
      canSearch: enabled && entry.canSearch !== false,
      canHandle: enabled && entry.canHandle !== false,
      canMerge: enabled && merge.has(key) && entry.canMerge !== false,
      canDirect: enabled && direct.has(key) && entry.canDirect !== false,
    };
    if (key === 'vod') {
      result.searchArgs = (title, animeId, source) => [title, animeId, source];
    }
    return result;
  });
}
