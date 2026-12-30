import test from 'node:test';
import assert from 'node:assert/strict';
import { requestBudgetContext } from '../../utils/request-budget-util.js';
import { Globals } from '../../configs/globals.js';
import { withMockFetch, mockJsonResponse } from '../helpers/context.js';
import Hongguo from '../../sources/hongguo-search.js';
import HongguoBase from '../../sources/hongguo.js';
import Maiduidui from '../../sources/maiduidui-web.js';
import MaiduiduiBase from '../../sources/maiduidui.js';
import { findEpisodeByNumber, filterSameEpisodeTitle } from '../../apis/dandan-api.js';

test('Hongguo continues after a collection-only page, preserves cursors and deduplicates series', async t => {
  Globals.init({ LOG_LEVEL: 'error' });
  const calls = [];
  const pages = [
    { data: [{ content_type: 1003 }], has_more: true, next_offset: 9, passback: 'next', search_id: 'fixture' },
    { data: [
      { show_type: 612, cell_name: '系列剧', lynx_data: { cell_data: [
        { video_data: [{ series_id: '42', episode_cnt: 6, title: '样例' }] }
      ] } },
      { book_id: '42', video_detail: { series_title: '重复', episode_cnt: 6 } },
    ], has_more: false },
  ];
  t.mock.method(HongguoBase.prototype, 'request', async (_method, _path, options) => {
    calls.push(options.extraQuery);
    return { search_tabs: [pages.shift()] };
  });
  const result = await withMockFetch(url => mockJsonResponse({}, url), () => new Hongguo().search('样例'));
  assert.deepEqual(calls.map(q => [q.offset, q.passback, q.search_id]), [
    ['0', undefined, undefined], ['9', 'next', 'fixture'],
  ]);
  assert.deepEqual(result, [{ seriesId: '42', name: '样例', episodeCount: 6, score: '', year: null, imageUrl: '' }]);
});

test('Hongguo combines partial details without shifting a gap and reuses only the complete result', async () => {
  Globals.init({ LOG_LEVEL: 'error' });
  const source = new Hongguo();
  const videos = [{ vid: '7000000000000000003', vid_index: 3, duration: 60 }];
  let calls = 0;
  source.request = async () => {
    calls++;
    return { data: { sample: { video_data: { video_list: videos, episode_cnt: 3 } } } };
  };
  await withMockFetch(async () => new Response('<script>{"seriesDetail":{"vid_list":["v1_first"],"episode_cnt":3}}</script>'), async () => {
    const partial = await source.getEpisodes('sample');
    assert.deepEqual(partial.episodes.map(ep => ep.vid), ['v1_first', '__unresolved__', videos[0].vid]);
    assert.equal(partial.resolvedCount, 2);
    assert.equal(source.episodeListCache.size, 0);
    videos.push({ vid: '7000000000000000002', vid_index: 2 });
    const full = await source.getEpisodes('sample');
    assert.equal(full.resolvedCount, 3);
    assert.equal(await source.getEpisodes('sample'), full);
    assert.equal(calls, 2);
  });
});

test('Maiduidui accepts web and native item shapes with the same output on both entry points', async () => {
  const rows = [
    { name: '测试剧', uuid: 'abc', vodType: '0', yearName: '2023' },
    { name: '短片', uuid: 'def', vodType: 3 }, null,
  ];
  const expected = [{ name: '测试剧', url: 'abc', type: '剧集', year: '2023', img: undefined }];
  const web = { msgType: 0, data: { searchResultList: [{ resultData: rows }] } };
  const app = { msgType: '0', data: [{ vodList: rows }] };
  Globals.init({ LOG_LEVEL: 'error', SOURCE_CHANNELS: 'maiduidui:app' });
  await withMockFetch(url => mockJsonResponse(String(url).includes('/searchApi/') ? app : web, url), async () => {
    assert.deepEqual(await new MaiduiduiBase().search('测试剧'), expected);
    assert.deepEqual(await new Maiduidui().search('测试剧'), expected);
  });
});

test('Maiduidui duration lookup and episode list preserve the historical DTOs and order', async () => {
  Globals.init({ LOG_LEVEL: 'error' });
  const data = [{ uuid: 'a1', name: '上集', duration: 38 }, { uuid: 'a2', name: '下集', duration: 49 }];
  const source = new Maiduidui();
  await withMockFetch(url => mockJsonResponse({ data }, url), async () => {
    assert.deepEqual(await source.getEpisodes('abc'), [
      { title: '上集', episodeId: 'a1' }, { title: '下集', episodeId: 'a2' },
    ]);
    assert.equal(await source.getDetail('https://www.mddcloud.com.cn/video/abc.html?uuid=a2'), 49);
    assert.equal(await source.getDetail('https://www.mddcloud.com.cn/video/abc.html?uuid=a3'), 0);
  });
});

test('regular episodes outrank extras while sparse, offset and per-platform numbers stay distinct', () => {
  Globals.init({ LOG_LEVEL: 'error' });
  const episodes = Object.freeze([
    { episodeNumber: 1, episodeTitle: '【qq】第2集 人物关系图', episodeId: 'extra' },
    { episodeNumber: 2, episodeTitle: '【qq】第2集', episodeId: 'main' },
    { episodeNumber: 3, episodeTitle: '【bilibili】第2集', episodeId: 'other' },
  ].map(Object.freeze));
  assert.equal(findEpisodeByNumber(episodes, 2, 2), episodes[1]);
  assert.equal(findEpisodeByNumber(episodes, 2, 2, 'bilibili'), episodes[2]);
  assert.equal(findEpisodeByNumber(episodes, 1, 1), null);
  assert.equal(findEpisodeByNumber(episodes.slice(0, 1), 2, 2), episodes[0]);
  assert.equal(filterSameEpisodeTitle(episodes, { ordinalOnly: true })[0].episodeId, 'main');
  const local = [{ episodeTitle: '第7集', episodeNumber: 7, url: 'local:fixture' }];
  assert.equal(findEpisodeByNumber(local, 7, 1), null);
  assert.equal(findEpisodeByNumber(local, 1, 1, null, { ordinalOnly: true, exactOnly: true }), null);
});

test('a late incomplete Hongguo response cannot evict a newer complete catalog', async () => {
  Globals.init({ LOG_LEVEL: 'error' });
  const source = new Hongguo();
  const first = { vid: '7000000000000000001', vid_index: 1 };
  const second = { vid: '7000000000000000002', vid_index: 2 };
  const payload = video_list => ({ data: { video_data: { episode_cnt: 2, video_list } } });
  let started, release, calls = 0;
  const pending = new Promise(resolve => { release = resolve; });
  const sent = new Promise(resolve => { started = resolve; });
  source.request = async () => {
    if (++calls === 1) {
      started();
      return pending;
    }
    return payload([first, second]);
  };
  await withMockFetch(async () => new Response('<html/>'), async () => {
    const late = source.getEpisodes('sample');
    await sent;
    const full = await source.getEpisodes('sample');
    release(payload([first]));
    assert.equal((await late).resolvedCount, 1);
    assert.equal(full.resolvedCount, 2);
    assert.equal(await source.getEpisodes('sample'), full);
    assert.equal(calls, 2);
  });
});

test('a cancelled Hongguo App detail request cannot write a late complete result', async () => {
  Globals.init({ LOG_LEVEL: 'error' });
  const source = new Hongguo();
  const controller = new AbortController();
  source.request = async () => {
    controller.abort();
    return { data: { video_data: { video_list: [{ vid: '7000000000000000001' }] } } };
  };
  await withMockFetch(async () => new Response('<html/>'), async () => {
    const pending = requestBudgetContext.run({ signal: controller.signal }, () => source.getEpisodes('sample'));
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(source.episodeListCache.size, 0);
  });
});
