import test from 'node:test';
import assert from 'node:assert/strict';
import { Globals } from '../../configs/globals.js';
import MaiduiduiSource, { SEARCH_EMPTY_RETRY_DELAYS_MS } from '../../sources/maiduidui-web.js';
import { getSourceByKey } from '../../sources/registry.js';
import { mockJsonResponse, withMockFetch } from '../helpers/context.js';
import { runWithRequestBudget } from '../../utils/request-budget-util.js';

const searchUrl = 'https://www.mddcloud.com.cn/oweApi/search/searchAllResultNew';
const fixedTime = 1795920308501;

test('registered maiduidui source stops retries when its search budget expires', async () => {
  Globals.init({});
  const source = getSourceByKey('maiduidui');
  assert.ok(source instanceof MaiduiduiSource);
  let calls = 0;
  await withMockFetch(async url => {
    calls++;
    return mockJsonResponse({ msgType: 0, data: { searchResultList: [] } }, url);
  }, async () => {
    await assert.rejects(runWithRequestBudget(100, () => source.search('测试')), { name: 'AbortError' });
    assert.equal(calls, 1);
  });
});

test('maiduidui searches the web endpoint and maps item vodType rather than outer group type', async context => {
  Globals.init({});
  context.mock.method(Date, 'now', () => fixedTime);
  const source = new MaiduiduiSource();
  const payload = {
    msgType: 0,
    status: true,
    data: { searchResultList: [
      { type: 3, resultData: [
        { name: '寻秦记(粤)', uuid: 'series', vodType: 0, materialName: '奇幻', yearName: '2001', downImage: 'https://example.test/cover.jpg' },
        { name: '寻秦记电影', uuid: 'movie', vodType: '1' },
        { name: '寻秦记的秘密', uuid: 'variety', vodType: 2 },
        { name: '花絮', uuid: 'clip', vodType: 3 },
        { name: '未知类型', uuid: 'unknown', vodType: 99 },
        ...[undefined, null, '', ' ', false, {}].map(vodType => ({ name: '无效类型', uuid: 'invalid', vodType })),
        { uuid: 'no-name', vodType: 0 },
        { name: 'no-uuid', vodType: 0 },
        null,
      ] },
      null,
      { type: 4, resultData: {} },
    ] },
  };
  const calls = [];
  const results = await withMockFetch(async (url, options) => {
    calls.push({ url, options });
    return mockJsonResponse(payload, url);
  }, () => source.search('寻秦记'));

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, searchUrl);
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers['Content-Type'], 'application/json');
  assert.match(calls[0].options.headers['User-Agent'], /^Mozilla\/5\.0 /);
  assert.equal(calls[0].options.headers['Origin'], 'https://www.mddcloud.com.cn');
  assert.equal(calls[0].options.headers['Referer'], 'https://www.mddcloud.com.cn/search?q=%E5%AF%BB%E7%A7%A6%E8%AE%B0');
  assert.equal(calls[0].options.headers['Cache-Control'], 'no-cache');
  assert.deepEqual(JSON.parse(calls[0].options.body), source.getWebSearchPayload('寻秦记'));
  assert.deepEqual(results, [
    { name: '寻秦记(粤)', type: '剧集', year: '2001', img: 'https://example.test/cover.jpg', url: 'series' },
    { name: '寻秦记电影', type: '电影', year: null, img: undefined, url: 'movie' },
    { name: '寻秦记的秘密', type: '综艺', year: null, img: undefined, url: 'variety' },
  ]);
});

test('maiduidui distinguishes empty searches from business errors and malformed responses', async context => {
  Globals.init({ LOG_LEVEL: 'error' });
  context.mock.method(console, 'error', () => {});
  const source = new MaiduiduiSource();
  const cases = [
    { body: { msgType: 0, data: { searchResultList: [] } }, error: false, requests: SEARCH_EMPTY_RETRY_DELAYS_MS.length + 1 },
    { body: { msgType: 0, data: { searchResultList: [{ resultData: [] }] } }, error: false, requests: SEARCH_EMPTY_RETRY_DELAYS_MS.length + 1 },
    { body: { msgType: 1011, status: true, msg: '签名错误！', data: { searchResultList: [] } }, error: /1011.*签名错误/, requests: 1 },
    { body: { status: true, data: { searchResultList: [] } }, error: /msgType/, requests: 1 },
    { body: { msgType: 0, data: null }, error: /searchResultList/, requests: 1 },
    { body: { msgType: 0, data: { searchResultList: {} } }, error: /searchResultList/, requests: 1 },
    { body: '<html>gateway error</html>', error: /getMaiduiduiAnimes error/, requests: 1 },
  ];
  for (const { body, error, requests: requestsExpected } of cases) {
    const start = Globals.logBuffer.length;
    let requests = 0;
    assert.deepEqual(await withMockFetch(async url => {
      requests++;
      return mockJsonResponse(body, url);
    }, () => source.search('寻秦记')), []);
    assert.equal(requests, requestsExpected);
    const errors = Globals.logBuffer.slice(start).filter(entry => entry.level === 'error');
    if (error) assert.match(errors.map(entry => entry.message).join('\n'), error);
    else assert.deepEqual(errors, []);
  }
  assert.deepEqual(await withMockFetch(async () => { throw new Error('search unavailable'); }, () => source.search('寻秦记')), []);
  assert.match(Globals.logBuffer.at(-1).message, /search unavailable/);
});

test('maiduidui retries transient empty searches before returning no matches', async context => {
  Globals.init({ LOG_LEVEL: 'info' });
  context.mock.method(console, 'error', () => {});
  const source = new MaiduiduiSource();
  let requests = 0;
  let logStart = 0;
  const results = await withMockFetch(async () => {
    requests++;
    if (requests === 1) {
      return mockJsonResponse({ msgType: 0, data: { searchResultList: [] } }, searchUrl);
    }
    return mockJsonResponse({ msgType: 0, data: { searchResultList: [
      { type: 3, resultData: [{ name: '寻秦记(普通话)', uuid: 'series', vodType: 0 }] },
    ] } }, searchUrl);
  }, () => source.search('寻秦记'));

  assert.equal(requests, 2);
  assert.deepEqual(results, [
    { name: '寻秦记(普通话)', type: '剧集', year: null, img: undefined, url: 'series' },
  ]);

  requests = 0;
  logStart = Globals.logBuffer.length;
  const recoveredAfterDegrade = await withMockFetch(async () => {
    requests++;
    if (requests <= 3) {
      return mockJsonResponse({ msgType: 0, data: { searchResultList: [] } }, searchUrl);
    }
    return mockJsonResponse({ msgType: 0, data: { searchResultList: [
      { type: 3, resultData: [{ name: '寻秦记(粤)', uuid: 'series', vodType: 0 }] },
    ] } }, searchUrl);
  }, () => source.search('寻秦记'));
  assert.equal(requests, 4);
  assert.equal(recoveredAfterDegrade.length, 1);
  assert.match(
    Globals.logBuffer.slice(logStart).map(entry => entry.message).join('\n'),
    /搜索找到 1 个有效结果（空结果重试 3 次后恢复）/,
  );

  requests = 0;
  logStart = Globals.logBuffer.length;
  const finalResults = await withMockFetch(async () => {
    requests++;
    return mockJsonResponse({ msgType: 0, data: { searchResultList: [] } }, searchUrl);
  }, () => source.search('寻秦记'));
  assert.deepEqual(finalResults, []);
  assert.equal(requests, SEARCH_EMPTY_RETRY_DELAYS_MS.length + 1);
  const emptyLogs = Globals.logBuffer.slice(logStart).map(entry => entry.message);
  SEARCH_EMPTY_RETRY_DELAYS_MS.forEach((delay, index) => {
    assert.match(emptyLogs.join('\n'), new RegExp(`上游搜索返回空 searchResultList（第 ${index + 1}/${SEARCH_EMPTY_RETRY_DELAYS_MS.length + 1} 次），${delay}ms 后重试`));
  });
  assert.match(emptyLogs.join('\n'), new RegExp(`上游搜索连续 ${SEARCH_EMPTY_RETRY_DELAYS_MS.length + 1} 次返回空 searchResultList \\(HTTP 200, msgType=0\\)`));
});
