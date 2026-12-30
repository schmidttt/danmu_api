// Keep the legacy wire keys and restore order. Callers select the smallest write set.
const indexKeys = ['animes', 'episodeIds', 'episodeNum'];
const preference = ['lastSelectMap'];
const counters = ['todayReqNum', 'pipelineTraces'];
export const queryCacheKeys = Object.freeze([...indexKeys, 'reqRecords', ...preference, ...counters]);
const groups = { search: [...indexKeys, ...preference], trace: ['reqRecords', ...counters], preference };

// Recompute at the operation boundary. Redis health and credentials can change at runtime.
// Loon binds the redis-util interface to its own persistent store, without a network URL.
export function storageCapabilities(state) {
  const node = state.deployPlatform === 'node';
  const loon = state.deployPlatform === 'loon';
  const forward = state.deployPlatform === 'forward';
  const diskReady = state.localCacheEnabled !== false && state.localCacheValid === true;
  const file = node && diskReady;
  // A Node host may run a request with a serverless lifecycle. Keep its previously
  // restored snapshot writer, but never enable a new filesystem or comment backend.
  const restoredFile = !forward && !loon && diskReady && state.queryCacheInitialized === true
    && state.queryCacheWritable?.file === true;
  const localRedis = node && state.localRedisValid === true && Boolean(state.localRedisUrl);
  const upstash = !forward && !loon && state.redisValid === true && Boolean(state.redisUrl && state.redisToken);
  const remote = upstash || (loon && state.redisValid === true);
  return {
    snapshots: { file: file || restoredFile, upstash: remote, localRedis },
    favorites: node || remote,
    comments: { file, localRedis, upstash },
  };
}

export function snapshotTargets(state, group) {
  const { snapshots } = storageCapabilities(state);
  const favorites = group === 'favorites';
  if (!favorites && !Array.isArray(groups[group])) throw new Error('Unknown snapshot group');
  const targets = [];
  for (const backend of Object.keys(snapshots)) {
    if (!snapshots[backend] || (favorites && backend === 'localRedis')) continue;
    // A favorite can introduce new playable IDs, even when an existing favorite
    // file is read-only. Adapters independently check each group's write guard.
    const keys = favorites
      ? [...indexKeys, backend === 'file' ? 'favoritesCache' : 'favoriteCache']
      : [...groups[group]];
    targets.push({ backend, keys });
  }
  return targets;
}

export async function dispatchSnapshot(targets, writers, onError) {
  await Promise.all(targets.map(async ({ backend, keys }) => {
    try {
      await writers[backend]({ keys });
    } catch (error) {
      onError(backend, error);
    }
  }));
}

// If the runtime refuses to extend the request, await the very same operation.
export async function retainUntilSettled(context, pending) {
  try {
    if (typeof context?.waitUntil === 'function') {
      context.waitUntil(pending);
      return;
    }
  } catch {}
  await pending;
}
