// Both embedded HTML payloads may contain nested JSON and escaped brackets.
// Read one literal only. Never evaluate page scripts.
export function embeddedJson(html, marker, open, close, fallback) {
  if (typeof html !== 'string') return fallback;
  const start = html.indexOf(marker);
  if (start < 0) return fallback;
  let from = start + marker.length;
  while (/\s/.test(html[from] || '')) from++;
  if (html[from] !== open) return fallback;
  let quoted = false, depth = 0;
  for (let i = from; i < html.length; i++) {
    const ch = html[i];
    if (quoted && ch === '\\') { i++; continue; }
    if (ch === '"') quoted = !quoted;
    if (quoted) continue;
    if (ch === open) depth++;
    if (ch === close && --depth === 0) {
      try { return JSON.parse(html.slice(from, i + 1)); } catch { return fallback; }
    }
  }
  return fallback;
}

export function appSearchPage(payload, cursor, decodeRows) {
  const tab = payload?.search_tabs?.[0];
  const rows = Array.isArray(tab?.data) ? tab.data : [];
  return {
    items: decodeRows(rows),
    next: tab?.has_more && rows.length ? {
      offset: tab.next_offset ?? cursor.offset,
      passback: tab.passback || cursor.passback,
      searchId: tab.search_id || cursor.searchId,
    } : null,
  };
}

// Normalized channels contribute metadata independently. Keep the existing
// source label and unresolved episode slots even if only one channel worked.
export function combineDetails({ app, web, minimum, mergeEpisodes }) {
  const apiEpisodes = app?.episodes || [];
  const ssrEpisodes = web?.episodes || [];
  const totalCount = Math.max(web?.totalCount || 0, app?.totalCount || 0, minimum, apiEpisodes.length, ssrEpisodes.length);
  const episodes = mergeEpisodes({ totalCount, apiEpisodes, ssrEpisodes });
  const resolvedCount = episodes.filter(episode => episode.verified).length;
  const source = !resolvedCount ? 'placeholder'
    : app ? (resolvedCount === episodes.length ? 'api' : 'merged') : 'ssr';
  return {
    episodes,
    year: Number.isInteger(app?.year) ? app.year : web?.year ?? null,
    imageUrl: app?.imageUrl || web?.imageUrl || '',
    totalCount: episodes.length,
    resolvedCount,
    source,
  };
}

export function freshDetails(entry, now = Date.now()) {
  const age = entry ? now - entry.timestamp : -1;
  return age >= 0 && age < 5 * 60_000 ? entry.value : null;
}

export function completeDetails(entry, minimum, usableVid) {
  const value = freshDetails(entry);
  const episodes = value?.episodes;
  if (Array.isArray(episodes) && episodes.length && episodes.length >= minimum &&
      value.resolvedCount === episodes.length && episodes.every(ep => usableVid(ep?.vid))) return value;
  return null;
}

// Another request might have completed while this one was waiting for the App.
// A late partial or shorter response must not evict the complete directory.
export function cacheDetails(cache, key, result, capacity) {
  if (!result.resolvedCount || result.resolvedCount !== result.episodes.length) return;
  const newer = freshDetails(cache.get(key));
  if (newer?.episodes?.length > result.episodes.length) return;
  cache.set(key, { value: result, timestamp: Date.now() });
  while (cache.size > capacity) cache.delete(cache.keys().next().value);
}
