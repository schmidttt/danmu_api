import { throwIfRequestCancelled, waitForRequestDelay } from '../../utils/request-budget-util.js';

// One queue per provider + channel, shared by its instances. A null response
// signals cooldown to the caller. Other errors must reach the channel policy.
export function createSearchGate({ intervalMs, cooldownMs, isLimited }) {
  let queue = Promise.resolve();
  let cooldownUntil = 0;
  let lastFinished = null;
  return function request(send) {
    const pending = queue.then(async () => {
      throwIfRequestCancelled();
      const now = Date.now();
      if (now < cooldownUntil) return null;
      const elapsed = now - lastFinished;
      if (lastFinished !== null && elapsed >= 0 && elapsed < intervalMs) {
        await waitForRequestDelay(intervalMs - elapsed);
        throwIfRequestCancelled();
      }
      try {
        const response = await send();
        if (!isLimited(response, null)) {
          throwIfRequestCancelled();
          return response;
        }
      } catch (error) {
        if (!isLimited(null, error)) throw error;
      } finally {
        lastFinished = Date.now();
      }
      cooldownUntil = lastFinished + cooldownMs;
      return null;
    });
    // Don't retain the last response body in a long-lived queue.
    queue = pending.then(() => {}, () => {});
    return pending;
  };
}
