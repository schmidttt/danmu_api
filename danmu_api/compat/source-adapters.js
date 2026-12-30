import { Envs } from '../configs/envs.js';
import { TencentDanAnySource, YoukuDanAnySource } from '../sources/dan-any-adapters.js';
import MaiduiduiWebSource from '../sources/maiduidui-web.js';
import HongguoSearchSource from '../sources/hongguo-search.js';
import { applySourcePolicy } from './source-policy.js';

// Keep the upstream imports and factory table intact. Only these four factories
// change, before the lazy dependency graph (including Douban) is constructed.
const adapters = new Map([
  ['tencent', () => new TencentDanAnySource()],
  ['youku', () => new YoukuDanAnySource()],
  ['maiduidui', () => new MaiduiduiWebSource()],
  ['hongguo', () => new HongguoSearchSource()],
]);

export function prepareRegistry(definitions) {
  const entries = applySourcePolicy(definitions, Envs.ALLOWED_SOURCES, Envs.MERGE_ALLOWED_SOURCES);
  for (const entry of entries) {
    if (adapters.has(entry.key)) entry.factory = adapters.get(entry.key);
  }
  // Keep the fork's existing order, with the non-searchable fallback last.
  return [...entries.filter(e => e.key !== 'other'), ...entries.filter(e => e.key === 'other')];
}
