import { mergeLoonNote } from './source-labels.mjs';

// Only single-line records from known tables and independent imports qualify.
// Any edit of the same record on both sides, deletion, reordering or unknown
// syntax leaves the entire file for review. Never evaluate repository code.
function keyFor(file, line) {
  if (file === 'README.md') return /^\| ([A-Z][A-Z0-9_]+)\s*\|.*\|\s*$/.exec(line)?.[1];
  if (file === 'package.json') return /^    "([\w:-]+)": "(?:[^"\\]|\\.)*",?$/.exec(line)?.[1];
  if (file === 'danmu_api/configs/envs.js') {
    const name = /^      '([A-Z][A-Z0-9_]+)': \{ .* \},$/.exec(line)?.[1];
    if (name) return 'config:' + name;
    const field = /^      (\w+): this\.\w+\(.*\),\s*(?:\/\/.*)?$/.exec(line)?.[1];
    if (field) return 'field:' + field;
  }
  if (file === 'danmu_api/sources/registry.js') {
    const name = /^  \{ key: '([\w-]+)', .* \},$/.exec(line)?.[1];
    if (name) return 'source:' + name;
  }
  if (/^danmu_api\/(?:apis|configs|sources|utils)\/[\w-]+\.js$/.test(file)) {
    const name = /^import (?:\w+|\{[\w ,]+\}) from ['"]([.\w/-]+)['"];$/.exec(line)?.[1];
    if (name) return 'import:' + name;
  }
}

export function mergeRecords(file, base, local, remote) {
  if (file === 'README.md') {
    const note = mergeLoonNote(base, local, remote);
    if (note) return note;
  }
  const parse = lines => {
    const records = new Map();
    for (const line of lines) {
      const key = keyFor(file, line);
      if (!key || records.has(key)) return null;
      records.set(key, line);
    }
    return records;
  };
  const ancestor = parse(base), left = parse(local), right = parse(remote);
  if (!ancestor || !left || !right || !left.size || !right.size) return null;
  // Keep the base order. Insertions on opposite sides must have different keys.
  const keys = [...ancestor.keys()];
  const additions = new Map();
  for (const side of [left, right]) {
    let index = 0;
    for (const [key, line] of side) {
      if (ancestor.has(key)) {
        if (key !== keys[index++]) return null;
      } else {
        if (left.has(key) && right.has(key)) return null;
        if (!additions.has(index)) additions.set(index, []);
        additions.get(index).push(line);
      }
    }
    if (index !== keys.length) return null;
  }
  const merged = [];
  for (const [index, key] of keys.entries()) {
    merged.push(...(additions.get(index) || []));
    const a = ancestor.get(key), l = left.get(key), r = right.get(key);
    if (l !== r && l !== a && r !== a) return null;
    merged.push(l === a ? r : l);
  }
  merged.push(...(additions.get(keys.length) || []));
  return merged;
}

export function resolveFile(file, diff3) {
  if (!diff3.endsWith('\n') || diff3.includes('\r') || diff3.includes('\0')) return null;
  const lines = diff3.slice(0, -1).split('\n');
  const output = [];
  let count = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] !== '<<<<<<< fork') {
      output.push(lines[i]);
      continue;
    }
    const b = lines.indexOf('||||||| base', i + 1);
    const s = lines.indexOf('=======', b + 1);
    const e = lines.indexOf('>>>>>>> upstream', s + 1);
    if (!(i < b && b < s && s < e)) return null;
    const merged = mergeRecords(file, lines.slice(b + 1, s), lines.slice(i + 1, b), lines.slice(s + 1, e));
    if (!merged) return null;
    output.push(...merged);
    i = e;
    count++;
  }
  if (!count || output.some(line => /^(?:<{7}|>{7}|={7}|\|{7})/.test(line))) return null;
  const result = output.join('\n') + '\n';
  if (file === 'package.json') {
    try { JSON.parse(result); } catch { return null; }
  }
  return result;
}
