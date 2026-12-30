// Work on an already platform-filtered list. The caller owns title parsing,
// platform aliases and logging. Never change a link or reorder the source list.
const supplemental = /(?:出场)?人物表|人物关系(?:图|表|介绍)|角色(?:介绍|档案|小传)|(?:先导|终极|正式|官方)?预告(?:片)?|(?:幕后|制作|拍摄)花絮|未播片段|剧情速看|(?:演员|导演|主创)特辑/i;

function splitByContent(episodes) {
  const regular = [], extras = [];
  for (const episode of episodes) {
    (supplemental.test(String(episode.episodeTitle || '')) ? extras : regular).push(episode);
  }
  return [regular, extras];
}

export function preferRegularVariants(episodes) {
  const [regular] = splitByContent(episodes);
  return regular.length ? regular : episodes;
}

// The original number and a remapped number have different semantics:
// gaps are authoritative for exact requests, offsets refer to relative positions.
export function selectEpisode(episodes, { requested, target, restricted, numberOf }) {
  for (const [tier, candidates] of splitByContent(episodes).entries()) {
    if (!candidates.length) continue;
    const extra = tier === 1;
    if (requested === target) {
      let numbered = false;
      for (const item of candidates) {
        const number = numberOf(item);
        if (number === target) return { item, extra, via: 'title' };
        if (number !== null) numbered = true;
      }
      if (numbered) continue;
    }
    // An aggregate sequence may include other platforms. A platform subset
    // uses its own order unless the target lies beyond the subset.
    if (!restricted || target > candidates.length) {
      const item = candidates.find(ep => parseInt(ep.episodeNumber, 10) === target);
      if (item) return { item, extra, via: 'sequence' };
    }
    const item = target > 0 ? candidates[target - 1] : null;
    if (item && !(item.url?.startsWith('local:') && numberOf(item) !== null)) {
      return { item, extra, via: 'index' };
    }
  }
  return null;
}
