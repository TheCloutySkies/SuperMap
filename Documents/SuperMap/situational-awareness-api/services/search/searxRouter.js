const axios = require('axios')
const { parseSearxResults } = require('./resultParser')
const { getCachedSearch, setCachedSearch } = require('./searchCache')

const INSTANCES_URL = 'https://searx.space/data/instances.json'
// Two attempts so the worst case (2 x 5 s) fits inside the client's 20 s wait.
const MAX_RETRIES = 2
const REQUEST_TIMEOUT_MS = 5000
const DEFAULT_LIMIT = 20
const MAX_LIMIT = 30
// A visitor's own instance is tried first when one is configured, before the
// public pool: it is the one deployment whose engine list they control.
const OWN_INSTANCE = String(process.env.SEARXNG_URL || '').trim().replace(/\/+$/, '')

function clampLimit(value) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_LIMIT
  return Math.min(MAX_LIMIT, Math.max(1, Math.round(n)))
}

let instancePool = []
let lastFetchTs = 0
const INSTANCE_REFRESH_MS = 10 * 60 * 1000 // 10 minutes

async function refreshInstancesIfNeeded() {
  const now = Date.now()
  if (now - lastFetchTs < INSTANCE_REFRESH_MS && instancePool.length > 0) return

  try {
    const { data } = await axios.get(INSTANCES_URL, { timeout: REQUEST_TIMEOUT_MS })
    const list = []

    for (const [baseUrl, meta] of Object.entries(data.instances || {})) {
      const info = meta && meta.info
      if (!info) continue

      const isNormal = info.network_type === 'normal'
      const isPublic = !info.private
      const uptime = typeof info.uptime === 'number' ? info.uptime : 0

      if (isNormal && isPublic && uptime > 90) {
        list.push(baseUrl.replace(/\/+$/, ''))
      }
    }

    if (list.length) {
      instancePool = list
      lastFetchTs = now
    }
  } catch (err) {
    console.warn('[searxRouter] Failed to refresh instances', err.message)
  }
}

function pickRandomInstance(used = new Set()) {
  const available = instancePool.filter((url) => !used.has(url))
  if (!available.length) return null
  const idx = Math.floor(Math.random() * available.length)
  return available[idx]
}

async function performSearxSearch(query, { limit = DEFAULT_LIMIT } = {}) {
  const q = String(query || '').trim()
  const max = clampLimit(limit)
  if (!q) return { query: '', instance: null, results: [] }

  const cached = getCachedSearch(q)
  if (cached) return { ...cached, results: (cached.results || []).slice(0, max) }

  await refreshInstancesIfNeeded()

  const tried = new Set()
  const order = []
  if (OWN_INSTANCE) {
    order.push(OWN_INSTANCE)
    tried.add(OWN_INSTANCE)
  }
  while (order.length < MAX_RETRIES) {
    const next = pickRandomInstance(tried)
    if (!next) break
    tried.add(next)
    order.push(next)
  }
  if (!order.length) {
    return { error: 'search unavailable' }
  }

  let lastError = null

  for (const instanceBase of order) {
    try {
      const { data } = await axios.get(`${instanceBase}/search`, {
        params: { q, format: 'json' },
        headers: { Accept: 'application/json' },
        timeout: REQUEST_TIMEOUT_MS,
      })

      const normalizedResults = parseSearxResults(data, instanceBase)
      // The cache holds the widest answer, so one query serves any limit.
      const payload = { query: data.query || q, instance: instanceBase, results: normalizedResults.slice(0, MAX_LIMIT) }
      setCachedSearch(q, payload)
      return { ...payload, results: payload.results.slice(0, max) }
    } catch (err) {
      lastError = err
    }
  }

  console.warn('[searxRouter] All SearXNG instances failed', lastError && lastError.message)
  return { error: 'search unavailable' }
}

module.exports = {
  performSearxSearch,
}

