const WINDOW_MS = 60_000;
const KV_TTL_SECONDS = 120; // Exceeds Cloudflare KV's 60s minimum expirationTtl.
const MAX_MEMORY_ENTRIES = 2000;

export interface KvNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetUnixSeconds: number;
  retryAfterSeconds: number;
  store: 'kv' | 'memory';
}

const memoryBuckets = new Map<string, number>();

export function resetInMemoryRateLimits(): void {
  memoryBuckets.clear();
}

function pruneMemoryBuckets(minBucket: number): void {
  if (memoryBuckets.size <= MAX_MEMORY_ENTRIES) return;
  for (const key of memoryBuckets.keys()) {
    const bucketPart = Number(key.slice(key.lastIndexOf(':') + 1));
    if (Number.isFinite(bucketPart) && bucketPart < minBucket) {
      memoryBuckets.delete(key);
    }
  }
}

function evaluateSlidingWindow(
  prevCount: number,
  currCount: number,
  elapsedMs: number,
  limit: number,
  resetUnixSeconds: number,
  store: 'kv' | 'memory',
): { result: RateLimitResult; nextCurrCount: number } {
  const safePrev = Number.isFinite(prevCount) && prevCount > 0 ? prevCount : 0;
  const safeCurr = Number.isFinite(currCount) && currCount > 0 ? currCount : 0;
  const prevWeight = (WINDOW_MS - elapsedMs) / WINDOW_MS;
  const effective = safePrev * prevWeight + safeCurr;

  if (effective + 1 > limit) {
    const secondsToBucketEnd = Math.max(1, Math.ceil((WINDOW_MS - elapsedMs) / 1000));
    let retryAfterSeconds: number;
    if (safeCurr >= limit) {
      const nextBucketWait = Math.max(1, Math.ceil(((safeCurr + 1 - limit) / safeCurr) * 60));
      retryAfterSeconds = secondsToBucketEnd + nextBucketWait;
    } else {
      retryAfterSeconds =
        safePrev > 0
          ? Math.min(secondsToBucketEnd, Math.max(1, Math.ceil(((effective + 1 - limit) / safePrev) * 60)))
          : secondsToBucketEnd;
    }

    return {
      result: {
        allowed: false,
        limit,
        remaining: 0,
        resetUnixSeconds,
        retryAfterSeconds,
        store,
      },
      nextCurrCount: safeCurr,
    };
  }

  return {
    result: {
      allowed: true,
      limit,
      remaining: Math.max(0, Math.floor(limit - (effective + 1))),
      resetUnixSeconds,
      retryAfterSeconds: 0,
      store,
    },
    nextCurrCount: safeCurr + 1,
  };
}

export async function consumeRateLimit(
  keyId: string,
  limit: number,
  kv?: KvNamespaceLike,
  nowMs: number = Date.now(),
): Promise<RateLimitResult> {
  const safeLimit = Math.max(1, Math.floor(limit));
  const bucket = Math.floor(nowMs / WINDOW_MS);
  const elapsedMs = nowMs - bucket * WINDOW_MS;
  const resetUnixSeconds = Math.ceil(((bucket + 1) * WINDOW_MS) / 1000);
  const currKey = `rl:v1:${keyId}:${bucket}`;
  const prevKey = `rl:v1:${keyId}:${bucket - 1}`;

  if (kv) {
    try {
      const [prevRaw, currRaw] = await Promise.all([kv.get(prevKey), kv.get(currKey)]);
      const prevCount = prevRaw ? Number.parseInt(prevRaw, 10) || 0 : 0;
      const currCount = currRaw ? Number.parseInt(currRaw, 10) || 0 : 0;
      const { result, nextCurrCount } = evaluateSlidingWindow(
        prevCount,
        currCount,
        elapsedMs,
        safeLimit,
        resetUnixSeconds,
        'kv',
      );
      if (result.allowed) {
        await kv.put(currKey, String(nextCurrCount), { expirationTtl: KV_TTL_SECONDS });
      }
      return result;
    } catch {
      // Fall back to process-local limiter if KV experiences a transient error.
    }
  }

  pruneMemoryBuckets(bucket - 1);
  const prevCount = memoryBuckets.get(prevKey) ?? 0;
  const currCount = memoryBuckets.get(currKey) ?? 0;
  const { result, nextCurrCount } = evaluateSlidingWindow(
    prevCount,
    currCount,
    elapsedMs,
    safeLimit,
    resetUnixSeconds,
    'memory',
  );
  if (result.allowed) {
    memoryBuckets.set(currKey, nextCurrCount);
  }
  return result;
}
