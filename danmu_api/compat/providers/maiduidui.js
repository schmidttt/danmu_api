// Web groups use resultData and App groups use vodList. A valid empty web
// page is retryable, a page with only filtered clips is not.
export function webSearchGroups(raw) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (data?.msgType !== 0) {
    throw new Error(`搜索失败 (msgType=${data?.msgType}): ${data?.msg || "未知错误"}`);
  }
  if (!Array.isArray(data?.data?.searchResultList)) {
    throw new Error("搜索响应缺少有效的 searchResultList 数组");
  }
  return data.data.searchResultList;
}

export function nativeSearchGroups(raw) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  return Number(data?.msgType) === 0 && Array.isArray(data.data) ? data.data : [];
}

export function appendSearchItems(items, results, types) {
  for (const item of Array.isArray(items) ? items : []) {
    if (!item?.name || !item.uuid) continue;
    const type = item.vodType;
    if (typeof type !== 'number' && !(typeof type === 'string' && type.trim())) continue;
    const code = Number(type);
    if (!Number.isInteger(code) || !Object.prototype.hasOwnProperty.call(types, code)) continue;
    results.push({
      name: item.name, type: types[code], year: item.yearName || null,
      img: item.downImage, url: item.uuid,
    });
  }
  return results;
}

export function episodeRows(raw) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  return Array.isArray(data?.data) ? data.data : [];
}
