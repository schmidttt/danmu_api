import test from 'node:test';
import assert from 'node:assert/strict';
import { Globals } from '../../configs/globals.js';
import { getSourceByKey, getSourceMetaByKey, getInitializedSourceKeys } from '../../sources/registry.js';
import { resolveCommentCacheKey, resolveSegmentCacheKey, resolveEpisodeCount, resolveSearchFallbackSources } from '../../apis/dandan-api.js';
import { usesSeriesPreference, usesSeasonCacheChain } from '../../compat/episode-policy.js';
import HongguoSearchSource from '../../sources/hongguo-search.js';
import MaiduiduiWebSource from '../../sources/maiduidui-web.js';
import { TencentDanAnySource, YoukuDanAnySource } from '../../sources/dan-any-adapters.js';

test('registry keeps downstream adapters lazy and shares dependencies', () => {
  Globals.init({ LOG_LEVEL: 'error' });
  assert.deepEqual(getInitializedSourceKeys(), []);
  for (const [key, Adapter] of Object.entries({
    hongguo: HongguoSearchSource, maiduidui: MaiduiduiWebSource,
    tencent: TencentDanAnySource, youku: YoukuDanAnySource,
  })) {
    assert.ok(getSourceByKey(key) instanceof Adapter, key);
    assert.equal(getSourceMetaByKey(key).instance, getSourceByKey(key));
  }
  assert.equal(getSourceByKey('douban').tencentSource, getSourceByKey('tencent'));
  assert.equal(getSourceMetaByKey('other').canSearch, false);
});

test('legacy API keeps special episodes, structured series IDs and fallbacks separate', () => {
  assert.equal(usesSeriesPreference(0, 1), false);
  assert.equal(usesSeasonCacheChain('0'), false);
  assert.equal(usesSeriesPreference(1, 1), true);
  assert.equal(resolveEpisodeCount(23, 1, [{ url: 'hongguo:series:v1:12' }]), 23);
  assert.equal(resolveEpisodeCount(23, 1, [{ url: 'hongguo:v1:12:1:30' }]), 1);
  assert.deepEqual(resolveSearchFallbackSources(['iqiyi'], ['iqiyi','360','360']), ['360']);
});

test('legacy cache keys distinguish offsets, merged series, providers and time windows', () => {
  const url = 'hongguo:series:v1:12';
  Globals.init({ LOG_LEVEL: 'error', HONGGUO_MERGE_ALL_EPISODES: 'false' });
  assert.equal(resolveCommentCacheKey(url), url);
  assert.equal(resolveCommentCacheKey(url, '2.5'), JSON.stringify([url, 'DANMU_OFFSET', '2.5']));
  Globals.init({ LOG_LEVEL: 'error', HONGGUO_MERGE_ALL_EPISODES: 'true' });
  assert.equal(resolveCommentCacheKey(url), url + '::hongguo-all-episodes');
  const segment = { type: 'tencent', url: 'https://example.org/id', segment_start: 0, segment_end: 50 };
  const key = resolveSegmentCacheKey(segment);
  assert.equal(key, JSON.stringify(['segment', 'tencent', 0, 50, segment.url]));
  assert.notEqual(key, resolveSegmentCacheKey({ ...segment, type: 'youku' }));
  assert.notEqual(key, resolveSegmentCacheKey({ ...segment, segment_start: 1 }));
});
