import test from 'node:test';
import assert from 'node:assert/strict';
import { Envs } from '../../configs/envs.js';
import { Globals } from '../../configs/globals.js';
import { handleConfig } from '../../apis/system-api.js';

test('配置项单一映射，敏感标记、运行态、追踪和页面元数据不漂移', () => {
  const values = Envs.load({});
  const seen = new Set();
  for (const [key, meta] of Object.entries(values.envVarConfig)) {
    assert.ok(Object.hasOwn(values, meta.accessor), key);
    assert.ok(!seen.has(meta.accessor), key);
    seen.add(meta.accessor);
    assert.ok(meta.description && meta.category && meta.type, key);
    assert.equal(Envs.sensitiveKeys.has(key), Boolean(meta.sensitive), key);
    assert.equal(Envs.accessedEnvVars.has(key), true, key);
    assert.equal('initial' in meta || 'normalize' in meta, false, key);
  }
});

test('沿用旧的零值、字符串、数字上限和引擎回退语义', () => {
  const values = Envs.load({
    SEARCH_TIMEOUT_MS: '0', TENCENT_DANMU_DEADLINE_MS: '-1', YOUKU_CONCURRENCY: '40',
    IQIYI_CONCURRENCY: '0', TENCENT_CONCURRENCY: '301', GROUP_MINUTE: '0',
    VOD_REQUEST_TIMEOUT: '10000', ASS_FONT_SIZE: '38', COMMENT_CACHE_MINUTES: '0',
    DAN_ANY_BACKEND: ' JS ', DAN_ANY_MODE: 'unknown', DAN_ANY_EXPORT_EMBED: ' NONE ',
  });
  assert.deepEqual([values.searchTimeoutMs, values.tencentDanmuDeadlineMs, values.youkuConcurrency,
    values.iqiyiConcurrency, values.tencentConcurrency, values.groupMinute, values.commentCacheMinutes],
  [18000, 1000, 16, 1, 200, 0, 0]);
  assert.equal(values.vodRequestTimeout, '10000');
  assert.equal(values.assFontSize, '38');
  assert.deepEqual([values.danAnyBackend, values.danAnyMode, values.danAnyExportEmbed], ['js', 'lite', 'none']);
  assert.throws(() => Envs.load({ SEARCH_TIMEOUT_MS: 'invalid' }), /SEARCH_TIMEOUT_MS/);
});

test('非管理配置不能返回 AI 地址和凭据，管理端可编辑原始值', async () => {
  const endpoint = 'https://private.example.invalid/synthetic-credential';
  Globals.init({ AI_BASE_URL: endpoint, AI_API_KEY: 'fake#key', ADMIN_TOKEN: 'test-admin', TOKEN: 'test-user' });
  Globals.currentToken = 'test-user';
  const preview = await handleConfig(false).json();
  assert.ok(!JSON.stringify(preview).includes('synthetic-credential'));
  assert.ok(!JSON.stringify(preview).includes('fake#key'));
  assert.match(preview.envs.AI_BASE_URL, /^\*+$/);
  Globals.currentToken = 'test-admin';
  const admin = await handleConfig(true).json();
  assert.equal(admin.originalEnvVars.AI_BASE_URL, endpoint);
  assert.equal(admin.originalEnvVars.AI_API_KEY, 'fake#key');
  assert.equal(Globals.envs.aiBaseUrl, endpoint);
});

test('upstream provider and Lite defaults coexist with fork controls and masked AI endpoints', () => {
  const defaults = Envs.load({});
  assert.equal(defaults.aiProvider, 'openai');
  assert.equal(defaults.danAnyMode, 'lite');
  assert.equal(defaults.commentCacheMinCount, 1);
  assert.equal(defaults.youkuConcurrency, 16);
  assert.deepEqual(defaults.sourceOrderArr, ['tencent','iqiyi','youku','imgo','bilibili','migu']);
  for (const provider of ['jev', 'gemini-decision']) {
    const v = Envs.load({ AI_PROVIDER: provider, DAN_ANY_MODE: ' AUTO ', AI_BASE_URL: 'https://private.example.invalid/test' });
    assert.equal(v.aiProvider, provider);
    assert.equal(v.danAnyMode, 'auto');
    assert.equal(v.envVarConfig.AI_BASE_URL.sensitive, true);
    assert.match(Envs.accessedEnvVars.get('AI_BASE_URL'), /^\*+$/);
  }
});
