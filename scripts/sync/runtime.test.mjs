import test from 'node:test';
import assert from 'node:assert/strict';
import { applySourcePolicy, readSourceOrder, resolveSearchFallbackSources } from '../../danmu_api/compat/source-policy.js';
import { mapWithConcurrency, settleSegmentBatches } from '../../danmu_api/compat/segment-scheduler.js';

test('new sources stay optional and cannot grant themselves direct or merge access', () => {
  const definitions = [
    { key: 'future', canDirect: true, canMerge: true },
    { key: 'other', canSearch: true },
    { key: 'vod', extraSearchArgs: true },
    { key: 'renren', canDirect: false },
  ];
  const result = applySourcePolicy(definitions, ['vod','renren','other'], ['renren','other']);
  assert.deepEqual(result.map(x => x.key), ['future','other','vod','renren']);
  for (const item of result.slice(0, 2)) {
    assert.deepEqual([item.canDirect, item.canMerge, item.canHandle, item.canSearch], [false,false,false,false]);
  }
  assert.equal(result[3].canDirect, false);
  assert.equal(result[3].canMerge, true);
  assert.deepEqual(result[2].searchArgs('电影','12','vod'), ['电影','12','vod']);
  assert.equal(definitions[2].searchArgs, undefined);
});

test('legacy order, disabled fallback, filters and request-local defaults are preserved', () => {
  const env = { accessedEnvVars: new Map(), ALLOWED_SOURCES: ['360','douban','renren','iqiyi','tencent'],
    get: (key, value) => key === 'SOURCE_ORDER' ? ' douban,360,missing,renren' : 'none' };
  assert.deepEqual(readSourceOrder(env), ['douban','360','renren']);
  assert.deepEqual(readSourceOrder(env, true), []);
  env.get = () => 'invalid';
  const order = readSourceOrder(env);
  order.pop();
  assert.deepEqual(readSourceOrder(env), ['tencent','iqiyi','youku','imgo','bilibili','migu']);
  assert.deepEqual(env.accessedEnvVars.get('SOURCE_ORDER'), []);
  assert.deepEqual(resolveSearchFallbackSources(['360'], ['360','iqiyi','iqiyi','', 'tencent']), ['iqiyi','tencent']);
});

test('worker pool bounds work and preserves input order through synchronous and async failure', async () => {
  let running = 0, peak = 0;
  const result = await mapWithConcurrency([0,1,2,3,4], 2, i => {
    if (i === 1) throw Error('sync');
    peak = Math.max(peak, ++running);
    return new Promise(resolve => setImmediate(resolve)).then(() => {
      running--;
      if (i === 3) throw Error('async');
      return i;
    });
  });
  assert.equal(peak, 2);
  assert.deepEqual(result.map(r => r.value ?? r.reason.message), [0,'sync',2,'async',4]);
});

test('a stalled segment cannot block the result or launch a queued batch after cancellation', async () => {
  const calls = [];
  let finish;
  const ret = await settleSegmentBatches([0,1,2], 2, 30, (item, signal) => {
    calls.push([item, signal]);
    if (item === 0) return 'ok';
    return new Promise(resolve => { finish = resolve; });
  });
  assert.equal(ret.timedOut, true);
  assert.ok(calls[1][1].aborted);
  finish('late');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.map(x => x[0]), [0,1]);
  assert.deepEqual(ret.results, [{ index: 0, status: 'fulfilled', value: 'ok' }]);
});
