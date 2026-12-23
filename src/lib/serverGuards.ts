/**
 * Settlement-bound concurrency limiter. Each acquired slot returns an idempotent
 * release function that MUST be attached to the underlying async operation's
 * settlement (`.finally(release)`), never prematurely on a caller timeout.
 */
export interface ConcurrencyGuard {
  tryAcquire: () => (() => void) | null;
  getInFlight: () => number;
}

export function createConcurrencyGuard(maxConcurrent: number): ConcurrencyGuard {
  const limit = Math.max(1, Math.floor(maxConcurrent));
  let inFlight = 0;

  return {
    tryAcquire() {
      if (inFlight >= limit) return null;
      inFlight += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        inFlight = Math.max(0, inFlight - 1);
      };
    },
    getInFlight() {
      return inFlight;
    },
  };
}

/**
 * Extracts a client IP for rate limiting without blindly trusting spoofed leading
 * X-Forwarded-For entries. Only trusts up to `trustProxyHops` rightmost proxy hops.
 */
export function resolveTrustedClientIp(params: {
  remoteAddress?: string | null;
  xForwardedFor?: string | string[] | null;
  trustProxyHops: number;
}): string {
  const fallback = (params.remoteAddress ?? '').trim() || 'unknown';
  const hops = Math.max(0, Math.floor(params.trustProxyHops));
  if (hops === 0) return fallback;

  const rawHeader = Array.isArray(params.xForwardedFor)
    ? params.xForwardedFor.join(',')
    : params.xForwardedFor ?? '';
  const chain = rawHeader
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

  if (chain.length === 0) return fallback;

  // Walk from the rightmost trusted proxy hop backward; ignore spoofed left entries
  const index = Math.max(0, chain.length - hops);
  return chain[index] || fallback;
}
