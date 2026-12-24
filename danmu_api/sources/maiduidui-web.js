// Keep the existing app transport and apply the upstream web search policy independently.
import MaiduiduiSource from './maiduidui.js';
import { httpPost } from '../utils/http-util.js';
import { log } from '../utils/log-util.js';
import { waitForRequestDelay, throwIfRequestCancelled } from '../utils/request-budget-util.js';

// 上游会按 User-Agent 过滤网页搜索：不带浏览器 UA 时仍返回 msgType=0，但 searchResultList 恒为空。
const WEB_SEARCH_USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const WEB_SEARCH_ORIGIN = "https://www.mddcloud.com.cn";

const SEARCH_RETRY_STATUS_CODES = [500, 502, 503, 504];
// 上游会在出口/时间窗内间歇性降级为 HTTP 200 + msgType=0 + 空 searchResultList，
// 持续约数秒到十余秒后自行恢复。退避序列覆盖约 16s，兼顾首次响应速度与恢复概率。
const SEARCH_EMPTY_RETRY_DELAYS_MS = [1000, 2500, 5000, 8000];
// 单次搜索请求超时，避免退避重试期间被某个挂起连接拖住整个链路
const SEARCH_REQUEST_TIMEOUT_MS = 8000;

// Share the web rate limit across instances. Queued calls still observe the request budget.
const MIN_INTERVAL_MS = 1500;
const COOLDOWN_MS = 90000;
let cooldownUntil = 0;
let lastFinished = 0;
let queue = Promise.resolve();

function requestSearch(send) {
  const request = queue.then(async () => {
    throwIfRequestCancelled();
    const now = Date.now();
    if (now < cooldownUntil) return null;
    const elapsed = now - lastFinished;
    if (elapsed >= 0 && elapsed < MIN_INTERVAL_MS) await waitForRequestDelay(MIN_INTERVAL_MS - elapsed);
    try {
      const response = await send();
      if ([403, 429].includes(Number(response?.statusCode ?? response?.status))) {
        cooldownUntil = Date.now() + COOLDOWN_MS;
        return null;
      }
      return response;
    } catch (error) {
      if (!/status: (403|429)\b/.test(error?.message)) throw error;
      cooldownUntil = Date.now() + COOLDOWN_MS;
      return null;
    } finally {
      lastFinished = Date.now();
    }
  });
  queue = request.catch(() => {});
  return request;
}

export default class MaiduiduiWebSource extends MaiduiduiSource {
  getWebSearchHeaders(keyword) {
    return {
      "Accept": "application/json, text/plain, */*",
      "Accept-Language": "zh-CN,zh;q=0.9",
      "Cache-Control": "no-cache",
      "Content-Type": "application/json",
      "Origin": WEB_SEARCH_ORIGIN,
      "Pragma": "no-cache",
      "Referer": `${WEB_SEARCH_ORIGIN}/search?q=${encodeURIComponent(keyword)}`,
      "User-Agent": WEB_SEARCH_USER_AGENT
    };
  }

  async search(keyword) {
    try {
      const searchUrl = "https://www.mddcloud.com.cn/oweApi/search/searchAllResultNew";

      let data;
      let requestCount = 0;
      const maxAttempts = SEARCH_EMPTY_RETRY_DELAYS_MS.length + 1;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        if (attempt > 0) await waitForRequestDelay(SEARCH_EMPTY_RETRY_DELAYS_MS[attempt - 1]);

        requestCount = attempt + 1;
        const response = await requestSearch(() => httpPost(searchUrl, JSON.stringify(this.getWebSearchPayload(keyword)), {
          headers: this.getWebSearchHeaders(keyword),
          validStatusCodes: [403, 429, ...SEARCH_RETRY_STATUS_CODES],
          timeout: SEARCH_REQUEST_TIMEOUT_MS
        }));
        if (response === null) {
          log("info", "[maiduidui] 网页搜索限流，暂停请求");
          return [];
        }

        const status = Number(response?.statusCode ?? response?.status ?? 200);
        if (attempt === 0 && SEARCH_RETRY_STATUS_CODES.includes(status)) {
          log("warn", `[maiduidui] 搜索 HTTP ${status}，重试一次`);
          continue;
        }
        if (status >= 400) throw new Error(`搜索 HTTP ${status}`);

        if (!response || !response.data) {
          log("info", "[maiduidui] 搜索响应为空");
          return [];
        }

        data = typeof response.data === "string" ? JSON.parse(response.data) : response.data;
        if (data?.msgType !== 0) {
          throw new Error(`搜索失败 (msgType=${data?.msgType}): ${data?.msg || "未知错误"}`);
        }
        if (!Array.isArray(data?.data?.searchResultList)) {
          throw new Error("搜索响应缺少有效的 searchResultList 数组");
        }
        const hasSearchItems = data.data.searchResultList.some(typeItem =>
          Array.isArray(typeItem?.resultData) && typeItem.resultData.length > 0
        );
        if (hasSearchItems) break;

        if (attempt === maxAttempts - 1) {
          log("info", `[maiduidui] 上游搜索连续 ${maxAttempts} 次返回空 searchResultList (HTTP ${status}, msgType=0)`);
          return [];
        }
        log("info", `[maiduidui] 上游搜索返回空 searchResultList（第 ${attempt + 1}/${maxAttempts} 次），${SEARCH_EMPTY_RETRY_DELAYS_MS[attempt]}ms 后重试`);
      }

      const animes = [];
      const typeList = data.data.searchResultList;
      for (const typeItem of typeList) {
        const vodList = Array.isArray(typeItem?.resultData) ? typeItem.resultData : [];
        for (const vodItem of vodList) {
          if (!vodItem?.name || !vodItem?.uuid) continue;

          if (typeof vodItem.vodType !== "number"
            && (typeof vodItem.vodType !== "string" || !vodItem.vodType.trim())) continue;
          const vodType = Number(vodItem.vodType);
          // 仅保留映射表中的正剧、电影和综艺；未收录的类型（如短视频/花絮 3）直接过滤。
          if (!Number.isInteger(vodType) || !Object.prototype.hasOwnProperty.call(MaiduiduiSource.VOD_TYPE_MAP, vodType)) continue;

          // materialName 是题材标签（如“警匪”“奇幻”），资源类型统一由 vodType 映射。
          const typeName = MaiduiduiSource.VOD_TYPE_MAP[vodType];

          animes.push({
            name: vodItem.name,
            type: typeName,
            year: vodItem.yearName || null,
            img: vodItem.downImage,
            url: vodItem.uuid
          });
        }
      }

      const retryNote = requestCount > 1 ? `（空结果重试 ${requestCount - 1} 次后恢复）` : "";
      log("info", `[maiduidui] 搜索找到 ${animes.length} 个有效结果${retryNote}`);
      return animes;
    } catch (error) {
      // 捕获请求中的错误
      log("error", "[maiduidui] getMaiduiduiAnimes error:", {
        message: error.message,
        name: error.name,
        stack: error.stack,
      });
      return [];
    }
  }

  buildDanAnyPayload(comments) {
    const barrageList = comments.map(item => (
      item && !Array.isArray(item.colorList)
        ? { ...item, colorList: [item.color || '#FFFFFF'] }
        : item
    ));
    return {
      adapterId: 'dan_any.adapter.maiduidui-json',
      payload: { msgType: 0, msg: '', data: [{ times: 0, barrageList }] },
      options: { platformTag: 'maiduidui', extractLikes: true, preserveGradient: true },
    };
  }
}

export { SEARCH_EMPTY_RETRY_DELAYS_MS, SEARCH_REQUEST_TIMEOUT_MS };
