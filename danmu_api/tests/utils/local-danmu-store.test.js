import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Globals } from '../../configs/globals.js';
import { getLocalDanmu, localDanmuFileName } from '../../utils/local-danmu-store.js';
import { handleLocalDanmuUpload } from '../../apis/local-danmu-api.js';
import { buildLegacyLocalDanmuResourceKey } from '../../utils/local-danmu-parser.js';

test('local resource write checks distinguish missing files from unreadable existing data', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'danmu-local-write-check-'));
  t.mock.method(process, 'cwd', () => root);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  Globals.init({ LOG_LEVEL: 'error' });
  Globals.deployPlatform = 'node';
  const key = 'legacy|2024|tv|1';
  assert.equal(await getLocalDanmu(key, { forWrite: true }), null);
  const folder = path.join(root, '.cache', 'local-danmu');
  await fs.mkdir(folder, { recursive: true });
  const target = path.join(folder, localDanmuFileName(key));
  await fs.writeFile(target, '{broken', 'utf8');
  assert.equal(await getLocalDanmu(key), null);
  await assert.rejects(getLocalDanmu(key, { forWrite: true }), /无法读取已有弹幕资源/);
  assert.equal(await fs.readFile(target, 'utf8'), '{broken');
  const resource = { resourceKey: key, title: 'legacy', comments: [{ m: 'preserved' }] };
  await fs.writeFile(target, JSON.stringify(resource), 'utf8');
  assert.deepEqual(await getLocalDanmu(key, { forWrite: true }), resource);
});

test('disconnected cloud storage skips reads and refuses upload preflight', async t => {
  Globals.init({ LOG_LEVEL: 'error' });
  Globals.deployPlatform = 'vercel';
  Globals.redisValid = false;
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected request'); });
  assert.equal(await getLocalDanmu('missing'), null);
  await assert.rejects(getLocalDanmu('missing', { forWrite: true }), /云端 Redis 未连接/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('cloud uploads preserve legacy identities and keep dotted titles independent', async t => {
  Globals.init({ LOG_LEVEL: 'error', UPSTASH_REDIS_REST_URL: 'https://redis.example', UPSTASH_REDIS_REST_TOKEN: 'synthetic-test-token' });
  Globals.deployPlatform = 'vercel';
  Globals.redisValid = true;
  Globals.upstashHashes = {};
  const data = new Map();
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const pathname = new URL(url).pathname;
    if (pathname.startsWith('/get/')) return Response.json({ result: data.get(decodeURIComponent(pathname.slice(5))) ?? null });
    assert.ok(pathname.startsWith('/set/'), 'only mocked Redis reads and writes are allowed');
    data.set(decodeURIComponent(pathname.slice(5)), options.body);
    return Response.json({ result: 'OK' });
  });
  const fields = { title: 'Dr. Alpha', year: 2024, type: 'tv', episode: 1 };
  const legacyKey = buildLegacyLocalDanmuResourceKey(fields);
  const legacy = { ...fields, resourceKey: legacyKey, comments: [{ p: '1,1,16777215', m: 'old' }] };
  data.set(`localDanmu:data:${legacyKey}`, JSON.stringify(legacy));
  data.set('localDanmu:index', JSON.stringify([{ ...fields, resourceKey: legacyKey }]));
  const upload = async (title, message) => {
    const form = new FormData();
    for (const [key, value] of Object.entries({ ...fields, title })) form.append(key, String(value));
    form.append('file', new Blob([JSON.stringify({ comments: [{ p: '1,1,16777215', m: message }] })]), 'danmu.json');
    const response = await handleLocalDanmuUpload(new Request('http://localhost/api/local-danmu/upload', { method: 'POST', body: form }));
    assert.equal(response.status, 200);
    return (await response.json()).resource;
  };
  const other = await upload('Dr', 'separate');
  assert.notEqual(other.resourceKey, legacyKey);
  assert.equal((await getLocalDanmu(legacyKey)).comments[0].m, 'old');
  const replaced = await upload(fields.title, 'updated');
  assert.equal(replaced.resourceKey, legacyKey);
  assert.equal((await getLocalDanmu(legacyKey)).comments[0].m, 'updated');
  assert.equal((await getLocalDanmu(other.resourceKey)).comments[0].m, 'separate');
  const index = JSON.parse(data.get('localDanmu:index'));
  assert.equal(index.length, 2);
  assert.ok(index.every(resource => !('comments' in resource)));
  data.set('localDanmu:data:unreadable', JSON.stringify({ error: 'synthetic read failure' }));
  await assert.rejects(getLocalDanmu('unreadable', { forWrite: true }), /无法读取已有弹幕资源/);
});
