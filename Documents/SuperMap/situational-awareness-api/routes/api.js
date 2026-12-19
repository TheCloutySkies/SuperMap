const express = require('express')
const axios = require('axios')
const NodeCache = require('node-cache')
const turf = require('@turf/turf')
const router = express.Router()
const newsService = require('../services/news')
const osintService = require('../services/osint')
const safetyService = require('../services/safety')
const hazardsService = require('../services/hazards')
const infrastructureService = require('../services/infrastructure')
const { searchAll } = require('../services/searchIndex')
const { getEventsForSearch, getEvents, getEventTagNames, getEventsWithAnyTagInTimeRange } = require('../database')
const { PRIORITY_ORDER, ensureOsintXFresh } = require('../services/osintXFeedService')
const { correlate } = require('../services/correlation')
const rapidApi = require('../services/rapidApi')
const userConfig = require('../config/userConfig')
const { extractPlaces, geocodePlace, geotagArticle } = require('../services/geotagger')
const { normalizeToEvent, ingestEvent, eventToFeature } = require('../services/ingest')
const crypto = require('crypto')
const path = require('path')
const fs = require('fs')
const Parser = require('rss-parser')
const { getAllCameras } = require('../camera-discovery/storage/saveCamera')
const { loadSeedCameras } = require('../camera-discovery/storage/cameraSeeds')
const { getWebcamsByBbox } = require('../services/cameras')
const crimeRouter = require('./crime')
const weatherRouter = require('./weather')
const forensicsRouter = require('./forensics')
const pinsRouter = require('./pins')
const { searchPlaces } = require('../services/placeSearch')
const { conflictGeoJson, gdeltGeoJson } = require('../services/conflictData')
const windyWebcamsCache = new NodeCache({ stdTTL: 90, checkperiod: 60 })

const searchCache = new NodeCache({ stdTTL: 15 })

router.use('/crime', crimeRouter)
router.use('/weather', weatherRouter)
router.use('/forensics', forensicsRouter)
router.use('/pins', pinsRouter)
// Sources that used to be fetched straight from the browser (snapshot collector + fallback)
router.use(require('./snapshot'))
// Strategic sources: cache-first, published by the collector like everything else
router.use('/strategic', require('./strategic'))
// Ten keyless console feeds (malicious infrastructure, routing, displacement, wastewater, H5N1,
// river gauges, MeteoAlarm, advisories, airspace, cyclones). Same cache-first contract.
router.use('/console', require('./consoleSources'))
// Batman: read a case's own nodes and answer a question about them (no writes).
router.use('/batman', require('./batman'))
// Entity graph from the SQLite ingest tables — read-only, published by the collector.
router.use('/entities', require('./entities'))
// The canonical desk index, and the reads that sit on top of it.
router.use('/desk', require('./desk'))

/**
 * Display routes serve the seeded snapshot. A visitor may not trigger an upstream
 * pull: `?refresh=1` / `?wait=1` only count with the config write token, so the
 * collector's fixed per-day budget stays the only thing that talks upstream.
 */
const DISPLAY_PATHS = new Set([
  '/home',
  '/news',
  '/osint-x',
  '/threat-summary',
  '/stocks',
  '/gas-prices',
  '/home-images',
  '/space',
  '/defcon',
  '/earthquakes/widget',
])

function allowInteractiveRefresh(req) {
  const expected = String(process.env.CONFIG_WRITE_TOKEN || '').trim()
  if (!expected) return true // no token configured (local / dev): unchanged behaviour
  const given = String(req.headers['x-config-token'] || req.query?.token || '').trim()
  return given.length > 0 && given === expected
}

router.use((req, _res, next) => {
  if (DISPLAY_PATHS.has(req.path) && !allowInteractiveRefresh(req) && req.query
    && (req.query.refresh != null || req.query.wait != null)) {
    req.query = { ...req.query }
    delete req.query.refresh
    delete req.query.wait
    // The handler says so in its meta, so the desk can tell the visitor the
    // answer came from the shared cache instead of spinning for nothing.
    req.refreshGated = true
  }
  next()
})
const weatherNearbyCache = new NodeCache({ stdTTL: 10 * 60, checkperiod: 120 })
const weatherHourlyCache = new NodeCache({ stdTTL: 10 * 60, checkperiod: 120 })
const threatSummaryCache = new NodeCache({ stdTTL: 60 * 60, checkperiod: 300 })
const defconCache = new NodeCache({ stdTTL: 30 * 60, checkperiod: 120 })
const netblocksCache = new NodeCache({ stdTTL: 15 * 60, checkperiod: 120 })
const earthquakesWidgetCache = new NodeCache({ stdTTL: 5 * 60, checkperiod: 60 })
const conflictMetricsCache = new NodeCache({ stdTTL: 10 * 60, checkperiod: 120 })
const homeBootstrapCache = new NodeCache({ stdTTL: 60, checkperiod: 30 })
const {
  HOME_CACHE_CONTROL,
  HOME_LIVE_DEADLINE_MS,
  getHomePayload,
  getHomePayloadWithDeadline,
  assembleHomeFromCaches,
} = require('../services/homeBootstrap')
const apiResultCache = require('../services/apiResultCache')
const { singleFlight } = require('../services/singleFlight')

const HOME_DISK_NS = 'home'
const HOME_DISK_KEY = 'bootstrap'
const HOME_DISK_TTL = apiResultCache.TTL.DAILY
const HOME_DISK_STALE = apiResultCache.TTL.WEEKLY

function payloadHasContent(payload) {
  if (!payload || typeof payload !== 'object') return false
  if (payload.threatSummary?.summary) return true
  if (Array.isArray(payload.osintX) && payload.osintX.length > 0) return true
  if (Array.isArray(payload.homeImages) && payload.homeImages.length > 0) return true
  if (payload.news?.features?.length > 0) return true
  if (payload.stocks?.current) return true
  return false
}

function persistHomeLastGood(payload) {
  if (!payloadHasContent(payload)) return
  // Never shrink a richer home last-good with a thin warm shell (free-tier mid-catch-up).
  try {
    const existing = loadHomeLastGood()
    if (existing) {
      const prevNews = existing.news?.features?.length || 0
      const nextNews = payload.news?.features?.length || 0
      const prevX = Array.isArray(existing.osintX) ? existing.osintX.length : 0
      const nextX = Array.isArray(payload.osintX) ? payload.osintX.length : 0
      const prevThreat = existing.threatSummary?.summary ? 1 : 0
      const nextThreat = payload.threatSummary?.summary ? 1 : 0
      const thinner =
        (prevNews > 40 && nextNews > 0 && nextNews < prevNews * 0.5)
        || (prevX > 20 && nextX < prevX * 0.5 && nextX < 15)
        || (prevThreat && !nextThreat)
      if (thinner) {
        // Merge: keep richer pieces, adopt any new non-empty fields
        const merged = {
          ...existing,
          ...payload,
          news: (nextNews >= prevNews || nextNews === 0) ? (nextNews ? payload.news : existing.news) : existing.news,
          osintX: (nextX >= prevX || nextX === 0) ? (nextX ? payload.osintX : existing.osintX) : existing.osintX,
          threatSummary: payload.threatSummary?.summary ? payload.threatSummary : existing.threatSummary,
          homeImages: (payload.homeImages?.length ? payload.homeImages : existing.homeImages) || [],
        }
        apiResultCache.set(HOME_DISK_NS, HOME_DISK_KEY, merged, HOME_DISK_TTL)
        return
      }
    }
    apiResultCache.set(HOME_DISK_NS, HOME_DISK_KEY, payload, HOME_DISK_TTL)
  } catch (e) {
    console.warn('[API /home] persist:', e.message)
  }
}

function loadHomeLastGood() {
  try {
    const hit = apiResultCache.getStale(HOME_DISK_NS, HOME_DISK_KEY, HOME_DISK_STALE)
    if (hit?.value && payloadHasContent(hit.value)) return hit.value
  } catch (_) { /* optional */ }
  return null
}

/** Stocks: 30m fresh / 24h stale-on-error (disk-backed). */
const STOCKS_TTL_SEC = apiResultCache.TTL.MARKET
const STOCKS_STALE_SEC = apiResultCache.TTL.DAILY
/** Gas: EIA weekly retail — cache 6h fresh / 7d stale. */
const GAS_TTL_SEC = apiResultCache.TTL.SIX_HOURS
const GAS_STALE_SEC = apiResultCache.TTL.WEEKLY
/** Keep a failed scrape out of the request path for a minute. */
const GAS_FAILURE_BACKOFF_MS = 60 * 1000
/** @type {Map<string, { payload: any, until: number }>} */
const gasFailure = new Map()
/** Space/APOD: 6h fresh / 48h stale. */
const SPACE_TTL_SEC = apiResultCache.TTL.SIX_HOURS
const SPACE_STALE_SEC = 2 * apiResultCache.TTL.DAILY

/** Last-good APOD + short backoff so DEMO_KEY / 429s do not spam NASA or empty the widget. */
let spaceApodLastGood = null
let spaceApodBackoffUntil = 0
const SPACE_APOD_BACKOFF_MS = 15 * 60 * 1000
const spaceWarnLastAt = Object.create(null)

function feedsDebugEnabled() {
  const v = String(process.env.DEBUG_FEEDS || '').trim().toLowerCase()
  return v === '1' || v === 'true' || v === 'yes'
}

function spaceErrorMessage(err, fallback = 'unknown error') {
  const status = err?.response?.status
  const code = err?.code
  const msg = String(err?.message || err?.response?.statusText || '').trim()
  if (status && msg) return `${msg} (HTTP ${status})`
  if (status) return `HTTP ${status}`
  if (msg) return msg
  if (code) return String(code)
  return fallback
}

/** Log each /space upstream failure at most once per 30 minutes (same key). */
function warnSpaceOnce(key, message) {
  const now = Date.now()
  const prev = spaceWarnLastAt[key] || 0
  if (now - prev < 30 * 60 * 1000) return
  spaceWarnLastAt[key] = now
  console.warn(`[API /space] ${message}`)
}

function setHomeCacheHeaders(res) {
  res.set('Cache-Control', HOME_CACHE_CONTROL)
}

/**
 * Weak ETag over the pieces a client shows, so a 60s poll costs a 304 instead of
 * 230 KB, and any finished ingest (news, X, threat, gas) changes it.
 */
function homeEtag(payload) {
  const parts = [
    payload?.updatedAt || '',
    payload?.threatSummary?.timestamp || '',
    payload?.news?.features?.length || 0,
    payload?.news?.meta?.fetchedAt || '',
    payload?.osintX?.length || 0,
    payload?.homeImages?.length || 0,
    payload?.stocks?.updatedAt || '',
    payload?.gasPrices?.asOf || payload?.gasPrices?.weekEnding || payload?.gasPrices?.national || '',
    payload?.earthquakes?.updatedAt || '',
    payload?.space?.updatedAt || '',
  ]
  return `W/"${crypto.createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 20)}"`
}

/** Send a home payload with ETag revalidation and timing for diagnosis. */
function sendHomePayload(req, res, payload, startedAt = Date.now()) {
  res.set('Cache-Control', HOME_CACHE_CONTROL)
  res.set('ETag', homeEtag(payload))
  res.set('Server-Timing', `home;dur=${Date.now() - startedAt}`)
  if (req?.fresh) {
    res.status(304).end()
    return
  }
  res.json(payload)
}






function searchResultsToGeoJSON(hits) {
  const features = hits
    .filter((r) => r.lat != null && r.lon != null)
    .map((r) => {
      const tags = (r.tagsStr || '').split(/\s+/).filter(Boolean)
      const entities = (r.entitiesStr || '').split(/\s+/).filter(Boolean)
      return {
        type: 'Feature',
        id: r.id,
        properties: {
          id: r.id,
          title: r.title,
          type: r.type,
          source: r.source,
          timestamp: r.timestamp,
          tags: tags.length ? tags : undefined,
          entities: entities.length ? entities : undefined,
        },
        geometry: { type: 'Point', coordinates: [Number(r.lon), Number(r.lat)] },
      }
    })
  return { type: 'FeatureCollection', features }
}

function filterByRadius(features, centerLat, centerLon, radiusKm) {
  if (!radiusKm || radiusKm <= 0) return features
  const center = turf.point([Number(centerLon), Number(centerLat)])
  const filtered = features.filter((f) => {
    const pt = turf.point(f.geometry.coordinates)
    const dist = turf.distance(center, pt, { units: 'kilometers' })
    return dist <= radiusKm
  })
  return filtered
}

router.get('/news', async (req, res) => {
  const t0 = Date.now()
  setHomeCacheHeaders(res)
  try {
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true'
    const attachMeta = (payload) => {
      if (!payload || typeof payload !== 'object') return payload
      try {
        const mediastack = require('../services/mediastack')
        const keywordTags = require('../services/keywordTags')
        const status = mediastack.getStatus()
        return {
          ...payload,
          meta: {
            ...(payload.meta || {}),
            mediastack: {
              quotaExhausted: !!status.quotaExhausted,
              fetchedAt: status.fetchedAt || null,
              articleCount: status.articleCount || 0,
            },
            keywordTags: keywordTags.getKeywordTags()?.tags || payload.meta?.keywordTags || [],
            ...(req.refreshGated ? { sharedCache: true } : {}),
          },
        }
      } catch {
        return payload
      }
    }

    // Cache-first: serve last-good immediately (memory + disk).
    const cached = newsService.filterNewsPayload(newsService.getNewsCached())
    if (!forceRefresh && cached && Array.isArray(cached.features) && cached.features.length > 0) {
      if (feedsDebugEnabled()) {
        console.log('[FEEDS API /news] OUTPUT', { cached: true, features: cached.features.length, ms: Date.now() - t0 })
      }
      return res.json(attachMeta(cached))
    }

    if (forceRefresh) {
      const items = await newsService.getNews()
      if (feedsDebugEnabled()) {
        console.log('[FEEDS API /news] OUTPUT', { cached: false, features: items?.features?.length || 0, ms: Date.now() - t0 })
      }
      return res.json(attachMeta(items))
    }

    // Empty cache: return MediaStack/disk seed or empty shell IMMEDIATELY.
    // Never hold the request for a multi-second RSS rebuild — that blanked Glowie.
    if (cached && Array.isArray(cached.features)) {
      return res.json(attachMeta(cached))
    }
    newsService.getNews().catch((e) => console.warn('[API /news] background:', e.message))
    return res.json(attachMeta({
      type: 'FeatureCollection',
      features: [],
      meta: { emptyReason: 'cold-boot', refreshing: true },
    }))
  } catch (err) {
    console.error('[API /news]', err.message)
    const cached = newsService.getNewsCached()
    if (cached) return res.json(cached)
    res.status(500).json({ error: 'Failed to fetch news' })
  }
})

function scheduleHomeBackgroundRefresh() {
  setImmediate(() => {
    getHomePayload({ fast: false })
      .then((payload) => {
        // Never overwrite last-good with empty.
        if (payloadHasContent(payload)) {
          homeBootstrapCache.set('home', payload)
          persistHomeLastGood(payload)
        }
      })
      .catch((e) => console.warn('[API /home] bg refresh:', e.message))
  })
}

/** Single homescreen bootstrap: all home widgets in one response.
 * Order: memory → disk last-good → piece caches → live with ≤8s deadline.
 * Catch-up always continues in background; never blank multi-minute waits.
 */
function withFreshThreat(payload) {
  if (!payload || typeof payload !== 'object') return payload
  const fresh = readPersistedThreatSummary()
  if (!fresh?.summary) return payload
  return { ...payload, threatSummary: presentThreat(fresh) }
}

router.get('/home', async (req, res) => {
  const startedAt = Date.now()
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true'
  if (!forceRefresh) {
    const cached = homeBootstrapCache.get('home')
    if (cached && payloadHasContent(cached)) {
      return sendHomePayload(req, res, withFreshThreat({ ...cached, _cached: true }), startedAt)
    }
    const disk = loadHomeLastGood()
    if (disk) {
      homeBootstrapCache.set('home', disk)
      scheduleHomeBackgroundRefresh()
      return sendHomePayload(req, res, withFreshThreat({ ...disk, _cached: true, _fromDisk: true }), startedAt)
    }
    // Piece caches (news/threat/stocks/gas/osint-x/earthquakes) — sync, no live waits
    try {
      const pieces = assembleHomeFromCaches()
      if (payloadHasContent(pieces)) {
        homeBootstrapCache.set('home', pieces)
        persistHomeLastGood(pieces)
        scheduleHomeBackgroundRefresh()
        return sendHomePayload(req, res, { ...pieces, _cached: true, _fromPieces: true }, startedAt)
      }
    } catch (e) {
      console.warn('[API /home] piece assemble:', e.message)
    }
  }
  try {
    const payload = await getHomePayloadWithDeadline(HOME_LIVE_DEADLINE_MS)
    if (payloadHasContent(payload)) {
      homeBootstrapCache.set('home', payload)
      persistHomeLastGood(payload)
    } else {
      // Still schedule catch-up; return warming shell so clients are not blocked
      scheduleHomeBackgroundRefresh()
    }
    // Always kick a fuller background rebuild after a deadline-bounded response
    if (payload?._timedOut || forceRefresh) scheduleHomeBackgroundRefresh()
    return sendHomePayload(req, res, payload || {
      threatSummary: null,
      defcon: null,
      osintX: [],
      gasStates: [],
      gasPrices: null,
      news: { type: 'FeatureCollection', features: [] },
      stocks: null,
      earthquakes: null,
      space: null,
      homeImages: [],
      updatedAt: new Date().toISOString(),
      _warming: true,
    }, startedAt)
  } catch (err) {
    console.error('[API /home]', err.message)
    const cached = homeBootstrapCache.get('home') || loadHomeLastGood()
    if (cached) return sendHomePayload(req, res, { ...cached, _cached: true, _staleOnError: true }, startedAt)
    try {
      const pieces = assembleHomeFromCaches()
      if (payloadHasContent(pieces)) return sendHomePayload(req, res, { ...pieces, _staleOnError: true }, startedAt)
    } catch (_) { /* optional */ }
    res.status(500).json({ error: 'Failed to build home payload' })
  }
})

router.get('/osint', (req, res) => {
  const t0 = Date.now()
  try {
    const limit = Math.min(parseInt(req.query.limit, 10) || 100, 200)
    const data = typeof osintService.getOsintLastGood === 'function'
      ? osintService.getOsintLastGood(limit)
      : osintService.getOsintFromDb(limit)
    if (feedsDebugEnabled()) {
      console.log('[FEEDS API /osint] OUTPUT', { limit, features: data?.features?.length || 0, ms: Date.now() - t0 })
    }
    res.json(data)
  } catch (err) {
    console.error('[API /osint]', err.message)
    res.status(500).json({ error: 'Failed to fetch OSINT' })
  }
})

/** Recent videos: YouTube channel RSS (hourly cache) + optional OSINT X clips. GET /api/feeds/videos. */
router.get('/feeds/videos', async (req, res) => {
  const t0 = Date.now()
  try {
    const force = String(req.query.refresh || '') === '1'
    const data = await newsService.getVideoFeatureCollectionCached({ force })
    if (feedsDebugEnabled()) {
      console.log('[FEEDS API /feeds/videos] OUTPUT', {
        features: data?.features?.length || 0,
        fromCache: !!data?._fromCache,
        stale: !!data?._stale,
        ms: Date.now() - t0,
      })
    }
    const { _fromCache, _stale, ...payload } = data || { type: 'FeatureCollection', features: [] }
    res.json(payload)
  } catch (err) {
    console.error('[API /feeds/videos]', err.message)
    // Stale-on-error: try disk last-good
    try {
      const apiResultCache = require('../services/apiResultCache')
      const hit = apiResultCache.getStale('feeds-videos', 'feature-collection', apiResultCache.TTL.DAILY)
      if (hit?.value?.features?.length) {
        return res.json(hit.value)
      }
    } catch (_) { /* optional */ }
    res.status(500).json({ error: 'Failed to fetch video feeds' })
  }
})

/** Proxy video URL so the browser can play it in-app (avoids CORS). GET /api/proxy-video?url=... */
const PROXY_VIDEO_ALLOWED_HOSTS = [
  'video.twimg.com', 'v.twimg.com', 'pbs.twimg.com', 'twimg.com',
  'cdn.video.aljazeera.com', 'video.aljazeera.com',
  'www.dw.com', 'dw.com',
  'feeds.bbci.co.uk', 'www.bbc.co.uk', 'bbc.co.uk',
  'i.ytimg.com', 'googlevideo.com',
  'v.redd.it', 'redd.it', 'reddit.com',
]
function isAllowedVideoProxyHost(host) {
  const h = String(host || '').toLowerCase()
  if (!h) return false
  // YouTube progressive CDN hosts look like r2---sn-*.googlevideo.com
  if (h.endsWith('.googlevideo.com') || h === 'googlevideo.com') return true
  return PROXY_VIDEO_ALLOWED_HOSTS.some((allowed) => h === allowed || h.endsWith('.' + allowed))
}
function isAllowedVideoProxyUrl(raw) {
  try {
    const u = new URL(raw)
    // HTTPS only — blocks SSRF to localhost/link-local/metadata via http cleartext tricks.
    if (u.protocol !== 'https:') return false
    const host = (u.hostname || '').toLowerCase()
    // Block obvious internal targets even if somehow allowlisted later.
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^\d+\.\d+\.\d+\.\d+$/.test(host) ||
      host.includes(':') // IPv6 literal
    ) {
      return false
    }
    // Host allowlist only — do NOT allow arbitrary *.mp4 URLs (open SSRF).
    return isAllowedVideoProxyHost(host)
  } catch {
    return false
  }
}
router.get('/proxy-video', async (req, res) => {
  const rawUrl = (req.query.url || '').trim()
  if (!rawUrl || !isAllowedVideoProxyUrl(rawUrl)) {
    return res.status(400).json({ error: 'Invalid or disallowed video URL' })
  }
  try {
    const response = await axios.get(rawUrl, {
      responseType: 'stream',
      timeout: 45000,
      maxRedirects: 3,
      headers: { 'User-Agent': 'SuperMap/1.0 (Video proxy; in-app playback)' },
      validateStatus: (s) => s >= 200 && s < 400,
      // Re-check redirect targets stay on the host allowlist (no open redirect SSRF).
      beforeRedirect: (options) => {
        const proto = options.protocol || 'https:'
        const host = options.hostname || options.host || ''
        const path = options.pathname || options.path || '/'
        const next = `${proto}//${host}${path}`
        if (!isAllowedVideoProxyUrl(next)) {
          const err = new Error('Redirect target not on video proxy allowlist')
          err.code = 'PROXY_REDIRECT_BLOCKED'
          throw err
        }
      },
    })
    res.setHeader('Access-Control-Allow-Origin', '*')
    const ct = response.headers['content-type']
    if (ct) res.setHeader('Content-Type', ct)
    const cl = response.headers['content-length']
    if (cl) res.setHeader('Content-Length', cl)
    response.data.pipe(res)
  } catch (err) {
    console.warn('[API /proxy-video]', err.message)
    res.status(502).json({ error: 'Could not fetch video' })
  }
})

const dataPaths = require('../services/dataPaths')

function threatSummaryFile() {
  return dataPaths.threatSummaryPath()
}

function isGoodThreatSummary(payload) {
  if (!payload || typeof payload.summary !== 'string') return false
  const s = payload.summary.trim()
  if (!s) return false
  if (payload.fallback && /no (recent|threat-tagged)|no recent articles/i.test(s)) return false
  return true
}

function readPersistedThreatSummary() {
  try {
    const file = threatSummaryFile()
    const legacy = path.join(__dirname, '..', 'data', 'last-threat-summary.json')
    if (!fs.existsSync(file) && fs.existsSync(legacy) && dataPaths.isDurable()) {
      try { fs.copyFileSync(legacy, file) } catch (_) { /* optional */ }
    }
    const raw = fs.readFileSync(file, 'utf8')
    const data = JSON.parse(raw)
    if (data && typeof data.summary === 'string') return { ...data, _persisted: true }
  } catch (_) {}
  return null
}

function writePersistedThreatSummary(payload) {
  // Never overwrite last-good with empty / weak fallback.
  if (!isGoodThreatSummary(payload)) {
    const existing = readPersistedThreatSummary()
    if (existing && isGoodThreatSummary(existing)) {
      console.log('[API /threat-summary] keep last-good; skip empty/fallback write')
      return false
    }
    // Allow first-write only if nothing exists? Prefer not to persist empty.
    return false
  }
  try {
    const file = threatSummaryFile()
    dataPaths.ensureDir(path.dirname(file))
    fs.writeFileSync(file, JSON.stringify(payload, null, 0), 'utf8')
    return true
  } catch (e) {
    console.warn('[API /threat-summary] Could not persist:', e.message)
    return false
  }
}

function averageFromVisibleFeeds() {
  try {
    const { sheetSummary } = require('../services/scoreLedger')
    const sheet = sheetSummary()
    if (sheet.average != null) return sheet.average
  } catch (_) { /* sheet not ready */ }
  try {
    const news = require('../services/news')
    const features = news.getNewsCached()?.features || []
    const scores = features
      .map((feature) => Number(feature.properties?.risk_score))
      .filter((score) => score >= 1 && score <= 5)
    if (!scores.length) return null
    return Math.round((scores.reduce((sum, score) => sum + score, 0) / scores.length) * 10) / 10
  } catch (_) {
    return null
  }
}

function presentThreat(payload) {
  if (!payload || typeof payload !== 'object') return payload
  const threat_level = payload.threat_level === 'GUARDED' ? '' : (payload.threat_level || '')
  const average_score = payload.average_score ?? averageFromVisibleFeeds()
  return { ...payload, threat_level, average_score: average_score ?? null }
}

function threatPayloadFromResult(result) {
  return presentThreat({
    summary: result.summary,
    narrative: result.narrative,
    threat_level: result.threat_level,
    threat_score: result.threat_score,
    average_score: result.average_score ?? null,
    sources: result.sources || [],
    timestamp: result.timestamp || new Date().toISOString(),
    bullets: result.bullets,
    fallback: result.fallback,
    high_risk_count: result.high_risk_count || 0,
    top_risks: Array.isArray(result.top_risks) ? result.top_risks : [],
    webSources: Array.isArray(result.webSources) ? result.webSources : [],
    doomsdayClock: result.doomsdayClock || null,
    economy: result.economy || null,
  })
}

/** Background rebuild after 8/15 batch (and optional callers). */
function rebuildThreatSummaryBackground(reason = 'batch') {
  setImmediate(async () => {
    try {
      const threatSummaryService = require('../services/threatSummary')
      const result = await threatSummaryService.getThreatSummary()
      const payload = threatPayloadFromResult(result)
      if (!isGoodThreatSummary(payload)) {
        console.log('[threat-summary] rebuild produced empty/fallback; keeping last-good (', reason, ')')
        return
      }
      threatSummaryCache.set('threat-summary', payload)
      writePersistedThreatSummary(payload)
      console.log('[threat-summary] rebuilt after', reason)
    } catch (e) {
      console.warn('[threat-summary] rebuild failed:', e.message)
    }
  })
}

function persistThreatSummaryIfGood(result) {
  const payload = threatPayloadFromResult(result)
  if (!isGoodThreatSummary(payload)) return false
  threatSummaryCache.set('threat-summary', payload)
  return writePersistedThreatSummary(payload)
}

/** AI threat summary. Return last-good immediately; rebuild in background.
 * ?refresh=1 kicks a background regen but still returns last-good when present.
 * ?wait=1 with refresh awaits a new generation (slow — avoid for UI paint).
 */
router.get('/threat-summary', async (req, res) => {
  setHomeCacheHeaders(res)
  const cacheKey = 'threat-summary'
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true'
  const waitForNew = req.query.wait === '1' || req.query.wait === 'true'

  const cached = threatSummaryCache.get(cacheKey)
  const persisted = readPersistedThreatSummary()
  const lastGood = (cached && isGoodThreatSummary(cached) ? cached : null)
    || (persisted && isGoodThreatSummary(persisted) ? persisted : null)
    || cached
    || persisted

  // Instant paint whenever anything usable exists
  if (lastGood && !(forceRefresh && waitForNew)) {
    if (!cached && persisted) threatSummaryCache.set(cacheKey, persisted)
    if (forceRefresh || !cached) {
      rebuildThreatSummaryBackground(forceRefresh ? 'refresh' : 'disk-seed')
    }
    return res.json(presentThreat(lastGood))
  }

  if (!forceRefresh || !waitForNew) {
    // No last-good yet: do not block cold opens on the LLM
    rebuildThreatSummaryBackground('cold')
    return res.json({
      summary: 'Threat assessment is warming up. Last-good is not on this instance yet — it will appear shortly.',
      narrative: '',
      threat_level: '',
      threat_score: 2,
      average_score: null,
      sources: [],
      timestamp: new Date().toISOString(),
      bullets: [],
      fallback: true,
      _warming: true,
      high_risk_count: 0,
      top_risks: [],
    })
  }

  try {
    const threatSummaryService = require('../services/threatSummary')
    const result = await threatSummaryService.getThreatSummary()
    const payload = threatPayloadFromResult(result)
    if (isGoodThreatSummary(payload)) {
      threatSummaryCache.set(cacheKey, payload)
      writePersistedThreatSummary(payload)
      return res.json(payload)
    }
    if (lastGood && isGoodThreatSummary(lastGood)) {
      console.log('[API /threat-summary] regenerate empty; returning last-good')
      return res.json(presentThreat({ ...lastGood, _staleOnEmpty: true }))
    }
    threatSummaryCache.set(cacheKey, payload)
    return res.json(payload)
  } catch (err) {
    console.error('[API /threat-summary]', err.message)
    if (lastGood) return res.json(presentThreat(lastGood))
    const fallbackPersisted = readPersistedThreatSummary()
    if (fallbackPersisted) return res.json(presentThreat(fallbackPersisted))
    res.status(500).json({
      error: 'Failed to generate threat summary',
      summary: '',
      threat_level: '',
      threat_score: 2,
      average_score: null,
      sources: [],
      timestamp: new Date().toISOString(),
    })
  }
})

/** DEFCON level from defconlevel.com (OSINT estimate). Cached 30 min. */
const DEFCONLEVEL_URL = 'https://www.defconlevel.com/current-level'
router.get('/defcon', async (_req, res) => {
  setHomeCacheHeaders(res)
  const cacheKey = 'defcon'
  const cached = defconCache.get(cacheKey)
  if (cached) return res.json({ ...cached, _cached: true })
  try {
    const { data } = await singleFlight('defcon', () => axios.get(DEFCONLEVEL_URL, {
      timeout: 10000,
      headers: { 'User-Agent': 'SuperMap/1.0 (https://github.com/TheCloutySkies/SuperMap)' },
      validateStatus: () => true,
    }))
    const html = typeof data === 'string' ? data : ''
    const currentMatch = html.match(/Current Level DEFCON\s*([1-5])/i) || html.match(/DEFCON\s*([1-5])/i)
    const level = currentMatch ? parseInt(currentMatch[1], 10) : null
    const payload = {
      level: level >= 1 && level <= 5 ? level : null,
      label: level != null ? `DEFCON ${level}` : null,
      url: DEFCONLEVEL_URL,
      updatedAt: new Date().toISOString(),
    }
    defconCache.set(cacheKey, payload)
    apiResultCache.set('defcon', cacheKey, payload, apiResultCache.TTL.DAILY)
    return res.json(payload)
  } catch (err) {
    console.warn('[API /defcon]', err.message)
    return res.json({
      level: null,
      label: null,
      url: DEFCONLEVEL_URL,
      updatedAt: new Date().toISOString(),
      error: err.message,
    })
  }
})

/**
 * The Doomsday Clock, from the Bulletin of the Atomic Scientists.
 * Cached for a day; the page changes once a year.
 */
router.get('/doomsday-clock', async (req, res) => {
  setHomeCacheHeaders(res)
  try {
    const { getDoomsdayClock } = require('../services/doomsdayClock')
    const payload = await getDoomsdayClock({ force: req.query.refresh === '1' || req.query.refresh === 'true' })
    return res.json(payload)
  } catch (err) {
    console.warn('[API /doomsday-clock]', err.message)
    return res.status(500).json({ error: 'The Doomsday Clock is not available right now.' })
  }
})

/**
 * Key economic indicators from FRED. Cached for six hours with last-good
 * fallback; no key is needed for the CSV downloads.
 */
router.get('/economy', async (req, res) => {
  setHomeCacheHeaders(res)
  try {
    const { getEconomy } = require('../services/economy')
    const payload = await getEconomy({ force: req.query.refresh === '1' || req.query.refresh === 'true' })
    return res.json(payload)
  } catch (err) {
    console.warn('[API /economy]', err.message)
    return res.status(500).json({ ok: false, indicators: [], error: 'The economic indicators are not available right now.' })
  }
})

/** OSINT X feeds list (verification). GET /api/osint-x/feeds */
router.get('/osint-x/feeds', (req, res) => {
  try {
    const feeds = userConfig.getOsintXFeeds()
    res.json({
      count: feeds.length,
      provider: 'fxtwitter',
      providerUrl: 'https://api.fxtwitter.com/2/profile/:handle/statuses',
      feeds: feeds.map((f) => ({ handle: f.handle, name: f.name, priority: f.priority })),
    })
  } catch (err) {
    console.error('[API /osint-x/feeds]', err.message)
    res.status(500).json({ error: 'Failed to get feeds' })
  }
})

/** Homepage gallery images (FxTwitter + Reddit fallback). GET /api/home-images?refresh=1 to bypass CDN/browser cache. */
router.get('/home-images', async (req, res) => {
  const force = String(req.query.refresh || '') === '1' || String(req.query.refresh || '') === 'true'
  if (force) {
    res.set('Cache-Control', 'no-store')
  } else {
    setHomeCacheHeaders(res)
  }
  try {
    const { buildHomeImages } = require('../services/homeBootstrap')
    const max = Math.min(parseInt(req.query.limit, 10) || 24, 48)
    // One shared gallery build: FxTwitter fan-out is the slowest cold path here.
    const images = await singleFlight(`home-images:${max}:${force ? 'force' : 'soft'}`, () =>
      buildHomeImages({ max, force }))
    res.json({
      images,
      count: images.length,
      provider: images[0]?.provider || 'fxtwitter',
      refreshed: force,
      updatedAt: new Date().toISOString(),
    })
  } catch (err) {
    console.error('[API /home-images]', err.message)
    res.status(500).json({ images: [], count: 0, error: err.message })
  }
})

/** Ingest health for OSINT X continuous refresh. GET /api/osint-x/status */
router.get('/osint-x/status', (req, res) => {
  try {
    const { getIngestStatus } = require('../services/osintXFeedService')
    res.json({
      provider: 'fxtwitter',
      ...getIngestStatus(),
      now: new Date().toISOString(),
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

const OSINT_X_MAX_AGE_MS = 48 * 60 * 60 * 1000 // preferred window
const OSINT_X_EXPANDED_AGE_MS = 14 * 24 * 60 * 60 * 1000 // fallback when 48h is empty
/** Process-life last-good so ephemeral free-tier redeploys still have something mid-uptime. */
let lastGoodOsintXPosts = []

function mapOsintXRows(rows, cutoff) {
  return rows
    .filter((r) => (r.timestamp != null ? Number(r.timestamp) : 0) >= cutoff)
    .map((r) => {
      let raw = {}
      try {
        raw = r.raw_data ? JSON.parse(r.raw_data) : {}
      } catch (_) {}
      const tags = getEventTagNames(r.id)
      const priority = raw.priority || 'medium'
      const risk_score = raw.risk_score != null ? Number(raw.risk_score) : null
      const metrics = raw.metrics && typeof raw.metrics === 'object'
        ? {
            replies: Number(raw.metrics.replies) || 0,
            reposts: Number(raw.metrics.reposts) || 0,
            likes: Number(raw.metrics.likes) || 0,
            bookmarks: Number(raw.metrics.bookmarks) || 0,
            quotes: Number(raw.metrics.quotes) || 0,
            views: Number(raw.metrics.views) || 0,
          }
        : {
            replies: Number(raw.replyCount) || 0,
            reposts: 0,
            likes: 0,
            bookmarks: 0,
            quotes: 0,
            views: 0,
          }
      return {
        id: r.id,
        source: 'x',
        account: raw.account || 'x',
        displayName: raw.displayName || raw.account || 'x',
        avatarUrl: raw.avatarUrl || null,
        verified: !!raw.verified,
        title: r.title,
        content: r.description,
        timestamp: r.timestamp,
        tags,
        risk_score: Number.isFinite(risk_score) ? risk_score : null,
        risk_label: raw.risk_label || undefined,
        risk_rationale: raw.risk_rationale || undefined,
        risk_baseline: raw.risk_baseline ?? undefined,
        risk_delta: raw.risk_delta ?? undefined,
        priority,
        url: raw.link || raw.url,
        tweetId: raw.tweetId || null,
        images: Array.isArray(raw.images) ? raw.images : [],
        videos: Array.isArray(raw.videos) ? raw.videos : [],
        metrics,
        replyCount: metrics.replies,
        // FxTwitter does not return reply thread bodies — only counts.
        repliesAvailable: false,
        provider: raw.provider || 'fxtwitter',
      }
    })
    .sort((a, b) => {
      const pa = PRIORITY_ORDER[a.priority] ?? 2
      const pb = PRIORITY_ORDER[b.priority] ?? 2
      if (pa !== pb) return pa - pb
      return (b.timestamp || 0) - (a.timestamp || 0)
    })
}

function readOsintXRows(limit) {
  return getEvents(Math.min(limit * 3, 400), null, null, null, null, ['x'])
}

function persistOsintXLastGood(posts) {
  if (!Array.isArray(posts) || posts.length === 0) return
  lastGoodOsintXPosts = posts
  try {
    const apiResultCache = require('../services/apiResultCache')
    apiResultCache.set('osint-x', 'last-good', posts, apiResultCache.TTL.DAILY)
  } catch (_) { /* optional */ }
}

function readOsintXLastGood() {
  if (lastGoodOsintXPosts.length) return lastGoodOsintXPosts
  try {
    const apiResultCache = require('../services/apiResultCache')
    const hit = apiResultCache.getNewestStale
      ? apiResultCache.getNewestStale('osint-x', apiResultCache.TTL.WEEKLY)
      : apiResultCache.peek?.('osint-x', 'last-good')
    const value = hit?.value
    if (Array.isArray(value) && value.length) {
      lastGoodOsintXPosts = value
      return value
    }
  } catch (_) { /* optional */ }
  return []
}

/**
 * Map + filter with 48h preferred window; expand to 14d / relax filter / memory
 * last-good so Retry never shows blank when posts exist somewhere.
 */
function assembleOsintXPosts(rows, { limit, cutoff, filterMode, minRisk, minPriority }) {
  const { filterOsintXPosts } = require('../services/osintXContentFilter')
  let windowMode = '48h'
  let mapped = mapOsintXRows(rows, cutoff)
  if (mapped.length === 0 && rows.length > 0) {
    mapped = mapOsintXRows(rows, Date.now() - OSINT_X_EXPANDED_AGE_MS)
    if (mapped.length) windowMode = 'expanded'
  }

  let filtered = filterOsintXPosts(mapped, { mode: filterMode, minRisk, minPriority })
  let filterLabel = filtered.meta.mode || 'balanced'
  if (filtered.posts.length === 0 && mapped.length > 0) {
    filtered = filterOsintXPosts(mapped, { mode: 'off', minRisk: 1, minPriority: 'low' })
    filterLabel = 'relaxed'
  }

  let posts = filtered.posts.slice(0, limit)
  let from = 'db'
  if (posts.length === 0) {
    const mem = readOsintXLastGood()
    if (mem.length) {
      posts = mem.slice(0, limit)
      from = 'memory-last-good'
      if (windowMode === '48h') windowMode = 'last-good'
    }
  } else {
    persistOsintXLastGood(posts)
  }

  return { posts, mappedCount: mapped.length, filterMeta: filtered.meta, filterLabel, windowMode, from }
}

/** OSINT X via FxTwitter: GET /api/osint-x?limit=100&refresh=1.
 * Prefers last 48h from SQLite. On empty/force: awaits a budgeted FxTwitter
 * pull (writes DB) then re-reads. Expands window / relaxes filter / serves
 * memory last-good rather than returning [].
 * Content filter: ?filter=off|balanced|strict&minRisk=1-5&minPriority=low|medium|high
 */
router.get('/osint-x', async (req, res) => {
  const t0 = Date.now()
  const force = String(req.query.refresh || '') === '1' || String(req.query.refresh || '') === 'true'
  if (force) {
    res.set('Cache-Control', 'no-store')
  } else {
    setHomeCacheHeaders(res)
  }
  try {
    const limit = Math.min(parseInt(req.query.limit, 10) || 100, 200)
    const cutoff = Date.now() - OSINT_X_MAX_AGE_MS
    const { getDefaultOpts } = require('../services/osintXContentFilter')
    const filterDefaults = getDefaultOpts()
    const filterMode = req.query.filter != null ? String(req.query.filter) : filterDefaults.mode
    const minRiskQ = parseInt(req.query.minRisk, 10)
    const minRisk = Number.isFinite(minRiskQ) ? minRiskQ : filterDefaults.minRisk
    const minPriority = req.query.minPriority != null
      ? String(req.query.minPriority)
      : filterDefaults.minPriority

    let rows = readOsintXRows(limit)
    let refreshMeta = { attempted: false, reason: null }

    // Budgeted live pull that WRITES to SQLite, then re-read. Full-list
    // continues in background — never await limitFeeds:0 inside the budget.
    const shouldLive = force || rows.length === 0 || mapOsintXRows(rows, cutoff).length === 0
    if (shouldLive) {
      refreshMeta.attempted = true
      const budgetMs = force ? 18000 : 15000
      try {
        const result = await ensureOsintXFresh({
          limitFeeds: 12,
          force,
          budgetMs,
        })
        refreshMeta.reason = result?.reason || (result?.refreshed ? 'ok' : 'done')
        rows = readOsintXRows(limit)
      } catch (err) {
        refreshMeta.reason = err.message || 'error'
        console.warn('[API /osint-x] live refresh:', err.message)
      }
      if (force) {
        // Only kick full-list if budgeted slice left us thin — avoid stampeding
        // scheduled ingest on top of the live pull (starves /health on free tier).
        const afterLive = mapOsintXRows(rows, cutoff)
        if (afterLive.length < Math.min(limit, 20)) {
          const { fetchOsintXFeedsScheduled, getIngestStatus } = require('../services/osintXFeedService')
          const st = typeof getIngestStatus === 'function' ? getIngestStatus() : {}
          if (!st.scheduledInFlight && !st.liveInFlight) {
            fetchOsintXFeedsScheduled().catch((err) =>
              console.warn('[API /osint-x] full-list background:', err.message),
            )
          }
        }
      }
    }

    const assembled = assembleOsintXPosts(rows, {
      limit,
      cutoff,
      filterMode,
      minRisk,
      minPriority,
    })
    const posts = assembled.posts

    if (feedsDebugEnabled()) {
      console.log('[FEEDS API /osint-x] OUTPUT', {
        limit,
        force,
        posts: posts.length,
        filter: assembled.filterMeta,
        window: assembled.windowMode,
        from: assembled.from,
        refreshMeta,
        ms: Date.now() - t0,
      })
    }
    res.set('X-Osint-X-Count', String(posts.length))
    res.set('X-Osint-X-Filter', assembled.filterLabel)
    res.set('X-Osint-X-Filter-Dropped', String(assembled.filterMeta?.dropped || 0))
    res.set('X-Osint-X-Window', assembled.windowMode)
    res.set('X-Osint-X-From', assembled.from)
    if (refreshMeta.attempted) res.set('X-Osint-X-Refresh', refreshMeta.reason || 'attempted')
    res.json(posts)
  } catch (err) {
    console.error('[API /osint-x]', err.message)
    const fallback = readOsintXLastGood()
    if (fallback.length) {
      res.set('X-Osint-X-From', 'memory-last-good')
      return res.json(fallback.slice(0, 100))
    }
    res.status(500).json({ error: 'Failed to fetch OSINT X' })
  }
})

router.get('/cameras', async (req, res) => {
  try {
    const [all, seeds] = await Promise.all([getAllCameras(), loadSeedCameras()])
    const q = String(req.query.q || '').trim().toLowerCase()
    const type = String(req.query.type || '').trim().toLowerCase()
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50000, 1), 50000)
    const minLat = req.query.minLat != null ? Number(req.query.minLat) : null
    const maxLat = req.query.maxLat != null ? Number(req.query.maxLat) : null
    const minLon = req.query.minLon != null ? Number(req.query.minLon) : null
    const maxLon = req.query.maxLon != null ? Number(req.query.maxLon) : null
    const lat = req.query.lat != null ? Number(req.query.lat) : null
    const lon = req.query.lon != null ? Number(req.query.lon) : null
    const radiusKm = req.query.radius != null ? Number(req.query.radius) : null

    let rows = [...(Array.isArray(all) ? all : []), ...(Array.isArray(seeds) ? seeds : [])]
    const dedup = new Map()
    rows.forEach((c) => {
      const key = String(c?.id || c?.stream || '')
      if (!key) return
      dedup.set(key, { id: key, ...c })
    })
    rows = Array.from(dedup.values())
    if ([minLat, maxLat, minLon, maxLon].every((n) => Number.isFinite(n))) {
      rows = rows.filter((c) => c.lat >= minLat && c.lat <= maxLat && c.lon >= minLon && c.lon <= maxLon)
    } else if (Number.isFinite(lat) && Number.isFinite(lon) && Number.isFinite(radiusKm)) {
      const center = turf.point([lon, lat])
      rows = rows.filter((c) => {
        if (!Number.isFinite(c.lat) || !Number.isFinite(c.lon)) return false
        const d = turf.distance(center, turf.point([c.lon, c.lat]), { units: 'kilometers' })
        return d <= radiusKm
      })
    }
    if (type) rows = rows.filter((c) => String(c.type || '').toLowerCase() === type)
    if (q) rows = rows.filter((c) => String(c.name || '').toLowerCase().includes(q) || String(c.stream || '').toLowerCase().includes(q))
    res.json(rows.slice(0, limit))
  } catch (err) {
    console.error('[API /cameras]', err.message)
    res.status(500).json({ error: 'Failed to fetch cameras' })
  }
})

/**
 * GET /api/webcams?minLat=&maxLat=&minLon=&maxLon=&limit=
 * Live Webcams map (viewport lazy fetch). Aggregates free public traffic-cam
 * catalogs (Caltrans CWWP2, NYC DOT TMC) plus optional Windy Webcams v3 when
 * WINDY_API is a webcams-capable key. Do not call without a bbox.
 */
router.get('/webcams', async (req, res) => {
  try {
    const north = req.query.maxLat != null ? Number(req.query.maxLat) : Number(req.query.north)
    const south = req.query.minLat != null ? Number(req.query.minLat) : Number(req.query.south)
    const east = req.query.maxLon != null ? Number(req.query.maxLon) : Number(req.query.east)
    const west = req.query.minLon != null ? Number(req.query.minLon) : Number(req.query.west)
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 80)

    if (![north, south, east, west].every((n) => Number.isFinite(n))) {
      return res.status(400).json({
        error: 'bbox required',
        hint: 'Pass minLat, maxLat, minLon, maxLon (or north,south,east,west)',
      })
    }

    const cacheKey = [
      north.toFixed(3),
      east.toFixed(3),
      south.toFixed(3),
      west.toFixed(3),
      limit,
    ].join(':')
    const cached = windyWebcamsCache.get(cacheKey)
    if (cached) {
      res.set('X-Webcams-Cache', 'HIT')
      return res.json(cached)
    }

    const data = await getWebcamsByBbox({ north, east, south, west, limit })
    windyWebcamsCache.set(cacheKey, data)
    res.set('X-Webcams-Cache', 'MISS')
    if (data.windyConfigured) res.set('X-Webcams-Windy', 'configured')
    else res.set('X-Webcams-Windy', 'skipped')
    res.json(data)
  } catch (err) {
    console.error('[API /webcams]', err.message)
    res.status(500).json({ error: 'Failed to fetch webcams' })
  }
})

router.get('/cameras/count', async (_req, res) => {
  try {
    const [all, seeds] = await Promise.all([getAllCameras(), loadSeedCameras()])
    const keys = new Set([...(all || []), ...(seeds || [])].map((c) => String(c?.id || c?.stream || '')).filter(Boolean))
    res.json({ count: keys.size })
  } catch (err) {
    res.status(500).json({ error: 'Failed to count cameras' })
  }
})

router.get('/seed-cameras', async (req, res) => {
  try {
    const all = await loadSeedCameras()
    const minLat = req.query.minLat != null ? Number(req.query.minLat) : null
    const maxLat = req.query.maxLat != null ? Number(req.query.maxLat) : null
    const minLon = req.query.minLon != null ? Number(req.query.minLon) : null
    const maxLon = req.query.maxLon != null ? Number(req.query.maxLon) : null
    let rows = all
    if ([minLat, maxLat, minLon, maxLon].every((n) => Number.isFinite(n))) {
      rows = rows.filter((c) => c.lat >= minLat && c.lat <= maxLat && c.lon >= minLon && c.lon <= maxLon)
    }
    res.json(rows)
  } catch (err) {
    console.error('[API /seed-cameras]', err.message)
    res.status(500).json({ error: 'Failed to load seed cameras' })
  }
})

router.get('/earthquakes', async (req, res) => {
  try {
    const data = await safetyService.getEarthquakes(req.query)
    res.json(data)
  } catch (err) {
    console.error('[API /earthquakes]', err.message)
    res.status(500).json({ error: 'Failed to fetch earthquakes' })
  }
})

const EARTHQUAKES_WIDGET_NS = 'earthquakes'

/**
 * Fetch the USGS 2.5+ week feed once and remember it, so a cold boot can answer
 * from disk instead of holding the request (measured 42s cold during catch-up).
 */
async function buildEarthquakesWidget() {
  const resUsgs = await axios.get('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson', {
    timeout: 8000,
  })
  const features = resUsgs.data?.features || []
  const events = features.slice(0, 12).map((f) => {
    const p = f.properties || {}
    const id = f.id
    return {
      id,
      mag: p.mag,
      place: (p.place || '').replace(/^\d+\s+km\s+(?:[NESW]+\s+of\s+)?/i, '').trim().slice(0, 50) || '—',
      time: p.time,
      depth: f.geometry?.coordinates?.[2] ?? null,
      url: id ? `https://earthquake.usgs.gov/earthquakes/eventpage/${id}` : null,
    }
  })
  const payload = {
    events,
    updatedAt: new Date().toLocaleTimeString(undefined, { timeStyle: 'short' }),
    fetchedAt: new Date().toISOString(),
  }
  earthquakesWidgetCache.set('earthquakes-widget', payload)
  apiResultCache.set(EARTHQUAKES_WIDGET_NS, 'earthquakes-widget', payload, apiResultCache.TTL.HOURLY)
  return payload
}

/** Widget: recent earthquakes (USGS 2.5+ week). Disk last-good, then one shared fetch. */
router.get('/earthquakes/widget', async (req, res) => {
  setHomeCacheHeaders(res)
  const cacheKey = 'earthquakes-widget'
  const cached = earthquakesWidgetCache.get(cacheKey)
  if (cached) return res.json({ ...cached, _cached: true })

  // Stale-while-revalidate: never block on USGS when a last-good exists.
  const disk = apiResultCache.getStale(EARTHQUAKES_WIDGET_NS, cacheKey, apiResultCache.TTL.DAILY)
  if (disk?.value?.events) {
    earthquakesWidgetCache.set(cacheKey, disk.value)
    setImmediate(() => {
      singleFlight('earthquakes-widget', buildEarthquakesWidget).catch(() => {})
    })
    return res.json({ ...disk.value, _cached: true, _stale: true, _cacheAgeMs: disk.ageMs })
  }

  try {
    const payload = await singleFlight('earthquakes-widget', buildEarthquakesWidget)
    return res.json(payload)
  } catch (err) {
    console.warn('[API /earthquakes/widget]', err.message)
    return res.json({
      events: [],
      updatedAt: new Date().toLocaleTimeString(undefined, { timeStyle: 'short' }),
      error: err.message,
    })
  }
})

router.get('/disasters', async (req, res) => {
  try {
    const data = await safetyService.getDisasters(req.query)
    res.json(data)
  } catch (err) {
    console.error('[API /disasters]', err.message)
    res.status(500).json({ error: 'Failed to fetch disasters' })
  }
})

/** Free no-key hazard layers: NWS alerts, EMSC quakes, USGS volcanoes, NHC tropical. */
router.get('/hazards/nws', async (req, res) => {
  try {
    res.json(await hazardsService.getNwsAlerts(req.query))
  } catch (err) {
    console.error('[API /hazards/nws]', err.message)
    res.status(500).json({ type: 'FeatureCollection', features: [] })
  }
})

router.get('/hazards/emsc', async (req, res) => {
  try {
    res.json(await hazardsService.getEmscEarthquakes(req.query))
  } catch (err) {
    console.error('[API /hazards/emsc]', err.message)
    res.status(500).json({ type: 'FeatureCollection', features: [] })
  }
})

router.get('/hazards/volcanoes', async (req, res) => {
  try {
    res.json(await hazardsService.getUsgsVolcanoes(req.query))
  } catch (err) {
    console.error('[API /hazards/volcanoes]', err.message)
    res.status(500).json({ type: 'FeatureCollection', features: [] })
  }
})

router.get('/hazards/nhc', async (req, res) => {
  try {
    res.json(await hazardsService.getNhcTropical(req.query))
  } catch (err) {
    console.error('[API /hazards/nhc]', err.message)
    res.status(500).json({ type: 'FeatureCollection', features: [] })
  }
})

router.get('/towers', async (req, res) => {
  try {
    const data = await infrastructureService.getTowers(req.query)
    res.json(data)
  } catch (err) {
    console.error('[API /towers]', err.message)
    res.status(500).json({ error: 'Failed to fetch towers' })
  }
})

/** FCC / tower data for map (FCC ASR or OpenCellID when configured). GET /api/fcc/towers?bbox=minLon,minLat,maxLon,maxLat */
router.get('/fcc/towers', async (req, res) => {
  try {
    const bboxStr = (req.query.bbox || '').trim()
    if (!bboxStr) return res.json({ type: 'FeatureCollection', features: [] })
    const data = await infrastructureService.getTowers({ bbox: bboxStr, limit: 500 })
    if (data && data.type === 'FeatureCollection' && Array.isArray(data.features)) {
      return res.json(data)
    }
    res.json({ type: 'FeatureCollection', features: [] })
  } catch (err) {
    console.warn('[API /fcc/towers]', err.message)
    res.json({ type: 'FeatureCollection', features: [] })
  }
})


/** Pin from text: extract place, geocode, ingest as high-confidence event. POST /api/events/pin-from-text body: { title, description?, source?, url? } */
router.post('/events/pin-from-text', async (req, res) => {
  const title = (req.body?.title || '').trim()
  const description = (req.body?.description || req.body?.content || '').trim().slice(0, 2000)
  const source = (req.body?.source || 'pinned').trim() || 'pinned'
  const url = (req.body?.url || req.body?.link || '').trim()
  if (!title) return res.status(400).json({ error: 'title required' })
  const text = [title, description].filter(Boolean).join(' ')
  const places = extractPlaces(text)
  let event = null
  for (const place of places) {
    const result = await geocodePlace(place)
    if (result && result.coords) {
      const raw = {
        title,
        description,
        link: url,
        coordinates: result.coords,
        lat: result.coords[1],
        lon: result.coords[0],
        country: result.countryCode || result.country,
        confidence: 'high',
        source,
      }
      event = normalizeToEvent(raw, 'conflict', source)
      event.raw_data = JSON.stringify({ ...raw, link: url, country: raw.country, confidence: 'high' })
      ingestEvent(event, { extraTags: ['pinned', 'osint'] })
      break
    }
  }
  // Fallback: use the same geotag pipeline we use for news/osint ingestion
  // (NLP place extraction + geocode) in case extractPlaces(text) misses.
  if (!event) {
    try {
      const tagged = await geotagArticle({ title, contentSnippet: description, content: description })
      if (tagged?.coordinates?.length >= 2) {
        const raw = {
          title,
          description,
          link: url,
          coordinates: tagged.coordinates,
          lat: tagged.coordinates[1],
          lon: tagged.coordinates[0],
          country: tagged.country || null,
          confidence: tagged.confidence || 'medium',
          source,
        }
        event = normalizeToEvent(raw, 'conflict', source)
        event.raw_data = JSON.stringify({ ...raw, link: url, country: raw.country, confidence: raw.confidence })
        ingestEvent(event, { extraTags: ['pinned', 'osint'] })
      }
    } catch (_) {}
  }
  if (!event || event.lat == null || event.lon == null) {
    return res.status(200).json({ error: 'No location found in text. Try adding a place name (e.g. city or country).' })
  }
  const feature = eventToFeature(event)
  res.setHeader('Content-Type', 'application/json')
  res.json(feature)
})

/** GeoJSON feed for map: GET /api/events?tag=&type=&startTime=&endTime=&bbox=minLon,minLat,maxLon,maxLat&limit=&country=&highConfidenceOnly=1 */
router.get('/events', (req, res) => {
  const tag = (req.query.tag || '').trim() || null
  const type = (req.query.type || '').trim() || null
  const startTime = req.query.startTime != null ? parseInt(req.query.startTime, 10) : null
  const endTime = req.query.endTime != null ? parseInt(req.query.endTime, 10) : null
  const limit = Math.min(parseInt(req.query.limit, 10) || 200, 500)
  const country = (req.query.country || '').trim() || null
  const highConfidenceOnly = req.query.highConfidenceOnly === '1' || req.query.highConfidenceOnly === 'true'
  let bbox = null
  if (req.query.bbox) {
    const parts = String(req.query.bbox).split(',').map((n) => parseFloat(n.trim()))
    if (parts.length >= 4 && parts.every((n) => !Number.isNaN(n))) bbox = parts.slice(0, 4)
  }
  const events = getEventsForSearch({ tag, startTime, endTime, type, bbox, limit, country, highConfidenceOnly })
  const geo = searchResultsToGeoJSON(events)
  res.setHeader('Content-Type', 'application/geo+json')
  res.json(geo)
})

/**
 * Omnibar content search — aggregates cached news / OSINT / crime.
 * GET /api/search/omnibar?q=&limit=
 * Does not call MediaStack; news comes from getNewsCached() only.
 */
router.get('/search/omnibar', (req, res) => {
  try {
    const omnibarContent = require('../services/omnibarContent')
    const q = (req.query.q || '').trim()
    const limit = Math.min(parseInt(req.query.limit, 10) || 16, 40)
    const payload = omnibarContent.searchOmnibarContent(q, { limit })
    res.setHeader('Cache-Control', 'public, max-age=15, stale-while-revalidate=60')
    return res.json(payload)
  } catch (err) {
    console.error('[API /search/omnibar]', err.message)
    return res.status(500).json({ error: 'Omnibar search failed', results: [] })
  }
})

router.get('/search', (req, res) => {
  const q = (req.query.q || '').trim()
  const lat = req.query.lat != null ? parseFloat(req.query.lat) : null
  const lon = req.query.lon != null ? parseFloat(req.query.lon) : null
  const radius = req.query.radius != null ? parseFloat(req.query.radius) : null
  const tag = (req.query.tag || req.query.tags || '').trim() || null
  const entity = (req.query.entity || '').trim() || null
  const startTime = req.query.startTime != null ? parseInt(req.query.startTime, 10) : null
  const endTime = req.query.endTime != null ? parseInt(req.query.endTime, 10) : null

  const cacheKey = `search:${q}:${lat}:${lon}:${radius}:${tag}:${entity}:${startTime}:${endTime}`
  const cached = searchCache.get(cacheKey)
  if (cached != null) {
    return res.json(cached)
  }

  let hits
  if (q) {
    hits = searchAll(q, 80, { tag, startTime, endTime, entity })
  } else {
    hits = getEventsForSearch({ tag, startTime, endTime, limit: 80 })
    if (entity) {
      const e = entity.toLowerCase()
      hits = hits.filter((r) => (r.entitiesStr || '').toLowerCase().includes(e))
    }
  }
  let geo = searchResultsToGeoJSON(hits)

  if (lat != null && lon != null && radius != null && !Number.isNaN(lat) && !Number.isNaN(lon) && !Number.isNaN(radius)) {
    const filtered = filterByRadius(geo.features, lat, lon, radius)
    geo = { type: 'FeatureCollection', features: filtered }
  }

  searchCache.set(cacheKey, geo)
  res.json(geo)
})

/** Yahoo Finance screener. GET /api/finance/screener?list=day_gainers */
router.get('/finance/screener', async (req, res) => {
  if (!rapidApi.requireKey(res)) return
  const list = (req.query.list || 'day_gainers').trim()
  try {
    const { body, error } = await rapidApi.fetchFinanceScreener(list)
    if (error) return res.status(200).json({ body: { body: [] }, error })
    res.json(body || {})
  } catch (err) {
    console.error('[API /finance/screener]', err.message)
    res.status(500).json({ error: err.message })
  }
})

/** Yahoo Finance stock search. GET /api/finance/search?search=AA */
router.get('/finance/search', async (req, res) => {
  if (!rapidApi.requireKey(res)) return
  const search = (req.query.search || req.query.q || '').trim()
  try {
    const { body, error } = await rapidApi.fetchFinanceSearch(search)
    if (error) return res.status(200).json({ body: null, error })
    res.json(body || {})
  } catch (err) {
    console.error('[API /finance/search]', err.message)
    res.status(500).json({ error: err.message })
  }
})

/** Real-time news by topic. GET /api/news/rapid?topic=TECHNOLOGY&limit=50&country=US&lang=en */
router.get('/news/rapid', async (req, res) => {
  if (!rapidApi.requireKey(res)) return
  const { topic, section, limit, country, lang } = req.query
  try {
    const { body, error } = await rapidApi.fetchTopicNews({
      topic: topic || 'TECHNOLOGY',
      section: section || undefined,
      limit: limit || '50',
      country: country || 'US',
      lang: lang || 'en',
    })
    if (error) return res.status(200).json({ body: { data: [] }, error })
    res.json(body || {})
  } catch (err) {
    console.error('[API /news/rapid]', err.message)
    res.status(500).json({ error: err.message })
  }
})

/** Advanced Google search. POST /api/search/advanced body: { query: "..." } */
router.post('/search/advanced', async (req, res) => {
  if (!rapidApi.requireGoogleSearchKey(res)) return
  const query = (req.body?.query || req.query?.q || '').trim()
  if (!query) return res.status(400).json({ error: 'query required' })
  try {
    const { body, error } = await rapidApi.fetchGoogleSearch(query)
    if (error) return res.status(200).json({ results: [], data: [], error })
    res.json(body || {})
  } catch (err) {
    console.error('[API /search/advanced]', err.message)
    res.status(500).json({ error: err.message })
  }
})

/** Meteostat hourly weather. GET /api/weather/hourly?station=10637&start=2020-01-01&end=2020-01-01&tz=America/New_York */
router.get('/weather/hourly', async (req, res) => {
  // Weather is optional; avoid noisy 5xx responses when RapidAPI isn't configured/subscribed.
  if (!process.env.RAPIDAPI_KEY || !String(process.env.RAPIDAPI_KEY).trim()) {
    return res.status(200).json({ error: 'RAPIDAPI_KEY not configured. Set in API .env to enable Meteostat.', body: null, _failed: true })
  }
  const { station, start, end, tz } = req.query
  const cacheKey = `${String(station || '10637')}::${String(start || '')}::${String(end || '')}::${String(tz || '')}`
  const cached = weatherHourlyCache.get(cacheKey)
  if (cached) return res.json({ ...cached, _cached: true })
  try {
    const { body, error } = await rapidApi.fetchMeteostatHourly({
      station: station || '10637',
      start: start || new Date().toISOString().slice(0, 10),
      end: end || new Date().toISOString().slice(0, 10),
      tz: tz || 'America/New_York',
    })
    if (error) {
      // Prefer returning last known payload when RapidAPI rate-limits.
      const stale = weatherHourlyCache.get(cacheKey)
      if (stale) return res.json({ ...stale, _cached: true, _staleOnError: true, _error: error })
      return res.status(200).json({ error, body: null, _failed: true })
    }
    const payload = body || {}
    weatherHourlyCache.set(cacheKey, payload)
    res.json(payload)
  } catch (err) {
    console.error('[API /weather/hourly]', err.message)
    res.status(200).json({ error: err.message, body: null, _failed: true })
  }
})

/** Meteostat nearby station (for weather by lat/lon). GET /api/weather/nearby?lat=40&lon=-74 */
router.get('/weather/nearby', async (req, res) => {
  // Weather is optional; avoid noisy 5xx responses when RapidAPI isn't configured/subscribed.
  if (!process.env.RAPIDAPI_KEY || !String(process.env.RAPIDAPI_KEY).trim()) {
    return res.status(200).json({ error: 'RAPIDAPI_KEY not configured. Set in API .env to enable Meteostat.', body: null, _failed: true })
  }
  const lat = req.query.lat != null ? parseFloat(req.query.lat) : null
  const lon = req.query.lon != null ? parseFloat(req.query.lon) : null
  const cacheKey = `${Number.isFinite(lat) ? lat.toFixed(2) : 'na'},${Number.isFinite(lon) ? lon.toFixed(2) : 'na'}`
  const cached = weatherNearbyCache.get(cacheKey)
  if (cached) return res.json({ ...cached, _cached: true })
  try {
    const { body, error } = await rapidApi.fetchMeteostatNearest(lat, lon)
    if (error) {
      const stale = weatherNearbyCache.get(cacheKey)
      if (stale) return res.json({ ...stale, _cached: true, _staleOnError: true, _error: error })
      return res.status(200).json({ error, body: null, _failed: true })
    }
    const payload = body || {}
    weatherNearbyCache.set(cacheKey, payload)
    res.json(payload)
  } catch (err) {
    console.error('[API /weather/nearby]', err.message)
    res.status(200).json({ error: err.message, body: null, _failed: true })
  }
})

/** adsb.lol API proxy (see https://api.adsb.lol/docs). GET /api/adsb-lol/airport/:icao */
router.get('/adsb-lol/airport/:icao', async (req, res) => {
  const icao = (req.params.icao || '').trim().toUpperCase()
  if (!icao || icao.length !== 4) return res.status(400).json({ error: 'ICAO code required (4 characters)' })
  try {
    const { data, status } = await axios.get(`https://api.adsb.lol/api/0/airport/${encodeURIComponent(icao)}`, {
      timeout: 10000,
      validateStatus: (s) => s >= 200 && s < 500,
      responseType: 'json',
    })
    if (status !== 200) return res.status(status).json(data || { error: 'adsb.lol airport lookup failed' })
    res.json(data)
  } catch (err) {
    console.warn('[API /adsb-lol/airport]', err.message)
    res.status(502).json({ error: err.message || 'adsb.lol unavailable' })
  }
})

const ADSB_CACHE_NS = 'adsb'
const ADSB_STALE_ON_FAIL = 'https://api.adsb.lol is busy; the last good answer is shown.'
const ADSB_FEEDS = [
  { name: 'adsb.lol', url: 'https://api.adsb.lol/v2/mil' },
  { name: 'adsb.fi', url: 'https://opendata.adsb.fi/api/v2/mil' },
]
/** adsb.lol rate-limits a shared server address; identify the client and retry a 429. */
const ADSB_HEADERS = {
  Accept: 'application/json',
  'User-Agent': 'GoodPalantir/1.0 (+https://goodpalantir.cloutyskies.org)',
}

function pause(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * OpenSky's track has the same points adsb.lol's recent trace carries, in
 * [time, lat, lon, altitude, track, onGround]. It is the fallback when adsb.lol
 * rate-limits a shared server address.
 */
let lastTraceMiss = {}

async function fetchOpenSkyTrace(hex) {
  try {
    let data = null
    let status = 0
    // OpenSky answers slowly when its anonymous quota is busy; give it time
    // and one more try when it says "too many requests".
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt > 0) await pause(2000)
      const res = await axios.get('https://opensky-network.org/api/tracks/all', {
        params: { icao24: hex, time: 0 },
        timeout: 30000,
        validateStatus: () => true,
        responseType: 'json',
        headers: ADSB_HEADERS,
      })
      data = res.data
      status = res.status
      if (status !== 429) break
    }
    lastTraceMiss.openskyStatus = status
    lastTraceMiss.openskyPath = Array.isArray(data?.path) ? data.path.length : 0
    const path = Array.isArray(data?.path) ? data.path : []
    if (status !== 200 || !path.length) return null
    const start = Number(data.startTime) || Number(path[0]?.[0]) || 0
    const trace = path
      .map((point) => {
        const lat = Number(point?.[1])
        const lon = Number(point?.[2])
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
        const time = Number(point?.[0]) - start
        return [Number.isFinite(time) ? time : 0, lat, lon, Number(point?.[3]) || 0, Number(point?.[4]) || 0, null, 0, null, null, 'opensky']
      })
      .filter(Boolean)
    if (trace.length < 2) return null
    return {
      icao: hex,
      r: String(data.callsign || '').trim(),
      t: '',
      trace,
      now: Date.now(),
      source: 'opensky',
    }
  } catch (err) {
    console.warn('[API /adsb/trace] opensky:', err.message)
    lastTraceMiss.openskyError = err.message
    return null
  }
}

/** Recent tracked flight for one hex, kept for a minute and retried on a 429. */
async function fetchAircraftTrace(hex) {
  lastTraceMiss = {}
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) await pause(1200)
    try {
      const { data, status } = await axios.get(`https://api.adsb.lol/1/trace/recent/${hex}`, {
        timeout: 9000,
        validateStatus: () => true,
        responseType: 'json',
        headers: ADSB_HEADERS,
      })
      lastTraceMiss.adsbStatus = status
      if (status === 200 && data && Array.isArray(data.trace) && data.trace.length) {
        return { ...data, _source: 'adsb.lol' }
      }
      if (status === 404) break
    } catch (err) {
      console.warn(`[API /adsb/trace] attempt ${attempt + 1}:`, err.message)
      lastTraceMiss.adsbError = err.message
    }
  }
  return fetchOpenSkyTrace(hex)
}

/** Recent adsb.lol track for one aircraft (avoids browser CORS). GET /api/adsb/trace/:hex */
router.get('/adsb/trace/:hex', async (req, res) => {
  const hex = String(req.params.hex || '').trim().toLowerCase()
  if (!/^[0-9a-f]{6}$/.test(hex)) return res.status(400).json({ error: 'ICAO hex required' })
  const { value, stale, error } = await apiResultCache.getOrFetch(ADSB_CACHE_NS, `trace:${hex}`, {
    ttlSec: 60,
    staleTtlSec: apiResultCache.TTL.SIX_HOURS,
  }, () => fetchAircraftTrace(hex))
  if (!value) {
    if (error) return res.status(502).json({ error: 'Failed to fetch aircraft trace' })
    return res.status(404).json({ error: 'No aircraft trace', _miss: lastTraceMiss })
  }
  res.json(stale ? { ...value, _stale: true, _note: ADSB_STALE_ON_FAIL } : value)
})

const movementPhotoCache = new Map()
const MOVEMENT_PHOTO_TTL_MS = 6 * 60 * 60 * 1000
const MOVEMENT_PHOTO_UA = 'GoodPalantir/1.0 (+https://goodpalantir.cloutyskies.org)'

function readMovementPhoto(key) {
  const hit = movementPhotoCache.get(key)
  if (!hit) return undefined
  if (Date.now() - hit.at > MOVEMENT_PHOTO_TTL_MS) {
    movementPhotoCache.delete(key)
    return undefined
  }
  return hit.value
}

function storeMovementPhoto(key, value) {
  movementPhotoCache.set(key, { at: Date.now(), value })
  return value
}

function vesselPhoto(name, pages) {
  const norm = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
  const tokens = (value) => norm(value).split(' ').filter((word) => word.length >= 4 && !['SHIP', 'BOAT', 'CLASS', 'NAVAL', 'VESSEL'].includes(word))
  const wanted = norm(name)
  const wantedTokens = new Set(tokens(name))
  const vessel = /\b(ship|ships|vessel|vessels|warship|frigate|destroyer|carrier|submarine|cutter|corvette|cruiser|naval|navy|boat|ferry|tanker|cargo|patrol|icebreaker|minesweeper|amphibious|auxiliary|battleship|hovercraft|trawler|yacht)\b/i
  const prefix = /\b(HMS|USS|USNS|USAV|USCGC|CGC|HMAS|HMCS|HMNZS|HNLMS|INS|ROKS|TCG|FGS|ITS|RFS|KRI|BRP)\b/i
  const reject = /\b(disambiguation|album|song|single|film|movie|television|footballer|politician|actor|actress|surname|suv|automobile|car model)\b/i
  const ranked = (pages || []).map((page) => {
    const title = norm(page.title)
    const about = `${page.description || ''} ${page.title || ''}`
    const shared = tokens(page.title).filter((word) => wantedTokens.has(word)).length
    const named = title.includes(wanted) || (wanted.includes(title) && title.length >= 8)
    const looksLikeVessel = vessel.test(about) || prefix.test(page.title || '')
    const ok = Boolean(page.thumbnail && (named || shared >= 2) && looksLikeVessel && !reject.test(about))
    return { page, shared, named, ok }
  }).filter((item) => item.ok)
  ranked.sort((a, b) => Number(b.named) - Number(a.named) || b.shared - a.shared)
  const best = ranked[0]?.page
  if (!best?.thumbnail) return null
  return {
    src: best.thumbnail,
    link: best.url,
    credit: best.title,
    alt: best.title,
  }
}

/** Photograph of one aircraft from planespotters.net. GET /api/adsb/photo/:hex */
router.get('/adsb/photo/:hex', async (req, res) => {
  const hex = String(req.params.hex || '').trim().toLowerCase()
  if (!/^[0-9a-f]{6}$/.test(hex)) return res.status(400).json({ error: 'ICAO hex required' })
  const cached = readMovementPhoto(`hex:${hex}`)
  if (cached !== undefined) return cached ? res.json(cached) : res.status(404).json({ error: 'No aircraft photo' })
  try {
    const { data, status } = await axios.get(`https://api.planespotters.net/pub/photos/hex/${hex}`, {
      timeout: 10000,
      validateStatus: () => true,
      responseType: 'json',
      headers: { 'User-Agent': MOVEMENT_PHOTO_UA, Accept: 'application/json' },
    })
    const shot = status === 200 ? data?.photos?.[0] : null
    const src = shot?.thumbnail_large?.src || shot?.thumbnail?.src
    if (!src) {
      storeMovementPhoto(`hex:${hex}`, null)
      return res.status(404).json({ error: 'No aircraft photo' })
    }
    res.json(storeMovementPhoto(`hex:${hex}`, { src, link: shot.link, credit: shot.photographer || 'planespotters.net' }))
  } catch (err) {
    console.warn('[API /adsb/photo]', err.message)
    res.status(502).json({ error: 'Failed to fetch aircraft photo' })
  }
})

/** Photograph of a named vessel from Wikipedia, only when the page is clearly that ship. GET /api/vessels/photo?name= */
router.get('/vessels/photo', async (req, res) => {
  const name = String(req.query.name || '').trim()
  if (name.length < 4 || name.length > 80) return res.status(400).json({ error: 'Vessel name required' })
  const key = `ship:${name.toUpperCase()}`
  const cached = readMovementPhoto(key)
  if (cached !== undefined) return cached ? res.json(cached) : res.status(404).json({ error: 'No vessel photo' })
  try {
    const { data, status } = await axios.get('https://en.wikipedia.org/w/api.php', {
      timeout: 10000,
      validateStatus: () => true,
      responseType: 'json',
      headers: { 'User-Agent': MOVEMENT_PHOTO_UA },
      params: {
        action: 'query',
        format: 'json',
        generator: 'search',
        gsrsearch: `${name} ship`,
        gsrlimit: 5,
        gsrnamespace: 0,
        prop: 'pageimages|pageterms|info',
        inprop: 'url',
        piprop: 'thumbnail',
        pithumbsize: 480,
      },
    })
    const pages = status === 200 ? Object.values(data?.query?.pages || {}) : []
    const photo = vesselPhoto(name, pages.map((page) => ({
      title: page.title,
      description: page.terms?.description?.[0] || '',
      thumbnail: page.thumbnail?.source || '',
      url: page.fullurl || '',
    })))
    if (!photo) {
      storeMovementPhoto(key, null)
      return res.status(404).json({ error: 'No vessel photo' })
    }
    res.json(storeMovementPhoto(key, photo))
  } catch (err) {
    console.warn('[API /vessels/photo]', err.message)
    res.status(502).json({ error: 'Failed to fetch vessel photo' })
  }
})

/** Filed route from current position's callsign (avoids browser CORS). GET /api/adsb/route/:callsign */
router.get('/adsb/route/:callsign', async (req, res) => {
  const id = String(req.params.callsign || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (id.length < 3 || id.length > 8) return res.status(400).json({ error: 'Callsign required' })
  const { value, stale, error } = await apiResultCache.getOrFetch(ADSB_CACHE_NS, `route:${id}`, {
    ttlSec: apiResultCache.TTL.SIX_HOURS,
    staleTtlSec: apiResultCache.TTL.WEEKLY,
  }, async () => {
    try {
      const { data, status } = await axios.get(
        `https://vrs-standing-data.adsb.lol/routes/${id.slice(0, 2)}/${encodeURIComponent(id)}.json`,
        { timeout: 10000, validateStatus: () => true, responseType: 'json', headers: ADSB_HEADERS },
      )
      if (status === 200 && data && typeof data === 'object') return data
      return null
    } catch (err) {
      console.warn('[API /adsb/route]', err.message)
      return null
    }
  })
  if (!value) {
    if (error) return res.status(502).json({ error: 'Failed to fetch aircraft route' })
    return res.status(404).json({ error: 'No filed route' })
  }
  res.json(stale ? { ...value, _stale: true } : value)
})

/** The military feed: adsb.lol first, adsb.fi when it is busy, and the last good list on failure. */
async function fetchMilAircraft() {
  for (const feed of ADSB_FEEDS) {
    try {
      const { data, status } = await axios.get(feed.url, {
        timeout: 15000,
        validateStatus: () => true,
        responseType: 'json',
        headers: ADSB_HEADERS,
      })
      if (status === 200 && data && Array.isArray(data.ac) && data.ac.length) {
        return { ...data, _feed: feed.name, now: Date.now() }
      }
      console.warn(`[API /adsb/mil] ${feed.name} answered ${status}`)
    } catch (err) {
      console.warn(`[API /adsb/mil] ${feed.name}:`, err.message)
    }
  }
  return null
}

/** Military aircraft feed proxy (avoids browser CORS). GET /api/adsb/mil */
router.get('/adsb/mil', async (_req, res) => {
  const fresh = apiResultCache.getFresh(ADSB_CACHE_NS, 'mil')
  if (fresh) return res.json({ ...fresh.value, _cached: true })
  const { value, stale, error } = await apiResultCache.getOrFetch(ADSB_CACHE_NS, 'mil', {
    ttlSec: 30,
    staleTtlSec: apiResultCache.TTL.HOURLY,
  }, fetchMilAircraft)
  if (!value) {
    return res.status(502).json({ error: 'The military aircraft feeds are not answering right now.' })
  }
  res.json(stale ? { ...value, _stale: true, _note: 'The feed is busy; the last good list is shown.' } : value)
})

/** Major fights: ACLED when it is configured, plus the last day of heavily reported GDELT events. */
router.get('/conflicts/acled', async (_req, res) => {
  try {
    res.json(await conflictGeoJson())
  } catch (err) {
    console.warn('[API /conflicts/acled]', err.message)
    res.json({ type: 'FeatureCollection', features: [] })
  }
})

/** Hourly GDELT articles on major conflict and disaster terms, geocoded. */
router.get('/conflicts/gdelt', async (_req, res) => {
  try {
    res.json(await gdeltGeoJson())
  } catch (err) {
    console.warn('[API /conflicts/gdelt]', err.message)
    res.json({ type: 'FeatureCollection', features: [] })
  }
})

/** Geocode place search so map place search works without CORS. */
router.get('/geocode', async (req, res) => {
  const q = (req.query.q || '').trim()
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 8, 1), 10)
  if (!q) return res.status(400).json({ error: 'q required' })
  try {
    res.json(await searchPlaces(q, limit))
  } catch (err) {
    console.warn('[API /geocode]', err.message)
    res.json([])
  }
})

/** Web search: Brave Search (if BRAVE_SEARCH_API_KEY set) else rotating SearXNG instances. Same response shape. */
const { performBraveSearch } = require('../services/search/braveSearch')
const { performSearxSearch } = require('../services/search/searxRouter')

const BRAVE_SEARCH_API_KEY = (process.env.BRAVE_SEARCH_API_KEY || '').trim()

router.get('/search/searxng', async (req, res) => {
  const q = (req.query.q || '').trim()
  if (!q) return res.status(400).json({ error: 'q required' })
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 30)

  // 1) Try Brave Search first when key is set (reliable, same styling in-app)
  if (BRAVE_SEARCH_API_KEY) {
    try {
      const brave = await performBraveSearch(q, BRAVE_SEARCH_API_KEY)
      if (brave && Array.isArray(brave.results)) {
        return res.json({ results: brave.results.slice(0, limit), query: brave.query || q })
      }
    } catch (err) {
      console.warn('[API /search/searxng] Brave fallback', err.message)
    }
  }

  // 2) Fallback: rotating SearXNG instances
  try {
    const data = await performSearxSearch(q, { limit })
    if (data.error) {
      return res.status(502).json({
        error: BRAVE_SEARCH_API_KEY
          ? 'Search failed. Try again or use "Open DuckDuckGo in new tab" below.'
          : 'Search failed. Set BRAVE_SEARCH_API_KEY in the API .env for reliable results, or use "Open DuckDuckGo in new tab" below.',
      })
    }
    const results = (data.results || []).map((r) => ({
      title: r.title,
      url: r.url,
      content: r.snippet || r.content || '',
    }))
    return res.json({ results, query: data.query || q })
  } catch (err) {
    console.warn('[API /search/searxng]', err.message)
    return res.status(502).json({
      error: BRAVE_SEARCH_API_KEY
        ? 'Search failed. Try again or use "Open DuckDuckGo in new tab" below.'
        : 'Search failed. Set BRAVE_SEARCH_API_KEY in the API .env for reliable results, or use "Open DuckDuckGo in new tab" below.',
    })
  }
})

/**
 * GET /api/search/dorks?target=
 *
 * The dork list for one target: a pure builder, so no upstream call, no cache
 * and no key. Each `url` is opened by the visitor's own browser.
 */
router.get('/search/dorks', (req, res) => {
  const target = (req.query.target || req.query.q || '').trim()
  if (!target) return res.status(400).json({ error: 'target required' })
  const { buildDorks, targetHost } = require('../services/search/osintOperators')
  res.json({ target: targetHost(target), dorks: buildDorks(target) })
})

/** Stream proxy for HLS (works from localhost when streams require Referer/CORS). Allowlist only. */
const STREAM_PROXY_ALLOWED_HOSTS = [
  'getaj.net',
  'live.france24.com',
  'france24.com',
  'live-hls-web-aje.getaj.net',
  'live-hls-apps-aje-fa.getaj.net',
  'live-hls-apps-aje-v3-fa.getaj.net',
]
function isStreamUrlAllowed(url) {
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false
    const host = u.hostname.toLowerCase()
    return STREAM_PROXY_ALLOWED_HOSTS.some((allowed) => host === allowed || host.endsWith('.' + allowed))
  } catch {
    return false
  }
}
function rewriteM3u8Playlist(body, baseUrl, proxyPath, referer) {
  const base = new URL(baseUrl)
  const lines = body.split(/\r?\n/)
  const out = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line || line.startsWith('#')) {
      out.push(line)
      continue
    }
    const segmentUrl = line.trim()
    if (!segmentUrl) { out.push(line); continue }
    let absolute
    try {
      absolute = new URL(segmentUrl, base).href
    } catch {
      out.push(line)
      continue
    }
    const proxySeg = `${proxyPath}?url=${encodeURIComponent(absolute)}${referer ? '&referer=' + encodeURIComponent(referer) : ''}`
    out.push(proxySeg)
  }
  return out.join('\n')
}

router.get('/stream/proxy', async (req, res) => {
  const rawUrl = (req.query.url || '').trim()
  const referer = (req.query.referer || '').trim() || undefined
  if (!rawUrl) return res.status(400).json({ error: 'url required' })
  let url
  try {
    url = decodeURIComponent(rawUrl)
  } catch {
    return res.status(400).json({ error: 'invalid url' })
  }
  if (!isStreamUrlAllowed(url)) return res.status(403).json({ error: 'URL not in stream allowlist' })
  try {
    const headers = { 'User-Agent': 'SuperMap/1.0' }
    if (referer) headers['Referer'] = referer
    const resp = await axios.get(url, {
      responseType: 'arraybuffer',
      timeout: 15000,
      headers,
      validateStatus: () => true,
      maxRedirects: 3,
      // A streaming host on the allowlist must not redirect the fetch inward.
      beforeRedirect: (options) => {
        const { isPrivateHost } = require('../services/urlSafety')
        if (isPrivateHost(options.hostname || options.host)) {
          const error = new Error('Redirect target is a private address')
          error.code = 'REDIRECT_BLOCKED'
          throw error
        }
      },
    })
    let data = resp.data
    const contentType = resp.headers?.['content-type'] || ''
    const isM3u8 = contentType.includes('mpegurl') || contentType.includes('m3u8') || url.includes('.m3u8')
    if (isM3u8 && Buffer.isBuffer(data)) {
      const text = data.toString('utf8')
      const baseUrl = url.replace(/\/[^/]*$/, '/')
      const proxyPath = `${req.protocol}://${req.get('host') || 'localhost'}${(req.originalUrl || '/api/stream/proxy').split('?')[0]}`
      const rewritten = rewriteM3u8Playlist(text, baseUrl, proxyPath, referer)
      data = Buffer.from(rewritten, 'utf8')
    }
    res.setHeader('Content-Type', contentType || 'application/vnd.apple.mpegurl')
    res.setHeader('Cache-Control', 'no-cache')
    res.status(resp.status).send(data)
  } catch (err) {
    console.warn('[API /stream/proxy]', err.message)
    res.status(502).json({ error: 'Stream proxy failed' })
  }
})

/** User config (X handles, subreddits). GET returns current; POST merges and saves. */
router.get('/config', (req, res) => {
  try {
    const cfg = userConfig.getConfig()
    const writeProtected = Boolean(String(process.env.CONFIG_WRITE_TOKEN || '').trim())
    res.json({ ...cfg, writeProtected, writesEnabled: writeProtected })
  } catch (err) {
    console.error('[API /config]', err.message)
    res.status(500).json({ error: 'Failed to read config' })
  }
})

function configWriteAuthorized(req) {
  const expected = String(process.env.CONFIG_WRITE_TOKEN || '').trim()
  // Secure default for a public API: refuse writes until a token is configured.
  if (!expected) return false
  const provided = String(
    req.get('x-config-token') ||
    req.get('x-config-write-token') ||
    (req.body && req.body.configWriteToken) ||
    '',
  ).trim()
  if (!provided || provided.length !== expected.length) return false
  try {
    return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected))
  } catch {
    return false
  }
}

router.post('/config', (req, res) => {
  try {
    if (!configWriteAuthorized(req)) {
      return res.status(403).json({
        error: 'Config writes require CONFIG_WRITE_TOKEN',
        hint: 'Set CONFIG_WRITE_TOKEN on the API (Render env). In Settings, paste the same token (browser-local only) before saving handles/subreddits.',
      })
    }
    const { osintXHandles, subreddits, stockTickers } = req.body || {}
    const updates = {}
    if (Array.isArray(osintXHandles)) updates.osintXHandles = osintXHandles
    if (Array.isArray(subreddits)) updates.subreddits = subreddits
    if (Array.isArray(stockTickers)) updates.stockTickers = stockTickers
    const updated = userConfig.setConfig(updates)
    res.json({ ...updated, writeProtected: true, writesEnabled: true })
  } catch (err) {
    console.error('[API POST /config]', err.message)
    res.status(500).json({ error: 'Failed to save config' })
  }
})

router.get('/clusters', (req, res) => {
  const lat = req.query.lat != null ? parseFloat(req.query.lat) : null
  const lon = req.query.lon != null ? parseFloat(req.query.lon) : null
  const radius = req.query.radius != null ? parseFloat(req.query.radius) : 100
  const radiusKm = req.query.radiusKm != null ? parseFloat(req.query.radiusKm) : 50
  const timeWindowMs = req.query.days != null ? parseInt(req.query.days, 10) * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000
  try {
    let events = getEventsForSearch({ limit: 500 })
    if (lat != null && lon != null && !Number.isNaN(lat) && !Number.isNaN(lon)) {
      const center = turf.point([lon, lat])
      events = events.filter((e) => {
        if (e.lat == null || e.lon == null) return false
        return turf.distance(center, turf.point([e.lon, e.lat]), { units: 'kilometers' }) <= radius
      })
    }
    const clusters = correlate(events, { radiusKm, timeWindowMs })
    res.json({ clusters, count: clusters.length })
  } catch (err) {
    console.error('[API /clusters]', err.message)
    res.status(500).json({ error: 'Failed to compute clusters' })
  }
})

/** Valid range/interval for Yahoo chart. interval chosen by range. */
const STOCK_RANGES = { '1d': '1h', '5d': '1d', '1mo': '1d', '3mo': '1d', '6mo': '1d', '1y': '1d', '2y': '1d' }
function normalizeStockRange(r) {
  const s = (r || '5d').toLowerCase()
  return STOCK_RANGES[s] ? s : '5d'
}

/** Format chart timestamps for display: time for 1d, short date for longer. */
function formatChartTimestamps(unixtimes, range) {
  if (!Array.isArray(unixtimes) || unixtimes.length === 0) return []
  const isIntraday = (range || '5d').toLowerCase() === '1d'
  return unixtimes.map((t) => {
    const d = new Date(t * 1000)
    return isIntraday
      ? d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })
      : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  })
}

/** Homepage widgets: stocks. Yahoo/CoinGecko → Finnhub → Alpha Vantage → demo.
 * Durable cache: 30m fresh, serve last-good up to 24h on upstream failure. ?refresh=1 bypasses fresh TTL. */
router.get('/stocks', async (req, res) => {
  setHomeCacheHeaders(res)
  let symbols = userConfig.getStockTickers()
  const querySymbols = (req.query.symbols || '').trim()
  if (querySymbols) {
    symbols = querySymbols.split(/[\s,]+/).filter(Boolean).map((s) => { const sym = s.trim(); return { symbol: sym, name: sym } })
  }
  if (!symbols.length) symbols = [{ symbol: 'SPY', name: 'S&P 500' }]
  const range = normalizeStockRange(req.query.range)
  const interval = STOCK_RANGES[range] || '1d'
  const cacheKey = 'stocks:' + range + ':' + symbols.map((s) => s.symbol).sort().join(',')
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true'
  if (!forceRefresh) {
    const fresh = apiResultCache.getFresh('stocks', cacheKey)
    if (fresh) {
      return res.json({
        ...fresh.value,
        _cached: true,
        _cacheAgeMs: fresh.ageMs,
        _cachedAt: new Date(fresh.fetchedAt).toISOString(),
      })
    }
    // Stale-while-revalidate: serve last-good immediately on cold open / TTL miss
    const stale = apiResultCache.getStale('stocks', cacheKey, STOCKS_STALE_SEC)
    if (stale?.value) {
      setImmediate(() => {
        // Fire-and-forget refresh via self-request would recurse; leave warmHome / next force.
      })
      return res.json({
        ...stale.value,
        _cached: true,
        _stale: true,
        _cacheAgeMs: stale.ageMs,
        _cachedAt: new Date(stale.fetchedAt).toISOString(),
      })
    }
  }

  const FINNHUB_KEY = (process.env.FINNHUB_API_KEY || '').trim()
  const ALPHA_KEY = (process.env.ALPHAVANTAGE_API_KEY || '').trim()
  const now = Date.now()
  const timestamps = []
  for (let i = 23; i >= 0; i--) {
    const d = new Date(now - i * 60 * 60 * 1000)
    timestamps.push(d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }))
  }

  const pushPayload = (payload, ttlSec = STOCKS_TTL_SEC) => {
    apiResultCache.set('stocks', cacheKey, payload, ttlSec)
    return res.json(payload)
  }

  const serveStaleOrContinue = () => {
    const stale = apiResultCache.getStale('stocks', cacheKey, STOCKS_STALE_SEC)
    if (!stale) return false
    res.json({
      ...stale.value,
      _cached: true,
      _stale: true,
      _cacheAgeMs: stale.ageMs,
      _cachedAt: new Date(stale.fetchedAt).toISOString(),
    })
    return true
  }

  // Keyless first: Yahoo Finance chart API + CoinGecko. No API keys, accurate data.
  const normalizeKeyless = (s) => {
    const raw = (s.symbol || '').toUpperCase().replace(/=F$/, '').trim()
    const name = (s.name || s.symbol || '').trim()
    const nameLower = name.toLowerCase()
    if (/^(CL|WTI|USO)$/.test(raw) || nameLower.includes('oil')) return { source: 'yahoo', symbol: 'USO', name: name || 'Oil (WTI)' }
    if (/^(GC|GLD)$/.test(raw) || nameLower.includes('gold')) return { source: 'yahoo', symbol: 'GLD', name: name || 'Gold' }
    if (/^(BTC|BTCUSD|BINANCE:BTCUSDT)$/.test(raw) || nameLower.includes('bitcoin')) return { source: 'coingecko', id: 'bitcoin', name: name || 'Bitcoin' }
    return { source: 'yahoo', symbol: raw || s.symbol, name: name || raw || s.symbol }
  }

  try {
    // Concurrent, not serial: the old await-in-a-loop held cold /api/stocks for ~37s,
    // and every visitor repeated the same upstream work. One shared fetch now.
    const keyless = await singleFlight(`stocks-keyless:${cacheKey}`, async () => {
      const keylessSymbols = symbols.slice(0, 5).map(normalizeKeyless)
      const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      const settled = await Promise.allSettled(keylessSymbols.map(async (n) => {
        if (n.source === 'yahoo') {
          const chartRes = await axios.get(
            `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(n.symbol)}?interval=${interval}&range=${range}`,
            { timeout: 8000, headers: { 'User-Agent': UA } }
          )
          const result = chartRes.data?.chart?.result?.[0]
          if (!result) return null
          const meta = result.meta
          const quote = result.indicators?.quote?.[0]
          const price = meta?.regularMarketPrice ?? meta?.chartPreviousClose ?? (Array.isArray(quote?.close) ? quote.close.filter((v) => v != null).pop() : null)
          const numPrice = price != null ? Number(price) : null
          const prevClose = meta?.previousClose ?? meta?.chartPreviousClose ?? null
          const numPrev = prevClose != null ? Number(prevClose) : null
          const closes = Array.isArray(quote?.close) ? quote.close.filter((v) => v != null) : []
          const pct = (numPrice != null && numPrev != null && numPrev !== 0)
            ? (((numPrice - numPrev) / numPrev) * 100).toFixed(2) + '%'
            : (numPrice != null ? '0.00%' : '—')
          return {
            current: { symbol: n.name, value: numPrice != null ? Number(numPrice).toFixed(2) : '—', change: pct },
            series: { name: n.name, values: closes.length ? closes : (numPrice != null ? [numPrice] : []) },
            timestamps: Array.isArray(result.timestamp) && result.timestamp.length
              ? formatChartTimestamps(result.timestamp, range)
              : null,
          }
        }

        const cgDays = { '1d': 1, '5d': 7, '1mo': 30, '3mo': 90, '6mo': 180, '1y': 365, '2y': 365 }[range] || 7
        const [priceRes, chartResCg] = await Promise.allSettled([
          axios.get(
            `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(n.id)}&vs_currencies=usd&include_24hr_change=true`,
            { timeout: 8000 }
          ),
          axios.get(
            `https://api.coingecko.com/api/v3/coins/${n.id}/market_chart?vs_currency=usd&days=${cgDays}`,
            { timeout: 6000 }
          ),
        ])
        const data = priceRes.status === 'fulfilled' ? priceRes.value.data?.[n.id] : null
        const price = data?.usd != null ? Number(data.usd) : null
        const change24 = data?.usd_24h_change != null ? Number(data.usd_24h_change) : null
        const pct = change24 != null
          ? (change24 >= 0 ? '+' : '') + change24.toFixed(2) + '%'
          : (price != null ? '0.00%' : '—')
        let sparkline = []
        let sparklineTimestamps = null
        const prices = chartResCg.status === 'fulfilled' ? chartResCg.value.data?.prices : null
        if (Array.isArray(prices) && prices.length > 0) {
          sparkline = prices.map((p) => p[1]).filter((v) => v != null)
          sparklineTimestamps = prices.map((p) => {
            const d = new Date(p[0])
            return range === '1d'
              ? d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })
              : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
          })
        }
        return {
          current: { symbol: n.name, value: price != null ? Number(price).toFixed(2) : '—', change: pct },
          series: { name: n.name, values: sparkline.length ? sparkline : (price != null ? [price] : []) },
          timestamps: sparklineTimestamps,
        }
      }))

      const current = []
      const series = []
      let chartTimestamps = null
      for (const item of settled) {
        if (item.status !== 'fulfilled' || !item.value) continue
        current.push(item.value.current)
        series.push(item.value.series)
        if (!chartTimestamps && item.value.timestamps) chartTimestamps = item.value.timestamps
      }
      if (current.length === 0) return null

      const want = chartTimestamps ? chartTimestamps.length : (range === '1d' ? 24 : 31)
      const padSeries = series.map((entry) => {
        const vals = entry.values
        if (vals.length >= want) return { ...entry, values: vals.slice(-want) }
        return { ...entry, values: [...Array(want - vals.length).fill(null), ...vals] }
      })
      const n = padSeries[0]?.values?.length || want
      const outTs = chartTimestamps && chartTimestamps.length >= n ? chartTimestamps.slice(-n) : (() => {
        const arr = []
        for (let i = 0; i < n; i++) {
          const d = new Date(now - (n - 1 - i) * (range === '1d' ? 60 * 60 * 1000 : 24 * 60 * 60 * 1000))
          arr.push(range === '1d'
            ? d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })
            : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }))
        }
        return arr
      })()
      return {
        timestamps: outTs,
        series: padSeries,
        current,
        updatedAt: new Date().toLocaleTimeString(undefined, { timeStyle: 'short' }),
      }
    })

    if (keyless) return pushPayload(keyless)
  } catch (err) {
    console.warn('[API /stocks] Keyless (Yahoo/CoinGecko) error:', err.message)
  }

  try {
    if (FINNHUB_KEY) {
      const series = []
      const current = []
      for (const s of symbols) {
        const candleRes = await axios.get(
          `https://finnhub.io/api/v1/stock/candle?symbol=${encodeURIComponent(s.symbol)}&resolution=60&from=${Math.floor((now - 24 * 60 * 60 * 1000) / 1000)}&to=${Math.floor(now / 1000)}&token=${FINNHUB_KEY}`,
          { timeout: 8000 }
        )
        const c = candleRes.data
        const values = Array.isArray(c?.c) ? c.c : []
        const v = values.length ? values[values.length - 1] : null
        const prev = values.length > 1 ? values[values.length - 2] : v
        const pct = (v != null && prev != null && prev !== 0) ? (((v - prev) / prev) * 100).toFixed(2) + '%' : (v != null ? '0.00%' : '—')
        series.push({ name: s.name || s.symbol, values: values.length ? values : Array(24).fill(null) })
        current.push({ symbol: s.name || s.symbol, value: v != null ? String(Number(v).toFixed(2)) : '—', change: pct })
      }
      return pushPayload({
        timestamps: timestamps.slice(-(series[0]?.values?.length || 24)),
        series,
        current,
        updatedAt: new Date().toLocaleTimeString(undefined, { timeStyle: 'short' }),
      })
    }
  } catch (err) {
    console.warn('[API /stocks] Finnhub error:', err.message)
  }

  if (ALPHA_KEY) {
    try {
      // Map user tickers to Alpha Vantage–supported symbols. GLOBAL_QUOTE only supports equities;
      // use ETF proxies for oil/gold and CRYPTO_INTRADAY for Bitcoin.
      const normalizeTicker = (s) => {
        const raw = (s.symbol || '').toUpperCase().replace(/=F$/, '').trim()
        const name = (s.name || s.symbol || '').trim()
        const nameLower = name.toLowerCase()
        if (/^(CL|WTI|USO)$/.test(raw) || nameLower.includes('oil')) {
          return { api: 'quote', symbol: 'USO', name: name || 'Oil (WTI)' }
        }
        if (/^(GC|GLD)$/.test(raw) || nameLower.includes('gold')) {
          return { api: 'quote', symbol: 'GLD', name: name || 'Gold' }
        }
        if (/^(BTC|BTCUSD|BINANCE:BTCUSDT)$/.test(raw) || nameLower.includes('bitcoin')) {
          return { api: 'crypto', symbol: 'BTC', name: name || 'Bitcoin' }
        }
        return { api: 'quote', symbol: raw || s.symbol, name: name || raw || s.symbol }
      }

      const current = []
      const series = []
      const normalized = symbols.slice(0, 5).map(normalizeTicker)

      const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
      for (let i = 0; i < normalized.length; i++) {
        if (i > 0) await delay(350)
        const n = normalized[i]
        const displayName = n.name

        if (n.api === 'crypto') {
          const cryptoRes = await axios.get(
            `https://www.alphavantage.co/query?function=CRYPTO_INTRADAY&symbol=${n.symbol}&market=USD&interval=5min&apikey=${ALPHA_KEY}`,
            { timeout: 10000 }
          )
          const tsKey = Object.keys(cryptoRes.data || {}).find((k) => k.toLowerCase().includes('time series'))
          const timeSeries = tsKey ? cryptoRes.data[tsKey] : null
          const entries = timeSeries && typeof timeSeries === 'object'
            ? Object.entries(timeSeries)
              .sort((a, b) => new Date(a[0]) - new Date(b[0]))
              .slice(-24)
            : []
          const values = entries.map(([, v]) => (v && v['4. close'] != null) ? Number(v['4. close']) : null)
          const last = values.length ? values[values.length - 1] : null
          const prev = values.length > 1 ? values[values.length - 2] : last
          const pct = (last != null && prev != null && prev !== 0)
            ? (((last - prev) / prev) * 100).toFixed(2) + '%'
            : (last != null ? '0.00%' : '—')
          current.push({
            symbol: displayName,
            value: last != null ? Number(last).toFixed(2) : '—',
            change: pct,
          })
          series.push({
            name: displayName,
            values: values.length ? values : Array(24).fill(null),
          })
          continue
        }

        const q = await axios.get(
          `https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol=${encodeURIComponent(n.symbol)}&apikey=${ALPHA_KEY}`,
          { timeout: 8000 }
        )
        const quote = q.data?.['Global Quote']
        const price = quote?.['05. price'] != null ? Number(quote['05. price']) : null
        const change = quote?.['09. change'] != null ? Number(quote['09. change']) : null
        const pct = quote?.['10. change percent'] != null ? String(quote['10. change percent']).replace('%', '').trim() + '%' : (price != null ? '0.00%' : '—')
        current.push({
          symbol: displayName,
          value: price != null ? price.toFixed(2) : '—',
          change: pct,
        })
        const base = price != null ? price : 0
        const vals = []
        for (let j = 0; j < 24; j++) vals.push(base + (j - 12) * (change != null ? change / 12 : 0))
        series.push({ name: displayName, values: vals })
      }

      if (current.length > 0) {
        return pushPayload({
          timestamps,
          series,
          current,
          updatedAt: new Date().toLocaleTimeString(undefined, { timeStyle: 'short' }),
        })
      }
    } catch (err) {
      console.warn('[API /stocks] Alpha Vantage error:', err.message)
    }
  }

  // Prefer last-good quotes over demo when all upstreams fail.
  if (serveStaleOrContinue()) return

  const daySeed = Math.floor(now / (24 * 60 * 60 * 1000))
  const seeded = (i, j) => {
    const x = Math.sin(daySeed * 1000 + i * 7 + j * 13) * 10000
    return x - Math.floor(x)
  }
  const demoValues = (base, drift, symbolIndex) => {
    const out = []
    let v = base
    for (let j = 0; j < 24; j++) {
      v = v + (seeded(symbolIndex, j) - 0.48) * drift
      out.push(Number(v.toFixed(2)))
    }
    return out
  }
  const bases = [580, 72, 2650, 97500]
  const drifts = [4, 0.8, 6, 800]
  const series = symbols.slice(0, 8).map((s, i) => {
    const b = bases[i % bases.length]
    const d = drifts[i % drifts.length]
    return { name: s.name || s.symbol, values: demoValues(b, d, i) }
  })
  const current = series.map((s) => {
    const vals = s.values
    const v = vals[vals.length - 1]
    const prev = vals[vals.length - 2]
    const pct = (v != null && prev != null && prev !== 0) ? (((v - prev) / prev) * 100).toFixed(2) + '%' : (v != null ? '0.00%' : '—')
    return { symbol: s.name, value: v != null ? Number(v).toFixed(2) : '—', change: pct }
  })
  pushPayload({
    timestamps,
    series,
    current,
    updatedAt: new Date().toLocaleTimeString(undefined, { timeStyle: 'short' }),
  }, 120)
})

const NAV_JUNK = /^(posts\s*navigation|more|report|next|previous|menu|home|search)$/i
function isOutageJunk(title) {
  if (!title || title.length < 4) return true
  const t = title.trim()
  if (NAV_JUNK.test(t)) return true
  if (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(t)) return true
  return false
}

/** Internet outage events. Cache 15 min. Tries NetBlocks; filters nav junk; fallback to DownDetector-style placeholder. */
router.get('/netblocks', async (req, res) => {
  const cacheKey = 'netblocks'
  const cached = netblocksCache.get(cacheKey)
  if (cached) return res.json({ ...cached, _cached: true })

  const events = []
  try {
    const reportRes = await axios.get('https://netblocks.org/reports/', { timeout: 10000, headers: { 'User-Agent': 'SuperMap/1.0' } })
    const html = reportRes.data && typeof reportRes.data === 'string' ? reportRes.data : ''
    let idx = 0
    for (const m of html.matchAll(/<article[\s\S]*?<h[23][^>]*>([\s\S]*?)<\/h[\d]>[\s\S]*?<time[^>]*>([^<]*)<\/time>/gi)) {
      const title = (m[1] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
      const time = (m[2] || '').trim().slice(0, 30)
      if (isOutageJunk(title)) continue
      events.push({ id: `nb-${idx++}`, country: title || 'Outage report', status: 'Outage', time: time || new Date().toLocaleDateString() })
    }
    const fromH2 = html.match(/<h2[^>]*>([^<]+)<\/h2>/gi)
    if (events.length === 0 && fromH2) {
      fromH2.slice(0, 8).forEach((t, i) => {
        const title = t.replace(/<[^>]+>/g, '').trim().slice(0, 60)
        if (!isOutageJunk(title)) events.push({ id: `nb-h2-${i}`, country: title, status: 'Report', time: new Date().toLocaleDateString() })
      })
    }
  } catch (err) {
    console.warn('[API /netblocks] fetch error:', err.message)
  }

  if (events.length === 0) {
    events.push(
      { id: 'nb-1', country: 'No structured outages', status: '—', time: new Date().toLocaleTimeString(undefined, { timeStyle: 'short' }) },
      { id: 'nb-2', country: 'Check netblocks.org/reports', status: 'Source', time: '' },
    )
  }

  const payload = {
    events: events.slice(0, 10),
    updatedAt: new Date().toLocaleTimeString(undefined, { timeStyle: 'short' }),
  }
  netblocksCache.set(cacheKey, payload)
  res.json(payload)
})

/** NASA space: EONET (global hazards), NASA News, optional APOD.
 * Durable cache: 6h fresh / 48h stale. Partial payloads on upstream failure. */
router.get('/space', async (req, res) => {
  setHomeCacheHeaders(res)
  const cacheKey = 'space'
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true'
  if (!forceRefresh) {
    const fresh = apiResultCache.getFresh('space', cacheKey)
    if (fresh) {
      return res.json({
        ...fresh.value,
        _cached: true,
        _cacheAgeMs: fresh.ageMs,
        _cachedAt: new Date(fresh.fetchedAt).toISOString(),
      })
    }
    const stale = apiResultCache.getStale('space', cacheKey, SPACE_STALE_SEC)
    if (stale?.value) {
      return res.json({
        ...stale.value,
        _cached: true,
        _stale: true,
        _cacheAgeMs: stale.ageMs,
        _cachedAt: new Date(stale.fetchedAt).toISOString(),
      })
    }
  }

  const NASA_KEY = (process.env.NASA_API_KEY || '').trim() || 'DEMO_KEY'
  if (NASA_KEY === 'DEMO_KEY') {
    warnSpaceOnce('demo-key', 'APOD using DEMO_KEY (rate-limited). Set NASA_API_KEY for production.')
  }
  const out = { updatedAt: new Date().toLocaleTimeString(undefined, { timeStyle: 'short' }) }

  const prescribedFire = /prescribed\s*fire|rx\s*pcs|controlled\s*burn/i
  try {
    const eonetRes = await axios.get('https://eonet.gsfc.nasa.gov/api/v3/events?limit=20&status=open', { timeout: 10000 })
    const events = eonetRes.data?.events
    if (Array.isArray(events) && events.length > 0) {
      out.eonet = events
        .filter((e) => !prescribedFire.test(e.title || '') && !prescribedFire.test((e.categories?.[0]?.title || '')))
        .slice(0, 8)
        .map((e) => ({
          id: e.id,
          title: e.title || 'Event',
          category: e.categories?.[0]?.title || 'Natural',
          date: e.geometry?.[0]?.date || e.lastDate,
          closed: e.closed || null,
        }))
    }
  } catch (e) {
    warnSpaceOnce('eonet', `EONET error: ${spaceErrorMessage(e, 'EONET request failed')}`)
  }

  try {
    const parser = new Parser({ timeout: 8000 })
    const feed = await parser.parseURL('https://www.nasa.gov/rss/dyn/breaking_news.rss')
    if (feed?.items?.length) {
      out.nasaNews = feed.items.slice(0, 5).map((i) => ({
        title: (i.title || '').trim().slice(0, 120),
        link: i.link || i.guid || '',
      })).filter((i) => i.title)
    }
  } catch (e) {
    warnSpaceOnce('nasa-news', `NASA News RSS error: ${spaceErrorMessage(e, 'NASA News RSS request failed')}`)
  }

  const now = Date.now()
  if (now < spaceApodBackoffUntil && spaceApodLastGood) {
    out.apod = spaceApodLastGood
  } else {
    try {
      const apodRes = await axios.get(`https://api.nasa.gov/planetary/apod?api_key=${encodeURIComponent(NASA_KEY)}`, { timeout: 8000 })
      if (apodRes.data && apodRes.data.url) {
        out.apod = { url: apodRes.data.url, title: apodRes.data.title || 'Image of the Day' }
        spaceApodLastGood = out.apod
        spaceApodBackoffUntil = 0
      }
    } catch (e) {
      const status = e?.response?.status
      const hint = NASA_KEY === 'DEMO_KEY' ? ' (DEMO_KEY; set NASA_API_KEY)' : ''
      warnSpaceOnce('apod', `APOD error: ${spaceErrorMessage(e, 'APOD request failed')}${hint}`)
      if (status === 429 || status === 403) {
        spaceApodBackoffUntil = now + SPACE_APOD_BACKOFF_MS
      }
      // Degrade: reuse last-good APOD when present; otherwise omit (do not fail /space).
      if (spaceApodLastGood) out.apod = spaceApodLastGood
    }
  }

  // If every upstream failed and we have nothing useful, serve durable stale.
  if (!out.eonet && !out.nasaNews && !out.apod) {
    const stale = apiResultCache.getStale('space', cacheKey, SPACE_STALE_SEC)
    if (stale) {
      return res.json({
        ...stale.value,
        _cached: true,
        _stale: true,
        _cacheAgeMs: stale.ageMs,
        _cachedAt: new Date(stale.fetchedAt).toISOString(),
      })
    }
  }

  apiResultCache.set('space', cacheKey, out, SPACE_TTL_SEC)
  res.json(out)
})

/** NIFC WFIGS: enrich wildfire with acres, containment %, discovery date. GET /api/wildfire-detail?name=Yellow&state=Texas */
const NIFC_WFIGS_QUERY = 'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Interagency_Perimeters_Current/FeatureServer/0/query'
const STATE_NAME_TO_ABBR = {
  Alabama: 'AL', Alaska: 'AK', Arizona: 'AZ', Arkansas: 'AR', California: 'CA', Colorado: 'CO', Connecticut: 'CT',
  Delaware: 'DE', 'District of Columbia': 'DC', Florida: 'FL', Georgia: 'GA', Hawaii: 'HI', Idaho: 'ID',
  Illinois: 'IL', Indiana: 'IN', Iowa: 'IA', Kansas: 'KS', Kentucky: 'KY', Louisiana: 'LA', Maine: 'ME',
  Maryland: 'MD', Massachusetts: 'MA', Michigan: 'MI', Minnesota: 'MN', Mississippi: 'MS', Missouri: 'MO',
  Montana: 'MT', Nebraska: 'NE', Nevada: 'NV', 'New Hampshire': 'NH', 'New Jersey': 'NJ', 'New Mexico': 'NM',
  'New York': 'NY', 'North Carolina': 'NC', 'North Dakota': 'ND', Ohio: 'OH', Oklahoma: 'OK', Oregon: 'OR',
  Pennsylvania: 'PA', 'Rhode Island': 'RI', 'South Carolina': 'SC', 'South Dakota': 'SD', Tennessee: 'TN',
  Texas: 'TX', Utah: 'UT', Vermont: 'VT', Virginia: 'VA', Washington: 'WA', 'West Virginia': 'WV', Wisconsin: 'WI', Wyoming: 'WY',
}
router.get('/wildfire-detail', async (req, res) => {
  const nameRaw = (req.query.name || req.query.q || '').trim().replace(/,.*$/, '').slice(0, 40)
  const stateRaw = (req.query.state || '').trim()
  const stateAbbr = stateRaw.length === 2 ? stateRaw.toUpperCase() : (STATE_NAME_TO_ABBR[stateRaw] || stateRaw.slice(0, 2).toUpperCase())
  if (!nameRaw) return res.json({ ok: false, nifc: null })

  const esc = (s) => String(s).replace(/'/g, "''").slice(0, 50)
  const outFields = 'poly_IncidentName,attr_IncidentName,poly_GISAcres,attr_IncidentSize,attr_CalculatedAcres,attr_FinalAcres,attr_PercentContained,attr_FireDiscoveryDateTime,attr_POOState,attr_IncidentShortDescription'

  async function queryNIFC(name, useState) {
    let where = "poly_FeatureAccess = 'Public' AND poly_FeatureStatus = 'Approved' AND poly_IsVisible = 'Yes' AND poly_DeleteThis = 'No'"
    if (name) where += ` AND (poly_IncidentName LIKE '%${esc(name)}%' OR attr_IncidentName LIKE '%${esc(name)}%')`
    if (useState && stateAbbr && stateAbbr.length === 2) where += ` AND (attr_POOState = '${esc(stateAbbr)}' OR attr_POOState = ' ${esc(stateAbbr)}')`
    const resp = await axios.get(NIFC_WFIGS_QUERY, {
      timeout: 12000,
      params: { where, outFields, returnGeometry: false, resultRecordCount: 5, orderByFields: 'attr_IncidentSize DESC', f: 'json' },
    })
    return resp.data?.features || []
  }

  try {
    const nameVariants = [nameRaw]
    const firstWord = nameRaw.split(/\s+/)[0]
    if (firstWord && firstWord !== nameRaw) nameVariants.push(firstWord)

    let features = []
    for (const name of nameVariants) {
      if (!name) continue
      features = await queryNIFC(name, true)
      if (features.length > 0) break
      if (stateAbbr) {
        features = await queryNIFC(name, false)
        if (features.length > 0) break
      }
    }

    const attrs = features[0]?.attributes
    if (!attrs) return res.json({ ok: true, nifc: null })

    const acres = attrs.poly_GISAcres ?? attrs.attr_IncidentSize ?? attrs.attr_CalculatedAcres ?? attrs.attr_FinalAcres
    const discovery = attrs.attr_FireDiscoveryDateTime ? new Date(attrs.attr_FireDiscoveryDateTime).toISOString() : null
    res.json({
      ok: true,
      nifc: {
        incidentName: attrs.poly_IncidentName || attrs.attr_IncidentName,
        acres: acres != null ? Math.round(Number(acres)) : null,
        percentContained: attrs.attr_PercentContained != null ? Math.round(Number(attrs.attr_PercentContained)) : null,
        discoveryDate: discovery,
        state: attrs.attr_POOState ? String(attrs.attr_POOState).trim() : null,
        description: attrs.attr_IncidentShortDescription ? String(attrs.attr_IncidentShortDescription).slice(0, 300) : null,
      },
    })
  } catch (e) {
    console.warn('[API /wildfire-detail] NIFC error:', e.message)
    res.json({ ok: false, nifc: null })
  }
})

const gasPricesService = require('../services/gasPrices')

router.get('/gas-prices/states', (_req, res) => {
  setHomeCacheHeaders(res)
  res.json(gasPricesService.US_GAS_STATES)
})

/**
 * US gas prices from EIA weekly retail (HTML, no key) or EIA API if EIA_API_KEY is set.
 * Failures return gasUnavailable — never a fabricated national average.
 */
router.get('/gas-prices', async (req, res) => {
  setHomeCacheHeaders(res)
  const stateCode = (req.query.state || '').trim().toUpperCase().slice(0, 2)
  const zip = (req.query.zip || '').trim().slice(0, 10)
  const force = String(req.query.refresh || '') === '1'
  const cacheKey = stateCode ? `gas-prices:${stateCode}` : zip ? `gas-prices:zip:${zip}` : 'gas-prices'

  const isGoodGasPayload = (cached) =>
    cached
    && cached.ok
    && !cached.gasUnavailable
    && (
      cached.national != null
      || cached.states?.length
      || cached.diesel?.national != null
      || cached.diesel?.states?.length
      || cached.gasoline?.national != null
    )

  if (!force) {
    const fresh = apiResultCache.getFresh('gas-prices', cacheKey)
    // Only serve successful live payloads from cache — never cache misses / unavailable
    if (fresh && isGoodGasPayload(fresh.value)) {
      return res.json({
        ...fresh.value,
        _cached: true,
        _cacheAgeMs: fresh.ageMs,
        _cachedAt: new Date(fresh.fetchedAt).toISOString(),
      })
    }
    // Stale-while-revalidate: last-good immediately (do not wait on EIA for cold open)
    const stale = apiResultCache.getStale('gas-prices', cacheKey, GAS_STALE_SEC)
    if (stale && isGoodGasPayload(stale.value)) {
      return res.json({
        ...stale.value,
        _cached: true,
        _stale: true,
        _cacheAgeMs: stale.ageMs,
        _cachedAt: new Date(stale.fetchedAt).toISOString(),
      })
    }
  }

  // A failed EIA scrape must not be retried by every visitor: 60s of backoff.
  const failure = gasFailure.get(cacheKey)
  if (failure && failure.until > Date.now()) {
    return res.json({ ...failure.payload, _cached: true, _backoff: true })
  }

  try {
    // One shared upstream fetch: a cold cache plus N visitors used to mean N scrapes.
    const payload = await singleFlight(`gas-prices:${cacheKey}`, () =>
      gasPricesService.getGasPrices({ stateCode, zip }))
    if (isGoodGasPayload(payload)) {
      gasFailure.delete(cacheKey)
      apiResultCache.set('gas-prices', cacheKey, payload, GAS_TTL_SEC)
    } else {
      gasFailure.set(cacheKey, { payload, until: Date.now() + GAS_FAILURE_BACKOFF_MS })
    }
    res.json(payload)
  } catch (err) {
    console.error('[API /gas-prices]', err.message)
    const stale = apiResultCache.getStale('gas-prices', cacheKey, GAS_STALE_SEC)
    if (stale && isGoodGasPayload(stale.value)) {
      return res.json({
        ...stale.value,
        _cached: true,
        _stale: true,
        _cacheAgeMs: stale.ageMs,
        _cachedAt: new Date(stale.fetchedAt).toISOString(),
      })
    }
    res.status(503).json(gasPricesService.unavailable(
      'Gas price service error',
      err.message,
    ))
  }
})

/** Conflict / intel metrics from ingested events (last 24h). Chart by event type (primary); optional by region. Cache 10 min. */
router.get('/conflict-metrics', (req, res) => {
  const cacheKey = 'conflict-metrics'
  const cached = conflictMetricsCache.get(cacheKey)
  if (cached) return res.json({ ...cached, _cached: true })

  try {
    const since = Date.now() - 24 * 60 * 60 * 1000
    const rows = getEventsWithAnyTagInTimeRange(
      ['geopolitics', 'war', 'conflict', 'military', 'osint', 'intelligence', 'security', 'cyber'],
      since,
      500
    )
    if (rows.length === 0) {
      const any = getEvents(200, since, null, null, null)
      rows.push(...any)
    }

    const byType = {}
    const byCountry = {}
    for (const r of rows) {
      const type = (r.type || 'event').trim() || 'event'
      byType[type] = (byType[type] || 0) + 1
      let raw = {}
      try {
        raw = r.raw_data ? (typeof r.raw_data === 'string' ? JSON.parse(r.raw_data) : r.raw_data) : {}
      } catch (_) {}
      const country = (raw.countryCode || raw.country || 'Unspecified').toString().trim() || 'Unspecified'
      byCountry[country] = (byCountry[country] || 0) + 1
    }

    const byTypeList = Object.entries(byType)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([type, count]) => ({ type, count }))

    const byRegion = Object.entries(byCountry)
      .filter(([name]) => name.toLowerCase() !== 'unknown' && name.toLowerCase() !== 'unspecified')
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([region, count]) => ({ region, count }))

    const cyber = rows.filter((r) => (r.type || '').toLowerCase().includes('cyber') || (r.title || '').toLowerCase().includes('cyber')).length
    const military = rows.filter((r) => (r.type || '').toLowerCase().includes('military') || (r.title || '').toLowerCase().includes('military')).length

    const headlines = rows
      .slice(0, 5)
      .map((r) => (r.title || '').trim().slice(0, 80))
      .filter(Boolean)

    const payload = {
      totals: { events: rows.length, cyber, military },
      byType: byTypeList.length ? byTypeList : null,
      byRegion: byRegion.length ? byRegion : null,
      headlines: headlines.length ? headlines : null,
      updatedAt: new Date().toLocaleTimeString(undefined, { timeStyle: 'short' }),
    }
    conflictMetricsCache.set(cacheKey, payload)
    res.json(payload)
  } catch (err) {
    console.error('[API /conflict-metrics]', err.message)
    res.status(500).json({
      error: err.message,
      totals: { events: 0 },
      updatedAt: new Date().toLocaleTimeString(undefined, { timeStyle: 'short' }),
    })
  }
})

/** Durable API-result cache stats (stocks / gas / space namespaces). */
router.get('/cache/stats', (_req, res) => {
  res.json({
    ok: true,
    ttlPresetsSec: apiResultCache.TTL,
    wired: {
      stocks: { freshSec: STOCKS_TTL_SEC, staleSec: STOCKS_STALE_SEC },
      'gas-prices': { freshSec: GAS_TTL_SEC, staleSec: GAS_STALE_SEC },
      space: { freshSec: SPACE_TTL_SEC, staleSec: SPACE_STALE_SEC },
    },
    ...apiResultCache.stats(),
  })
})

/**
 * POST /api/ask
 * Site-wide ThielBot. Optional from the omnibar switch.
 * Body: { question }
 */
/** A reader’s suggested score for one news item or X post. */
router.post('/threat-score-report', (req, res) => {
  try {
    const { addScoreReport } = require('../services/scoreLedger')
    const saved = addScoreReport(req.body || {})
    res.json({ ok: true, at: saved.at })
  } catch (err) {
    if (err.code === 'BAD_REQUEST') return res.status(400).json({ error: err.message })
    console.error('[API /threat-score-report]', err.message)
    res.status(500).json({ error: 'Could not save that report' })
  }
})

router.post('/ask', async (req, res) => {
  try {
    const siteAsk = require('../services/siteAsk')
    const thielbot = require('../services/thielbot')
    // A question is a sentence, not a document: the cap keeps one LLM call cheap.
    const question = String(req.body?.question ?? req.body?.q ?? '').trim().slice(0, 500)
    if (!question) return res.status(400).json({ error: 'Ask a question first.' })
    // Omnibar Ask uses the same ThielBot service as every other door. The
    // page jumps it offered before stay here, matched plainly with no model.
    const [result, pages] = await Promise.all([
      thielbot.ask(question),
      Promise.resolve(siteAsk.matchingPages ? siteAsk.matchingPages(question) : []),
    ])
    return res.json({
      data: {
        answer: result.answer,
        provider: result.provider,
        personal: Boolean(result.personal),
        hits: [],
        pages,
        matched: { viewId: null, crimeCitySlug: null, crimeAbbr: null },
      },
    })
  } catch (err) {
    if (err.code === 'BAD_REQUEST') return res.status(400).json({ error: err.message })
    console.error('[API /ask]', err.message)
    return res.status(500).json({ error: err.message || 'Ask failed' })
  }
})

module.exports = router
module.exports.invalidateHomeBootstrapCache = function invalidateHomeBootstrapCache() {
  try {
    homeBootstrapCache.del('home')
  } catch (_) { /* ignore */ }
}
module.exports.rebuildThreatSummaryBackground = rebuildThreatSummaryBackground
module.exports.persistThreatSummaryIfGood = persistThreatSummaryIfGood
module.exports.loadHomeLastGood = loadHomeLastGood
module.exports.persistHomeLastGood = persistHomeLastGood

/** Boot: load disk last-good into memory so first /api/home is instant. */
module.exports.seedHomeCachesOnBoot = function seedHomeCachesOnBoot() {
  try {
    const persisted = readPersistedThreatSummary()
    if (persisted && isGoodThreatSummary(persisted)) {
      threatSummaryCache.set('threat-summary', persisted)
    }
  } catch (_) { /* optional */ }
  try {
    newsService.getNewsCached()
  } catch (_) { /* optional */ }
  try {
    const disk = loadHomeLastGood()
    if (disk) {
      homeBootstrapCache.set('home', disk)
      console.log('[boot] home last-good seeded into memory')
      return disk
    }
    const pieces = assembleHomeFromCaches()
    if (payloadHasContent(pieces)) {
      homeBootstrapCache.set('home', pieces)
      persistHomeLastGood(pieces)
      console.log('[boot] home seeded from piece caches')
      return pieces
    }
  } catch (e) {
    console.warn('[boot] home seed:', e.message)
  }
  return null
}
