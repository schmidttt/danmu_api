import { requestBudgetContext, throwIfRequestCancelled } from '../utils/request-budget-util.js';

// Keep the timeout active through body consumption. One cleanup for every exit path.
export function createRequestScope(options, fallbackTimeout) {
  throwIfRequestCancelled(options.signal);
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timeout = parseInt(options.timeout || fallbackTimeout || '5000', 10) || 5000;
  const signals = new Set([options.signal, requestBudgetContext.getStore()?.signal].filter(Boolean));
  for (const signal of signals) signal.addEventListener('abort', abort, { once: true });
  const timeoutId = setTimeout(abort, timeout);
  return {
    controller, timeout,
    dispose() {
      clearTimeout(timeoutId);
      for (const signal of signals) signal.removeEventListener('abort', abort);
    },
  };
}

// Full credential redaction takes precedence over query-only redaction for signed URLs.
export function requestLogUrl(url, options) {
  if (options.sensitive) return '[redacted]';
  return options.redactUrl === true ? String(url).split(/[?#]/)[0] + '?[redacted]' : url;
}

export function privateRequestError(options, error, status) {
  if (!options.sensitive && options.redactUrl !== true) return null;
  const timeout = error?.name === 'AbortError';
  const safe = new Error(status >= 300 ? 'HTTP ' + status :
    timeout ? '请求超时或已取消' : '请求失败，请检查服务地址和网络');
  if (timeout) safe.name = 'AbortError';
  return safe;
}
