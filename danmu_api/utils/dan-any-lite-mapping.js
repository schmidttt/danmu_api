const LOW_THRESHOLD_TAGS = ['hanjutv', 'sohu', 'bilibili1', 'migu'];

function readPosition(comment) {
  if (Number.isFinite(Number(comment?.t))) return Number(comment.t);
  const parsed = parseFloat(String(comment?.p ?? '').split(',')[0]);
  if (Number.isFinite(parsed)) return parsed;
  if (Number.isFinite(Number(comment?.progress))) return Number(comment.progress) / 1000;
  if (Number.isFinite(Number(comment?.timepoint))) return Number(comment.timepoint);
  return 0;
}

function readMode(comment) {
  const mode = Number(String(comment?.p ?? '').split(',')[1]);
  if (Number.isFinite(mode)) return mode;
  const fallback = Number(comment?.mode);
  return Number.isFinite(fallback) ? fallback : 1;
}

function readColor(comment) {
  const parts = String(comment?.p ?? '').split(',');
  const color = Number(parts[2]);
  if (Number.isInteger(color) && color >= 0 && color <= 0xFFFFFF) return color;
  const fallback = Number(comment?.color);
  return Number.isInteger(fallback) && fallback >= 0 && fallback <= 0xFFFFFF ? fallback : 0xFFFFFF;
}

export function readSourceTag(comment) {
  return String(comment?.p ?? '').split(',')[3]?.replace(/^\[|\]$/g, '') ?? '';
}

function readGradientStops(comment) {
  const raw = String(comment?.color_v2 ?? '');
  if (raw.trimStart().startsWith('{')) {
    try {
      const { colors } = JSON.parse(raw);
      if (Array.isArray(colors) && colors.every(value => /^#[a-f0-9]{6}$/i.test(value))) {
        return colors.map(value => parseInt(value.slice(1), 16));
      }
    } catch { /* malformed native metadata */ }
    return [];
  }
  if (!raw.includes(',')) return [];
  return raw.split(',')
    .map(value => Number(value.trim()))
    .filter(value => Number.isInteger(value) && value >= 0 && value <= 0xFFFFFF);
}

function readText(comment) {
  if (typeof comment?.m === 'string') return comment.m;
  if (typeof comment?.content === 'string') return comment.content;
  return String(comment?.m ?? comment?.content ?? '');
}

export function toLiteRecords(comments) {
  return comments.map((comment, index) => {
    const gradientStops = readGradientStops(comment);
    const sourceTag = readSourceTag(comment);
    return {
      id: String(comment?.cid ?? index + 1),
      positionMs: Math.max(0, Math.round(readPosition(comment) * 1000)),
      placement: readMode(comment) === 4 ? 4 : readMode(comment) === 5 ? 3 : readMode(comment) === 6 ? 2 : 1,
      colorRgb: gradientStops.length >= 2 ? gradientStops[0] : readColor(comment),
      gradEndRgb: gradientStops.length >= 2 ? gradientStops.at(-1) : -1,
      likeCount: Number.isFinite(comment?.like) && comment.like >= 0 ? Math.trunc(comment.like) : -1,
      fontSize: 25,
      opacity: -1,
      sendTime: 0,
      author: '',
      text: readText(comment),
      ...(sourceTag ? { sourceTag } : {}),
    };
  });
}

export function fromLiteRecords(records, originals, options = {}) {
  const byId = new Map(originals.map((comment, index) => [String(comment?.cid ?? index + 1), comment]));
  // Preserve Bilibili's original JSON even when Lite keeps another member of the group.
  const native = new Map();
  const nativeKey = (comment, end) => JSON.stringify([
    options.groupBucketMs ? Math.floor(readPosition(comment) * 1000 / options.groupBucketMs) : readPosition(comment),
    readText(comment), end,
  ]);
  for (const comment of originals) {
    if (!String(comment?.color_v2 ?? '').trimStart().startsWith('{')) continue;
    const stops = readGradientStops(comment);
    if (stops.length >= 2) native.set(nativeKey(comment, stops.at(-1)), comment);
  }
  return records.map(record => {
    const original = byId.get(record.id) ?? {};
    const originalStops = readGradientStops(original);
    const originalColor = readColor(original);
    const mode = record.placement === 4 ? 4 : record.placement === 3 ? 5 : record.placement === 2 ? 6 : 1;
    const tag = record.sourceTag ? `,[${record.sourceTag}]` : '';
    const result = {
      ...original,
      p: `${(record.positionMs / 1000).toFixed(2)},${mode},${record.colorRgb}${tag}`,
      m: record.text,
      t: record.positionMs / 1000,
      ...(Object.hasOwn(original, 'progress') ? { progress: Math.round(record.positionMs) } : {}),
    };
    delete result.like;

    let colorV2;
    const source = native.size && options.colorMode !== 'reset'
      ? (String(original.color_v2 ?? '').trimStart().startsWith('{') && originalStops.length >= 2
        ? original : native.get(nativeKey(original, record.gradEndRgb)))
      : null;
    if (source) {
      colorV2 = source.color_v2;
      result.p = `${(record.positionMs / 1000).toFixed(2)},${mode},${readColor(source)}${tag}`;
    } else if (originalStops.length >= 2) {
      if (options.colorMode === 'reset') {
        colorV2 = originalStops.map(() => record.colorRgb).join(',');
      } else {
        const stops = originalStops.slice();
        if (record.colorRgb !== originalColor) stops[0] = record.colorRgb;
        if (record.gradEndRgb >= 0) stops[stops.length - 1] = record.gradEndRgb;
        colorV2 = stops.join(',');
      }
    } else if (record.gradEndRgb >= 0) {
      colorV2 = `${record.colorRgb},${record.gradEndRgb}`;
    }
    if (colorV2 !== undefined) result.color_v2 = colorV2;
    else delete result.color_v2;
    return result;
  });
}

function parseColorPool(raw) {
  const text = typeof raw === 'string' ? raw : '';
  const colors = text.split(',').map(value => parseInt(value.trim(), 10))
    .filter(value => Number.isFinite(value) && value >= 0 && value <= 0xFFFFFF);
  return colors.length > 0 ? colors : [0xFFFFFF];
}

const GRADIENT_SKINS = {
  'bilibili': '16478873,3389695',   // 粉→蓝（B站标准 #FB7299→#33B8FF）
  'sweet': '16739211,10639871',     // 粉紫·甜美（#FF6B8B→#A259FF）
  'cyber': '65415,6352895',         // 荧光绿→天青·电竞（#00FF87→#60EFFF）
  'sunset': '16754470,16732754',    // 金橙→珊瑚·日落（#FFA726→#FF5252）
  'ocean': '3027346,1835007',       // 深海蓝→浅蓝·海洋（#2E3192→#1BFFFF）
  'mint': '4450683,3733975',        // 薄荷绿·清新（#43E97B→#38F9D7）
  'rainbow': '16711680,16753920,16776960,65280,65535,255,8388863', // 彩虹七色
};

// Anchor each text to the first timestamp of its group. Lite otherwise chains
// consecutive near matches and can merge unrelated bursts across the whole window.
export function prepareLiteBatch(comments, envs, context) {
  const records = toLiteRecords(comments);
  const options = buildLiteProcessOptions(envs, context);
  if (options.timePointToleranceMs && !options.groupBucketMs) {
    const first = new Map();
    records.sort((a, b) => a.positionMs - b.positionMs);
    for (const record of records) {
      const text = record.text.replace(/\s*×\d+$/, '');
      const start = first.get(text);
      if (start !== undefined && record.positionMs - start <= options.timePointToleranceMs) {
        record.positionMs = start;
      } else first.set(text, record.positionMs);
    }
    // Input is quantized to 10 ms. Only identical anchored points can merge now.
    options.timePointToleranceMs = 1;
  }
  if (options.gradientSkin || options.gradientColors) {
    const stops = options.gradientColors ?? GRADIENT_SKINS[options.gradientSkin].split(',').map(Number);
    // Lite loops linearly. Mirror the stops so the last frame joins the first.
    options.gradientColors = stops.concat(stops.slice(0, -1).reverse());
    delete options.gradientSkin;
  } else if (options.colorMode === 'palette') {
    options.gradientChance = 0;
  }
  return { records, options };
}

export function buildLiteProcessOptions(envs, { isMultiSource = false } = {}) {
  const groupMinute = Number(envs.groupMinute ?? 0);
  const gradientRaw = String(envs.gradientColors ?? '');
  const gradientKey = gradientRaw.trim().toLowerCase();
  const namedSkins = Object.keys(GRADIENT_SKINS);
  const gradientColors = gradientRaw.split(',').map(value => parseInt(value.trim(), 10))
    .filter(value => Number.isFinite(value) && value >= 0 && value <= 0xFFFFFF);

  const platformHotThresholds = {};
  for (const tag of LOW_THRESHOLD_TAGS) platformHotThresholds[tag] = 100;

  const options = {
    blockedWords: String(envs.blockedWords ?? ''),
    blacklistSampleLimit: 3,
    dedupe: groupMinute > 0 || isMultiSource,
    sortByPosition: true,
    groupBucketMs: groupMinute > 0 ? groupMinute * 60000 : 0,
    timePointToleranceMs: isMultiSource ? 10 : 0,
    crossMode: true,
    stripCountSuffix: true,
    appendCountSuffix: true,
    normalizeByDistinctSources: true,
    aggregateLikes: true,
    inheritGradient: true,
    likeBadgeEnabled: envs.likeSwitch !== false,
    likeMinDisplay: 5,
    likeHotThreshold: 1000,
    likePlatformHotThresholds: platformHotThresholds,
    likeNormalIcon: '️♡',
    likeHotIcon: '🔥',
    likeSeparator: '\u200A',
    likeCompact: true,
    maxRecords: Number(envs.danmuLimit ?? 0) > 0 ? Number(envs.danmuLimit) * 1000 : 0,
  };

  if (envs.convertTopBottomToScroll) options.foldTopBottom = true;
  if (envs.convertColor === 'white') {
    options.colorMode = 'reset';
    options.resetColorRgb = 0xFFFFFF;
  } else if (envs.convertColor === 'color') {
    options.colorMode = 'palette';
    options.colorPool = parseColorPool(envs.colorPool);
    options.gradientChance = Math.min(Math.max(Number(envs.gradientChance ?? 0), 0), 100) / 100;
    options.gradientCycleMs = 60000;
    if (namedSkins.includes(gradientKey)) options.gradientSkin = gradientKey;
    else if (gradientColors.length >= 2) options.gradientColors = gradientColors;
  }

  return options;
}
