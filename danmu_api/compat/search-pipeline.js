import { globals } from '../configs/globals.js';
import { getSourceMetaByKey, getSourceLabel } from '../sources/registry.js';
import { mergeAddAnimeError } from '../utils/cache-util.js';
import { formatDubVersionTitle } from '../utils/common-util.js';
import { sourceLogContext } from '../utils/http-util.js';
import { log } from '../utils/log-util.js';
import { maskCredentialParams } from '../utils/pipeline-trace.js';
import { runWithRequestBudget, throwIfRequestCancelled } from '../utils/request-budget-util.js';

export function formatSourceKeyForLog(key) {
  return JSON.stringify(String(key ?? ''));
}

// 统计源返回的原始候选数量，兼容数组与 VOD 多服务器返回结构
function countRawCandidates(searchResult) {
  if (!Array.isArray(searchResult)) return 0;
  let total = 0;
  for (const item of searchResult) {
    total += (item && Array.isArray(item.list)) ? item.list.length : 1;
  }
  return total;
}

// 源返回的条目标题统一配音版本标识：后续匹配、合并、配置项与展示都以归一标题运作
function normalizeDubVersionOnSourceResult(searchResult) {
  for (const anime of searchResult?.animes || []) {
    if (anime.title) anime.title = formatDubVersionTitle(anime.title);
    if (anime._displayTitle) anime._displayTitle = formatDubVersionTitle(anime._displayTitle);
    if (Array.isArray(anime.aliases)) anime.aliases = anime.aliases.map(alias => formatDubVersionTitle(alias));
  }
}

/**
 * 执行配置数据源的并发请求与解析逻辑
 * 负责将获取的源站数据映射、过滤，并存入目标季度的动漫结果集合中
 * 各源并发执行 handleAnimes，完成后按 SOURCE_ORDER 顺序合并结果，确保优先级
 * @param {Object} resultData 并发请求的原始返回数据集
 * @param {string} queryTitle 搜索关键词
 * @param {Array} targetAnimesList 目标存储列表
 * @param {Map} requestAnimeDetailsMap 详情缓存字典
 * @param {number|null} targetSeason 目标季数
 * @param {string|null} preferAnimeId 优选ID
 * @param {string|null} preferSource 优选源
 */
export async function executeSourceHandlers(resultData, queryTitle, targetAnimesList, requestAnimeDetailsMap, targetSeason, preferAnimeId = null, preferSource = null, sourceOrder = globals.sourceOrderArr, errors = []) {
  // 仅处理 resultData 中存在数据且声明了转换能力的源。
  const activeSourceKeys = sourceOrder.filter(key => resultData[key] !== undefined);
  const sourceTasks = [];

  for (const key of activeSourceKeys) {
    let meta;
    try {
      meta = getSourceMetaByKey(key);
    } catch (error) {
      log("error", `[system] [executeSourceHandlers] 源 ${formatSourceKeyForLog(key)} 初始化失败: ${error?.message || error}`);
      continue;
    }
    if (!meta?.canHandle) {
      log("warn", `[system] [executeSourceHandlers] 未注册或不可转换的源键 ${formatSourceKeyForLog(key)}，已跳过`);
      continue;
    }

    const isolatedAnimes = [];
    const isolatedDetailStore = new Map();
    const searchResult = resultData[key];

    // Promise.resolve 隔离同步抛错，确保单源适配失败由 allSettled 收敛，
    // 不会中断其余来源。
    const promise = Promise.resolve().then(() =>
      sourceLogContext.run(meta.logName, () => {
        normalizeDubVersionOnSourceResult(searchResult);
        return meta.handleAdapter(
          meta.instance,
          searchResult,
          queryTitle,
          isolatedAnimes,
          isolatedDetailStore,
          targetSeason
        );
      })
    );
    sourceTasks.push({
      key,
      animes: isolatedAnimes,
      detailStore: isolatedDetailStore,
      promise,
    });
  }

  // 并发执行所有源的handleAnimes
  const results = await Promise.allSettled(sourceTasks.map(task => task.promise));
  throwIfRequestCancelled();

  // 按SOURCE_ORDER顺序合并各源的独立结果到目标容器
  // 先处理的源数据优先保留（animeId去重、detailStore键去重）
  const existingAnimeIds = new Set(targetAnimesList.map(a => a.animeId));

  for (let i = 0; i < sourceTasks.length; i++) {
    if (results[i].status === 'rejected') {
      errors.push(String(results[i].reason?.message || results[i].reason));
      log("error", `[system] [executeSourceHandlers] 源 ${formatSourceKeyForLog(sourceTasks[i].key)} 处理失败: ${results[i].reason}`);
      continue;
    }

    const { animes: isolatedAnimes, detailStore: isolatedDetailStore } = sourceTasks[i];

    // 合并动漫结果列表（使用 Set 确保 O(1) 检索，优先源先入为主）
    for (const anime of isolatedAnimes) {
      if (!existingAnimeIds.has(anime.animeId)) {
        targetAnimesList.push(anime);
        existingAnimeIds.add(anime.animeId);
      }
    }

    // 合并详情缓存（键去重，先到先得）
    for (const [key, value] of isolatedDetailStore) {
      if (!requestAnimeDetailsMap.has(key)) {
        requestAnimeDetailsMap.set(key, value);
      }
    }
    // 逐源隔离的详情存储也会暂存 addAnime 失败原因，合并后由响应统一提示。
    mergeAddAnimeError(requestAnimeDetailsMap, isolatedDetailStore);
  }
  return results.some(result => result.status === 'rejected');
}

async function searchHongguoBySeriesId(source, title, seriesId) {
  try {
    const details = await source.getEpisodes(seriesId);
    if (details?.episodes?.length) {
      return [{
        seriesId,
        name: title,
        episodeCount: details.totalCount || details.episodes.length,
        year: details.year,
        imageUrl: details.imageUrl,
      }];
    }
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    log("warn", "[Hongguo] 播放链接的剧集详情不可用，回退到标题搜索");
  }
  throwIfRequestCancelled();
  return source.search(title);
}

function createSourceSearchPromise(source, queryTitle, preferAnimeId, preferSource, hongguoSeriesId) {
  const meta = getSourceMetaByKey(source);
  if (!meta?.canSearch) {
    log("warn", `[system] [createSourceSearchPromise] 未注册或不可搜索的源键 ${formatSourceKeyForLog(source)}，已跳过`);
    return Promise.resolve([]);
  }

  if (source === 'hongguo' && hongguoSeriesId) {
    return sourceLogContext.run(meta.logName, () => searchHongguoBySeriesId(meta.instance, queryTitle, hongguoSeriesId));
  }
  const args = meta.buildSearchArgs(queryTitle, preferAnimeId, preferSource);
  return sourceLogContext.run(meta.logName, () => meta.instance.search(...args));
}

export async function executeSearchPipelines(sourceOrder, queryTitle, querySeason, preferAnimeId, preferSource, resultData, curAnimes, requestAnimeDetailsMap, deadline, perSourceRows, hongguoSeriesId) {
  let incomplete = false;
  const pipelineTasks = sourceOrder.map((source) => {
    const isolatedAnimes = [];
    const isolatedDetailStore = new Map();
    const task = { key: source, animes: isolatedAnimes, detailStore: isolatedDetailStore, startedAt: Date.now(), elapsedMs: 0, rawCount: 0, handlerFailed: false, errors: [] };
    const pipelinePromise = runWithRequestBudget(deadline - Date.now(), async () => {
      const searchResult = await createSourceSearchPromise(source, queryTitle, preferAnimeId, preferSource, hongguoSeriesId);
      throwIfRequestCancelled();
      task.rawCount = countRawCandidates(searchResult);
      resultData[source] = searchResult;
      const handlerFailed = await executeSourceHandlers(
        { [source]: searchResult },
        queryTitle,
        isolatedAnimes,
        isolatedDetailStore,
        querySeason,
        preferAnimeId,
        preferSource,
        sourceOrder,
        task.errors
      );
      throwIfRequestCancelled();
      task.handlerFailed = handlerFailed;
      incomplete ||= handlerFailed;
    }).finally(() => {
      task.elapsedMs = Math.max(0, Math.round(Date.now() - task.startedAt));
    });
    task.promise = pipelinePromise;
    return task;
  });

  const pipelineResults = await Promise.allSettled(pipelineTasks.map(task => task.promise));
  const existingAnimeIds = new Set(curAnimes.map(anime => anime.animeId));

  for (let i = 0; i < pipelineTasks.length; i++) {
    const task = pipelineTasks[i];
    const result = pipelineResults[i];
    const failed = result.status === 'rejected' || task.handlerFailed;
    const kept = failed ? 0 : task.animes.length;
    const removed = Math.max(0, task.rawCount - kept);
    let note = '候选全部保留';
    if (failed) {
      const error = result.status === 'rejected' ? result.reason?.message || result.reason : task.errors.join('\n');
      note = maskCredentialParams(error || '检索或候选转换失败');
    }
    else if (task.rawCount === 0) note = '未返回候选';
    else if (removed > 0) note = `剔除 ${removed} 条`;
    if (task.key === 'douban' && kept > task.rawCount) note += '（聚合产出）';
    perSourceRows.push({
      源: getSourceLabel(task.key),
      状态: failed ? '失败' : '成功',
      原始候选: task.rawCount,
      保留: kept,
      剔除: removed,
      '耗时(ms)': task.elapsedMs,
      说明: note,
    });
    if (pipelineResults[i].status === 'rejected') {
      incomplete = true;
      delete resultData[pipelineTasks[i].key];
      log("error", `[system] [searchAnime] 源 ${formatSourceKeyForLog(pipelineTasks[i].key)} 管道处理失败: ${pipelineResults[i].reason}`);
      continue;
    }

    const { animes: isolatedAnimes, detailStore: isolatedDetailStore } = pipelineTasks[i];
    for (const anime of isolatedAnimes) {
      if (!existingAnimeIds.has(anime.animeId)) {
        curAnimes.push(anime);
        existingAnimeIds.add(anime.animeId);
      }
    }

    for (const [key, value] of isolatedDetailStore) {
      if (!requestAnimeDetailsMap.has(key)) {
        requestAnimeDetailsMap.set(key, value);
      }
    }
    mergeAddAnimeError(requestAnimeDetailsMap, isolatedDetailStore);
  }
  return incomplete;
}
