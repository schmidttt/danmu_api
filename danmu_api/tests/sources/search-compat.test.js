import test from 'node:test';
import assert from 'node:assert/strict';
import { Globals } from '../../configs/globals.js';
import { mockJsonResponse, withMockFetch } from '../helpers/context.js';
import { expandSearchCell } from '../../sources/hongguo-search.js';
import MaiduiduiWebSource from '../../sources/maiduidui-web.js';

test('Hongguo expands series cards, ignores collections and tolerates malformed cards', () => {
  const regular = { show_type: 612, book_id: '42', video_detail: { series_title: '正片', episode_cnt: 8 } };
  assert.deepEqual(expandSearchCell(regular), [regular]);
  assert.deepEqual(expandSearchCell({ ...regular, content_type: '1003' }), []);
  const series = { series_id: '123456', title: '正片', episode_cnt: 9 };
  const card = { show_type: 612, cell_name: '系列剧', lynx_data: { cell_data: [
    { video_data: [series, { ...series, tag_info: { text: '合 集' } }, null] },
    { video_data: { ...series, series_id: '789', episode_cnt: 0 } }
  ] } };
  for (const lynx_data of [card.lynx_data, JSON.stringify(card.lynx_data)]) {
    assert.deepEqual(expandSearchCell({ ...card, lynx_data }).map(item => item.book_id), ['123456']);
  }
  assert.deepEqual(expandSearchCell({ ...card, lynx_data: '{' }), []);
});

test('Maiduidui shares cooldown across concurrent searches and recovers after 90s', async t => {
  Globals.init({});
  let now = Date.now(), calls = 0;
  t.mock.method(Date, 'now', () => now);
  await withMockFetch(async url => {
    calls++;
    return { ...mockJsonResponse({}, url), ok: false, status: calls === 1 ? 403 : 429 };
  }, async () => {
    const search = () => new MaiduiduiWebSource().search('正片');
    assert.deepEqual(await Promise.all([search(), search()]), [[], []]);
    assert.equal(calls, 1);
    now += 90001;
    await search();
    await search();
    assert.equal(calls, 2);
  });
});
