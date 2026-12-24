import HongguoSource from './hongguo.js';

function isCollection(entry) {
  return Number(entry?.content_type) === 1003 || String(entry?.tag_info?.text ?? '').replace(/\s+/g, '') === '合集';
}

// Adapt app cards to the existing parser, keeping its dedupe, pagination and detail fallback.
export function expandSearchCell(cell) {
  if (!cell || isCollection(cell)) return [];
  const video = Array.isArray(cell.video_data) ? cell.video_data[0] : cell.video_data;
  if ([video, video?.video_detail, video?.album_info, video?.video_detail?.album_info,
    cell.video_detail, cell.video_detail?.album_info].some(isCollection)) return [];
  let data = cell.lynx_data;
  if (Number(cell.show_type) !== 612 || !['系列剧', '其他版本'].includes(String(cell.cell_name).trim())
    || !data || (typeof data === 'string' && !data.trim())) return [cell];
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch { return []; }
  }
  if (!Array.isArray(data?.cell_data)) return [];
  const results = [];
  for (const row of data.cell_data) {
    if (isCollection(row)) continue;
    for (const item of Array.isArray(row?.video_data) ? row.video_data : [row?.video_data]) {
      const detail = item?.video_detail;
      const id = String(item?.series_id ?? '').trim();
      const count = Number(item?.episode_cnt ?? detail?.episode_cnt);
      if (!id || !Number.isFinite(count) || count <= 0 ||
          [item, detail, item.album_info, detail?.album_info].some(isCollection)) continue;
      results.push({ book_id: id, video_data: item, video_detail: detail, create_time: row.create_time ?? cell.create_time });
    }
  }
  return results;
}

export default class HongguoSearchSource extends HongguoSource {
  async request(method, path, options) {
    const payload = await super.request(method, path, options);
    const tab = payload?.search_tabs?.[0];
    if (path !== '/reading/bookapi/search/tab/v' || !Array.isArray(tab?.data)) return payload;
    const data = tab.data.flatMap(expandSearchCell);
    // A page of filtered collections can precede a page of real series.
    if (tab.data.length && tab.has_more && !data.length) data.push(null);
    return { ...payload, search_tabs: [{ ...tab, data }, ...payload.search_tabs.slice(1)] };
  }
}
