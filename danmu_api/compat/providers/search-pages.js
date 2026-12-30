import { throwIfRequestCancelled } from '../../utils/request-budget-util.js';

// A channel owns cursor semantics, not the number of *accepted* items.
// Return next: null only at the end of the feed. Never issue speculative requests.
export async function collectSearchPages({ first, maxPages, limit, keyOf, load }) {
  if (!Number.isSafeInteger(maxPages) || maxPages < 1 || !Number.isSafeInteger(limit) || limit < 1) {
    throw new RangeError('Search pagination requires positive page and result limits');
  }
  const results = [], seen = new Set();
  let cursor = first;
  for (let page = 0; cursor != null && page < maxPages && results.length < limit; page++) {
    throwIfRequestCancelled();
    const { items, next } = await load(cursor);
    throwIfRequestCancelled();
    for (const item of items) {
      if (!item) continue;
      const key = keyOf(item);
      if (seen.has(key)) continue;
      seen.add(key);
      results.push(item);
      if (results.length >= limit) break;
    }
    cursor = next;
  }
  return results;
}
