import { globals } from '../configs/globals.js';

export function resolveCommentCacheKey(url, offsetSignature = '') {
  const value = String(url || "");
  const baseKey = globals.hongguoMergeAllEpisodes
    && (value.includes("hongguo:") || /https?:\/\/(?:www\.)?hongguoduanju\.com(?::\d+)?\/player\//i.test(value))
    ? `${value}::hongguo-all-episodes`
    : url;
  const signature = String(offsetSignature || '');
  return signature ? JSON.stringify([baseKey, 'DANMU_OFFSET', signature]) : baseKey;
}

export function resolveSegmentCacheKey(segment) {
  const start = Number(segment?.segment_start);
  const end = Number(segment?.segment_end);
  return JSON.stringify([
    'segment',
    String(segment?.type || ''),
    Number.isFinite(start) ? start : null,
    Number.isFinite(end) ? end : null,
    resolveCommentCacheKey(String(segment?.url ?? "").trim()),
  ]);
}
