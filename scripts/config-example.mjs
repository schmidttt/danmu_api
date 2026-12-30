// Standalone process only. Do not import user configuration or inherit runtime values.
import { readFileSync, writeFileSync } from 'node:fs';
process.env = {};
const { Envs } = await import('../danmu_api/configs/envs.js');
const { envVarConfig } = Envs.load({});
const output = new URL('../docs/defaults.env.example', import.meta.url);
const lines = [
  '# 弹幕 API 配置速查',
  '# 在仓库根目录运行 node scripts/config-example.mjs 更新。请勿手工修改此文件。',
  '# 逐项取消注释后再使用。敏感项不输出默认值。内置规则请保持注释，显式空值可能禁用规则。',
  '# 范围是设置界面允许的输入范围。环境变量仍沿用各自的解析、截断与回退行为。',
  '# 本地端口、协议和更多配置实例见 config/.env.example。',
];
let group;
for (const [key, meta] of Object.entries(envVarConfig)) {
  if (!Envs.accessedEnvVars.has(key) || Envs.sensitiveKeys.has(key) !== Boolean(meta.sensitive)) {
    throw new Error('Configuration registration mismatch for ' + key);
  }
  if (meta.category !== group) {
    group = meta.category;
    lines.push('', '# -- ' + group + ' --');
  }
  const info = [meta.type];
  if (meta.min != null || meta.max != null) info.push((meta.min ?? '不限') + ' 至 ' + (meta.max ?? '不限'));
  if (meta.sensitive) info.push('敏感');
  let value = meta.sensitive ? '' : Envs.accessedEnvVars.get(key);
  if (Array.isArray(value)) value = value.join(',');
  if (typeof value === 'object' || String(value).length > 120 || /[\r\n#]/.test(value)) {
    info.push('内置值，保持注释');
    value = '';
  }
  lines.push('# [' + info.join(' / ') + '] ' + meta.description.trim().replace(/\s+/g, ' '), '# ' + key + '=' + value);
}
const rendered = lines.join('\n') + '\n';
if (process.argv.includes('--check')) {
  if (readFileSync(output, 'utf8') !== rendered) throw new Error('Run node scripts/config-example.mjs and commit docs/defaults.env.example');
} else {
  writeFileSync(output, rendered);
}
console.log(Object.keys(envVarConfig).length + ' configuration entries verified');
