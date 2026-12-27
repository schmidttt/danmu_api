import test from 'node:test';
import assert from 'node:assert/strict';
import { Globals } from '../../configs/globals.js';
import RegisteredSource, { SEARCH_EMPTY_RETRY_DELAYS_MS } from '../../sources/maiduidui-web.js';
import { mockJsonResponse, withMockFetch } from '../helpers/context.js';

const searchUrl = 'https://www.mddcloud.com.cn/oweApi/search/searchAllResultNew';
const nativeSearchUrl = 'https://mob.mddcloud.com.cn/searchApi/search/getAllSearchResult4820.action';

test('maiduidui web 空结果按显式配置回退到 app 通道', async context => {
  Globals.init({ LOG_LEVEL: 'error' });
  const schedule = globalThis.setTimeout;
  context.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => schedule(fn, Math.min(50, ms), ...args));
  const source = new RegisteredSource();
  const calls = [];
  const nativeResponse = { msgType: 0, data: [{ vodList: [
    { name: '寻秦记', uuid: 'series', vodType: 0, yearName: '2001' },
  ] }] };
  await withMockFetch(async (url) => {
    calls.push(String(url));
    if (String(url) === nativeSearchUrl) return mockJsonResponse(nativeResponse, url);
    return mockJsonResponse({ msgType: 0, data: { searchResultList: [] } }, url);
  }, async () => {
    Globals.init({ SOURCE_CHANNELS: 'maiduidui:web,app', LOG_LEVEL: 'error' });
    const results = await source.search('寻秦记');
    assert.equal(results.length, 1);
    assert.equal(results[0].name, '寻秦记');
  });
  assert.ok(calls.filter(url => url === searchUrl).length === SEARCH_EMPTY_RETRY_DELAYS_MS.length + 1, 'web 空结果重试后回退 app');
  assert.equal(calls.at(-1), nativeSearchUrl, 'app 通道最终兜底');
  Globals.init({});
});

test('maiduidui web 过滤后无有效项或熔断时仍可回退 app 通道', async context => {
  Globals.init({ LOG_LEVEL: 'error' });
  const schedule = globalThis.setTimeout;
  context.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => schedule(fn, Math.min(50, ms), ...args));
  const source = new RegisteredSource();
  const nativeResponse = { msgType: 0, data: [{ vodList: [
    { name: '寻秦记', uuid: 'series', vodType: 0 },
  ] }] };
  const webBlankType = { msgType: 0, data: { searchResultList: [
    { resultData: [{ name: '过滤项', uuid: 'x', vodType: 99 }] },
  ] } };
  const calls = [];
  await withMockFetch(async (url) => {
    calls.push(String(url));
    if (String(url) === nativeSearchUrl) return mockJsonResponse(nativeResponse, url);
    return mockJsonResponse(webBlankType, url);
  }, async () => {
    Globals.init({ SOURCE_CHANNELS: 'maiduidui:web,app', LOG_LEVEL: 'error' });
    const results = await source.search('寻秦记');
    assert.equal(results.length, 1);
    assert.equal(results[0].name, '寻秦记');
  });
  assert.equal(calls.at(-1), nativeSearchUrl, 'web 过滤为空后回退 app');
  Globals.init({});
});

test('maiduidui SOURCE_CHANNELS restricts search to configured channel', async () => {
  const source = new RegisteredSource();
  const calls = [];
  const nativeResponse = { msgType: 0, data: [{ vodList: [
    { name: '寻秦记', uuid: 'series', vodType: 0, yearName: '2001' },
  ] }] };
  const webResponse = { msgType: 0, status: true, data: { searchResultList: [
    { resultData: [{ name: '网页结果', uuid: 'web-series', vodType: 0 }] },
  ] } };
  const fetchImpl = async (url) => {
    calls.push(String(url));
    return String(url) === nativeSearchUrl
      ? mockJsonResponse(nativeResponse, url)
      : mockJsonResponse(webResponse, url);
  };

  Globals.init({ SOURCE_CHANNELS: 'maiduidui:app' });
  const appResults = await withMockFetch(fetchImpl, () => source.search('寻秦记'));
  assert.equal(appResults.length, 1);
  assert.equal(appResults[0].name, '寻秦记');
  assert.deepEqual(calls, [nativeSearchUrl]);

  calls.length = 0;
  Globals.init({ SOURCE_CHANNELS: 'maiduidui:web' });
  const webResults = await withMockFetch(fetchImpl, () => source.search('寻秦记'));
  assert.equal(webResults.length, 1);
  assert.equal(webResults[0].name, '网页结果');
  assert.deepEqual(calls, [searchUrl]);
});
