/**
 * Fixed-window rate limits for the public API.
 *
 * The API has no accounts, so the only thing a free instance has against cost
 * abuse is a cap per client per minute: /api/ask spends an LLM call, and a burst
 * of them empties the quota. In-house on purpose — the API keeps its dependency
 * list as it is, and a Map with a sweep is all this needs.
 */
const BUCKETS = new Map()
const SWEEP_MS = 60 * 1000
let lastSweep = 0

function clientKey(req) {
  // Render and Cloudflare sit in front: the socket address is the proxy, so the
  // forwarded address is the client. app.set('trust proxy', 1) also sets req.ip.
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
  if (forwarded) return forwarded
  return req.ip || req.socket?.remoteAddress || 'unknown'
}

function sweep(now) {
  if (now - lastSweep < SWEEP_MS) return
  lastSweep = now
  for (const [key, bucket] of BUCKETS) {
    if (bucket.resetAt <= now) BUCKETS.delete(key)
  }
}

function rateLimit({ windowMs = 60 * 1000, max = 120, name = 'api' } = {}) {
  return function limiter(req, res, next) {
    const now = Date.now()
    sweep(now)
    const key = `${name}:${clientKey(req)}`
    let bucket = BUCKETS.get(key)
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs }
      BUCKETS.set(key, bucket)
    }
    bucket.count += 1
    if (bucket.count > max) {
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))
      res.setHeader('Retry-After', String(retryAfter))
      res.setHeader('X-RateLimit-Limit', String(max))
      res.setHeader('X-RateLimit-Remaining', '0')
      res.status(429).json({ error: 'Too many requests. Try again shortly.', retryAfter })
      return
    }
    res.setHeader('X-RateLimit-Limit', String(max))
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - bucket.count)))
    next()
  }
}

module.exports = {
  rateLimit,
  resetRateLimits() {
    BUCKETS.clear()
    lastSweep = 0
  },
}
