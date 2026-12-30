export async function mapWithConcurrency(items, concurrency, mapper) {
  const values = Array.isArray(items) ? items : [];
  if (values.length === 0) return [];

  const limit = Math.min(Math.max(Number(concurrency) || 1, 1), values.length);
  const results = new Array(values.length);
  let nextIndex = 0;

  const worker = async () => {
    while (true) {
      const currentIndex = nextIndex++;
      if (currentIndex >= values.length) return;

      try {
        results[currentIndex] = {
          status: 'fulfilled',
          value: await mapper(values[currentIndex], currentIndex)
        };
      } catch (reason) {
        results[currentIndex] = { status: 'rejected', reason };
      }
    }
  };

  await Promise.all(Array.from({ length: limit }, () => worker()));
  return results;
}

// Tencent uses batches. Do not start a queued batch after the deadline,
// even when a transport ignores cancellation. Only return a snapshot.
export async function settleSegmentBatches(segmentList, concurrency, effectiveDeadlineMs, fetchSegment) {
  const controller = new AbortController();
  const settledResults = new Array(segmentList.length);
  let timedOut = false;
  let timeoutId;

  const limit = Math.max(1, Math.min(Math.floor(Number(concurrency)) || 100, 200));
  const allSettled = (async () => {
    for (let batchStart = 0; batchStart < segmentList.length && !controller.signal.aborted; batchStart += limit) {
      const batch = segmentList.slice(batchStart, batchStart + limit);
      await Promise.all(batch.map(async (segment, batchIndex) => {
        const index = batchStart + batchIndex;
        if (controller.signal.aborted) return;
        let result;
        try {
          const value = await fetchSegment(segment, controller.signal);
          result = { status: "fulfilled", value, index };
        } catch (reason) {
          result = { status: "rejected", reason, index };
        }
        settledResults[index] = result;
      }));
    }
  })();
  const deadlineReached = new Promise(resolve => {
    timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
      resolve();
    }, effectiveDeadlineMs);
  });

  try {
    await Promise.race([allSettled, deadlineReached]);
  } finally {
    clearTimeout(timeoutId);
  }

  return {
    results: settledResults.filter(Boolean),
    timedOut,
    total: segmentList.length,
  };
}
