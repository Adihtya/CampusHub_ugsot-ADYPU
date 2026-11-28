/**
 * In-memory rate limiting and request cooldown utility for sensitive operations
 * like authentication, password resets, and email dispatches.
 */

type RateLimitRecord = {
  count: number;
  resetAt: number;
  lastAttemptAt: number;
};

const store = new Map<string, RateLimitRecord>();

// Cleanup stale records every 5 minutes to avoid memory leaks
if (typeof setInterval !== 'undefined') {
  setInterval(() => {
    const now = Date.now();
    for (const [key, record] of store.entries()) {
      if (now > record.resetAt + 60000) {
        store.delete(key);
      }
    }
  }, 5 * 60 * 1000).unref?.();
}

export type RateLimitResult = {
  allowed: boolean;
  retryAfter: number; // in seconds
  remaining: number;
  resetAt: number;
};

/**
 * Check if a given action is allowed under rate limiting rules.
 *
 * @param key Unique key for the rate limit target (e.g. `ip:127.0.0.1:reset-pass`)
 * @param limit Max allowed attempts in the window
 * @param windowSeconds Window length in seconds
 * @param minCooldownSeconds Minimum gap in seconds required between two consecutive attempts
 */
export function checkRateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
  minCooldownSeconds = 0
): RateLimitResult {
  const now = Date.now();
  const windowMs = windowSeconds * 1000;
  const minCooldownMs = minCooldownSeconds * 1000;

  const existing = store.get(key);

  if (!existing || now >= existing.resetAt) {
    store.set(key, {
      count: 1,
      resetAt: now + windowMs,
      lastAttemptAt: now,
    });
    return {
      allowed: true,
      retryAfter: 0,
      remaining: limit - 1,
      resetAt: now + windowMs,
    };
  }

  // Check minimum cooldown between consecutive attempts
  if (minCooldownMs > 0) {
    const elapsedSinceLast = now - existing.lastAttemptAt;
    if (elapsedSinceLast < minCooldownMs) {
      const retryAfter = Math.ceil((minCooldownMs - elapsedSinceLast) / 1000);
      return {
        allowed: false,
        retryAfter,
        remaining: Math.max(0, limit - existing.count),
        resetAt: existing.resetAt,
      };
    }
  }

  if (existing.count >= limit) {
    const retryAfter = Math.ceil((existing.resetAt - now) / 1000);
    return {
      allowed: false,
      retryAfter,
      remaining: 0,
      resetAt: existing.resetAt,
    };
  }

  existing.count += 1;
  existing.lastAttemptAt = now;
  return {
    allowed: true,
    retryAfter: 0,
    remaining: limit - existing.count,
    resetAt: existing.resetAt,
  };
}

/**
 * Helper to extract client identifier (IP address) from Next.js incoming Request headers.
 */
export function getClientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  const realIp = request.headers.get('x-real-ip');
  if (realIp) {
    return realIp.trim();
  }
  return '127.0.0.1';
}

/**
 * Clear rate limit store for testing purposes.
 */
export function _resetRateLimitStore(): void {
  store.clear();
}
