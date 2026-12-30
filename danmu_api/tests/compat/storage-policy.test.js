import test from 'node:test';
import assert from 'node:assert/strict';
import { storageCapabilities, snapshotTargets, dispatchSnapshot, retainUntilSettled, queryCacheKeys } from '../../compat/storage-policy.js';
import { Globals } from '../../configs/globals.js';
import { setCommentCache, setFormattedCommentCache, getFormattedCommentCache, upgradeCommentCache } from '../../utils/cache-util.js';

const node = { deployPlatform: 'node', localCacheValid: true, localRedisValid: true, localRedisUrl: 'redis://localhost',
  redisValid: true, redisUrl: 'https://example.invalid', redisToken: 'mock' };

test('查询、追踪和收藏按旧键独立写入，文件与 Redis 收藏键保持兼容', () => {
  assert.deepEqual(queryCacheKeys, ['animes', 'episodeIds', 'episodeNum', 'reqRecords', 'lastSelectMap', 'todayReqNum', 'pipelineTraces']);
  assert.deepEqual(snapshotTargets(node, 'favorites'), [
    { backend: 'file', keys: ['animes', 'episodeIds', 'episodeNum', 'favoritesCache'] }, { backend: 'upstash', keys: ['animes', 'episodeIds', 'episodeNum', 'favoriteCache'] },
  ]);
  for (const group of ['search', 'trace', 'preference']) {
    const targets = snapshotTargets(node, group);
    assert.deepEqual(targets.map(t => t.backend), ['file', 'upstash', 'localRedis']);
    for (const { keys } of targets) assert.deepEqual(keys, {
      search: ['animes', 'episodeIds', 'episodeNum', 'lastSelectMap'],
      trace: ['reqRecords', 'todayReqNum', 'pipelineTraces'], preference: ['lastSelectMap'],
    }[group]);
  }
  assert.throws(() => snapshotTargets(node, 'unknown'));
});

test('无凭据、Forward、禁用文件缓存时不向可选后端发送请求', async () => {
  for (const state of [{}, { ...node, deployPlatform: 'forward' }, { ...node, deployPlatform: 'vercel', redisToken: '' },
    { ...node, localCacheEnabled: false, localRedisUrl: '', redisUrl: '' }]) {
    const writers = new Proxy({}, { get: () => assert.fail('unexpected storage access') });
    await dispatchSnapshot(snapshotTargets(state, 'search'), writers, assert.fail);
    assert.deepEqual(snapshotTargets(state, 'favorites'), []);
    assert.deepEqual(storageCapabilities(state).comments, { file: false, localRedis: false, upstash: false });
  }
});

test('Loon 走本机快照桥，云端只使用配置完整且已连通的 Upstash', () => {
  const loon = { deployPlatform: 'loon', redisValid: true };
  assert.equal(storageCapabilities(loon).favorites, true);
  assert.deepEqual(snapshotTargets(loon, 'favorites'), [{ backend: 'upstash', keys: ['animes', 'episodeIds', 'episodeNum', 'favoriteCache'] }]);
  assert.equal(storageCapabilities(loon).comments.upstash, false);
  const cloud = { ...node, deployPlatform: 'vercel' };
  assert.deepEqual(snapshotTargets(cloud, 'search').map(t => t.backend), ['upstash']);
  cloud.redisValid = false;
  assert.equal(storageCapabilities(cloud).favorites, false);
  assert.deepEqual(snapshotTargets(cloud, 'search'), []);
});

test('登记 waitUntil 抛错时沿用同一写入，单个后端异常不阻断其余写入', async () => {
  const calls = [], failures = [];
  const write = dispatchSnapshot(snapshotTargets(node, 'search'), {
    file() { calls.push('file'); throw new Error('disk'); },
    upstash: async () => { await Promise.resolve(); calls.push('remote'); },
    localRedis: async () => { calls.push('local'); throw new Error('redis'); },
  }, backend => failures.push(backend));
  let retained;
  await retainUntilSettled({ waitUntil(p) { retained = p; throw new Error('closed'); } }, write);
  assert.equal(retained, write);
  assert.deepEqual(calls.sort(), ['file', 'local', 'remote']);
  assert.deepEqual(failures.sort(), ['file', 'localRedis']);
});

test('晚到的 Lite、少量结果和过期转换不能覆盖新 Full 及对应格式缓存', () => {
  Globals.init({ LOG_LEVEL: 'error', COMMENT_CACHE_MIN_COUNT: '2', COMMENT_CACHE_MINUTES: '5' });
  Globals.commentCache = new Map();
  const key = 'segment:test';
  const full = [{ m: 'a' }, { m: 'b' }];
  const first = setCommentCache(key, full);
  assert.equal(setFormattedCommentCache(key, 'xml', { text: 'full' }), true);
  assert.equal(setCommentCache(key, full, { tier: 'lite' }), null);
  assert.equal(setCommentCache(key, full.slice(0, 1)), null);
  assert.equal(getFormattedCommentCache(key, 'xml').result.text, 'full');
  assert.notEqual(setCommentCache(key, full), first);
  assert.equal(upgradeCommentCache(key, full, { expectedGeneration: first }), null);
  assert.equal(setFormattedCommentCache(key, 'xml', { text: 'old' }, { expectedGeneration: first }), false);
  assert.equal(getFormattedCommentCache(key, 'xml'), null);
  Globals.commentCache.get(key).timestamp = 0;
  assert.ok(setCommentCache(key, full, { tier: 'lite' }));
});

test('Node 已恢复的文件索引保留请求快照能力，云端未初始化时不能新建文件写入', () => {
  const state = { deployPlatform: 'cloudflare', localCacheValid: true, queryCacheInitialized: true, queryCacheWritable: { file: true } };
  assert.deepEqual(snapshotTargets(state, 'trace'), [{ backend: 'file', keys: ['reqRecords', 'todayReqNum', 'pipelineTraces'] }]);
  assert.equal(storageCapabilities(state).comments.file, false);
  for (const patch of [{ queryCacheInitialized: false }, { queryCacheWritable: {} }, { localCacheEnabled: false }, { deployPlatform: 'forward' }]) {
    assert.deepEqual(snapshotTargets({ ...state, ...patch }, 'trace'), []);
  }
});
