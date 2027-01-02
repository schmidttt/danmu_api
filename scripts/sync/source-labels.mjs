import { PRIMARY_SOURCES } from '../../danmu_api/compat/source-policy.js';

const count = PRIMARY_SOURCES.split(',').length;

// Update only the two labels. A template change must not rewrite the user's arguments.
export function renderLoon(template) {
  const labels = [
    [/^#!desc=.*?留空=Docker 默认 \d+ 源 [\w,-]+/gm, '留空=Docker 默认 ' + count + ' 源 ' + PRIMARY_SOURCES],
    [/^sources = input,.*?留空=Docker默认\d+源\([\w,-]+\)/gm, '留空=Docker默认' + count + '源(' + PRIMARY_SOURCES + ')'],
  ];
  for (const [pattern, label] of labels) {
    if (template.match(pattern)?.length !== 1) throw Error('Unrecognized Loon source template');
    template = template.replace(pattern, prefix => prefix.slice(0, prefix.lastIndexOf('留空=')) + label);
  }
  return template;
}

// Accept edits around the source label only if that label was the entire local change.
export function mergeLoonNote(base, local, remote) {
  if (![base, local, remote].every(lines => lines.length === 1 && lines[0].startsWith('插件参数：'))) return null;
  const pattern = /留空与 Docker 一致、默认 `[\w,-]+` \d+ 源/g;
  const [original] = base[0].match(pattern) || [];
  if (!original || base[0].match(pattern).length !== 1 ||
      remote[0].match(pattern)?.length !== 1 || !remote[0].includes(original)) return null;
  const render = line => line.replace(original, '留空与 Docker 一致、默认 `' + PRIMARY_SOURCES + '` ' + count + ' 源');
  return local[0] === render(base[0]) ? [render(remote[0])] : null;
}
