import test from 'node:test';
import assert from 'node:assert/strict';
import { requestBudgetContext } from '../../utils/request-budget-util.js';
import { cacheDetails, completeDetails, embeddedJson } from '../../compat/providers/hongguo.js';
import { collectSearchPages } from '../../compat/providers/search-pages.js';
import { createSearchGate } from '../../compat/providers/search-gate.js';
import { nativeSearchGroups, webSearchGroups } from '../../compat/providers/maiduidui.js';

test('an empty filtered page is not end-of-feed, first result wins and both limits apply', async () => {
  const pages = [[1, 1], [], [1, 2, 3], [4]];
  const calls = [];
  const options = {
    first: 0, maxPages: 4, limit: 2, keyOf: item => item.id,
    load: async cursor => {
      calls.push(cursor);
      return { items: pages[cursor].map(id => ({ id, cursor })), next: cursor + 1 };
    },
  };
  assert.deepEqual(await collectSearchPages(options), [{ id: 1, cursor: 0 }, { id: 2, cursor: 2 }]);
  assert.deepEqual(calls, [0, 1, 2]);
  await assert.rejects(collectSearchPages({ ...options, limit: Infinity }), RangeError);
  await assert.rejects(collectSearchPages({ ...options, maxPages: 0 }), RangeError);
  assert.equal(calls.length, 3);
  calls.length = 0;
  assert.deepEqual(await collectSearchPages({ ...options, maxPages: 2 }), [{ id: 1, cursor: 0 }]);
  assert.deepEqual(calls, [0, 1]);
});

test('a cancelled page does not advance its cursor or return late results', async () => {
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(requestBudgetContext.run({ signal: controller.signal }, () => collectSearchPages({
    first: 1, maxPages: 3, limit: 10, keyOf: row => row.id,
    load: async () => {
      calls++;
      controller.abort();
      return { items: [{ id: 'late' }], next: 2 };
    },
  })), { name: 'AbortError' });
  assert.equal(calls, 1);
});

test('queued cancellation and transport errors leave the shared gate usable', async () => {
  const gate = createSearchGate({ intervalMs: 0, cooldownMs: 500, isLimited: () => false });
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  const first = gate(() => waiting);
  const controller = new AbortController();
  let calls = 0;
  const second = requestBudgetContext.run({ signal: controller.signal }, () => gate(() => calls++));
  controller.abort();
  release('done');
  assert.equal(await first, 'done');
  await assert.rejects(second, { name: 'AbortError' });
  assert.equal(calls, 0);
  await assert.rejects(gate(() => { throw new Error('offline'); }), /offline/);
  assert.equal(await gate(() => 'ready'), 'ready');
});

test('cooldown is scoped to one channel even if another uses the same policy', async t => {
  let now = 100;
  t.mock.method(Date, 'now', () => now);
  const options = { intervalMs: 0, cooldownMs: 500, isLimited: value => value === 429 };
  const first = createSearchGate(options), second = createSearchGate(options);
  assert.equal(await first(() => 429), null);
  assert.equal(await first(() => assert.fail('cooldown should prevent transport')), null);
  assert.equal(await second(() => 200), 200);
  now += 500;
  assert.equal(await first(() => 200), 200);
});

test('HTML data with nested structures, escaped quotes or truncation is parsed without evaluation', () => {
  const row = { name: '字面量 ] } " [', nested: ['a', { b: [1] }] };
  const parse = html => embeddedJson(html, '"searchList":', '[', ']', []);
  assert.deepEqual(parse('<script>{"searchList": ' + JSON.stringify([row]) + ',"more":[]}</script>'), [row]);
  assert.deepEqual(parse('{"searchList":[{"name":"截断"}'), []);
  assert.deepEqual(parse('{"searchList":{}}'), []);
  assert.deepEqual(parse(undefined), []);
});

test('a shorter late catalog keeps the more complete cache, with capacity and expiry enforced', t => {
  let now = 100;
  t.mock.method(Date, 'now', () => now);
  const cache = new Map();
  const details = count => ({ episodes: Array.from({ length: count }, () => ({ vid: 'v1_demo' })), resolvedCount: count });
  const full = details(3);
  cacheDetails(cache, 'A', full, 2);
  cacheDetails(cache, 'A', details(2), 2);
  assert.equal(completeDetails(cache.get('A'), 3, Boolean), full);
  now += 300_000;
  assert.equal(completeDetails(cache.get('A'), 3, Boolean), null);
  cacheDetails(cache, 'B', full, 2);
  cacheDetails(cache, 'C', full, 2);
  assert.deepEqual([...cache.keys()], ['B', 'C']);
});

test('Maiduidui keeps native string codes separate from strict web response validation', () => {
  assert.deepEqual(nativeSearchGroups('{"msgType":"0","data":[{"vodList":[]}]}'), [{ vodList: [] }]);
  assert.deepEqual(nativeSearchGroups({ msgType: 1 }), []);
  assert.deepEqual(webSearchGroups({ msgType: 0, data: { searchResultList: [] } }), []);
  assert.throws(() => webSearchGroups({ msgType: '0' }), /msgType/);
  assert.throws(() => webSearchGroups({ msgType: 0, data: {} }), /searchResultList/);
});
