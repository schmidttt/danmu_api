import { normalizeTitleForMatch } from '../utils/common-util.js';
import { isHongguoSeriesId } from '../sources/hongguo.js';

// 计算对外上报的集数：过滤只会减少可用集数，平台声明值更小时以声明值为准
export function resolveEpisodeCount(declaredCount, availableCount, links = []) {
  const declared = Number(declaredCount) || 0;
  const available = Number(availableCount) || 0;
  if (available <= 0) return declared;
  // 红果全集用一条可播放链接代表多集，保留已知的实际集数。
  if (available === 1 && links.length === 1 && isHongguoSeriesId(links[0].url)) {
    return declared || available;
  }
  return declared > 0 ? Math.min(declared, available) : available;
}

export function hasSeasonValue(season) {
  return season !== null && season !== undefined;
}

export function parseOptionalNumber(value) {
  return value ? Number(value) : null;
}

export function hasSeasonEpisode(season, episode) {
  return hasSeasonValue(season) && Number.isFinite(Number(episode)) && Number(episode) > 0;
}

export function usesSeriesPreference(season, episode) {
  return hasSeasonEpisode(season, episode) && Number(season) !== 0;
}

export function usesSeasonCacheChain(season) {
  return !hasSeasonValue(season) || Number(season) !== 0;
}

export function matchesRequestedSeriesCandidate(anime, title, season, year, matchYear, matchSeason) {
  const normalizedTitle = normalizeTitleForMatch(title);
  const candidateTitles = [anime?.animeTitle, ...(Array.isArray(anime?.aliases) ? anime.aliases : [])];
  return candidateTitles.some(candidateTitle => {
    if (!candidateTitle || !normalizeTitleForMatch(candidateTitle).includes(normalizedTitle)) return false;
    if (!matchYear(anime, year)) return false;
    return matchSeason({ ...anime, animeTitle: candidateTitle }, title, season);
  });
}
