/**
 * Flock / ALPR cameras from the DeFlock FlockHopper dataset.
 *
 * The dataset is one ~1.4 MB gzipped JSON file of about 62,000 US cameras.
 * It is fetched once, kept in memory for six hours, and filtered or clustered
 * here so a phone asks only for the box it is looking at.
 *
 * Attribution: DeFlock / FlockHopper (OpenStreetMap contributors).
 */
const https = require('https')
const zlib = require('zlib')

const FLOCK_CAMERA_URLS = [
  'https://raw.githubusercontent.com/FoggedLens/deflockhopper_maps/master/public/cameras-us.json.gz',
  'https://cdn.jsdelivr.net/gh/FoggedLens/deflockhopper_maps@master/public/cameras-us.json.gz',
]
const SOURCE = 'DeFlock / FlockHopper'
const ATTRIBUTION = 'DeFlock / FlockHopper (OpenStreetMap contributors)'
const TTL_MS = 6 * 60 * 60 * 1000
const FETCH_TIMEOUT_MS = 25000
const MAX_BYTES = 16 * 1024 * 1024
const CLUSTER_UNDER_ZOOM = 15
const MAX_CLUSTERS = 2500
const DEFAULT_LIMIT = 2000
const MAX_LIMIT = 6000

let cache = { rows: [], fetchedAt: 0, source: '' }
let inflight = null

function textOf(value, max = 120) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max)
}

function numOf(value) {
  if (value == null || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function round(value, places = 5) {
  const factor = 10 ** places
  return Math.round(value * factor) / factor
}

/** Follow redirects and read at most MAX_BYTES from the response. */
function fetchBuffer(url, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: {
        'User-Agent': 'GoodPalantir/1.0 (Flock camera map)',
        Accept: 'application/gzip, application/octet-stream, */*',
      },
      timeout: FETCH_TIMEOUT_MS,
    }, (res) => {
      const status = Number(res.statusCode || 0)
      if (status >= 300 && status < 400 && res.headers.location && redirectsLeft > 0) {
        res.resume()
        const next = new URL(res.headers.location, url).toString()
        resolve(fetchBuffer(next, redirectsLeft - 1))
        return
      }
      if (status !== 200) {
        res.resume()
        reject(new Error(`Flock data answered ${status}`))
        return
      }
      const chunks = []
      let size = 0
      res.on('data', (chunk) => {
        size += chunk.length
        if (size > MAX_BYTES) {
          req.destroy(new Error('Flock data is too large'))
          return
        }
        chunks.push(chunk)
      })
      res.on('end', () => resolve(Buffer.concat(chunks)))
      res.on('error', reject)
    })
    req.on('timeout', () => req.destroy(new Error('Flock data timed out')))
    req.on('error', reject)
  })
}

function normalizeRow(row) {
  const lat = numOf(row?.lat)
  const lon = numOf(row?.lon)
  if (lat == null || lon == null) return null
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null
  const osmId = textOf(row?.osmId, 40)
  const osmType = textOf(row?.osmType, 16) || 'node'
  const direction = numOf(row?.direction)
  return {
    id: osmId ? `${osmType}/${osmId}` : `cam/${lat.toFixed(5)}/${lon.toFixed(5)}`,
    osmId,
    osmType,
    lat: round(lat, 7),
    lon: round(lon, 7),
    operator: textOf(row?.operator, 120),
    brand: textOf(row?.brand, 80),
    direction: direction == null ? null : Math.round(direction),
    directionCardinal: textOf(row?.directionCardinal, 12),
    surveillanceZone: textOf(row?.surveillanceZone, 24),
    mountType: textOf(row?.mountType, 24),
  }
}

function parseCameraData(buffer) {
  let parsed
  try {
    parsed = JSON.parse(zlib.gunzipSync(buffer).toString('utf8'))
  } catch {
    // A mirror may already have decompressed the file.
    parsed = JSON.parse(buffer.toString('utf8'))
  }
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.cameras)
      ? parsed.cameras
      : Array.isArray(parsed?.features)
        ? parsed.features.map((feature) => ({
          ...(feature?.properties || {}),
          lat: feature?.geometry?.coordinates?.[1],
          lon: feature?.geometry?.coordinates?.[0],
        }))
        : []
  return list.map(normalizeRow).filter(Boolean)
}

/** Load the dataset, keeping the last good rows when a refresh fails. */
async function loadFlockCameras({ force = false } = {}) {
  const fresh = cache.rows.length > 0 && Date.now() - cache.fetchedAt < TTL_MS
  if (fresh && !force) return cache
  if (inflight) return inflight
  inflight = (async () => {
    let lastError = null
    for (const url of FLOCK_CAMERA_URLS) {
      try {
        const buffer = await fetchBuffer(url)
        const rows = parseCameraData(buffer)
        if (!rows.length) throw new Error('Flock data had no cameras')
        cache = { rows, fetchedAt: Date.now(), source: url }
        return cache
      } catch (err) {
        lastError = err
      }
    }
    if (cache.rows.length) return cache
    throw lastError || new Error('Flock data is not available.')
  })()
  try {
    return await inflight
  } finally {
    inflight = null
  }
}

function topValues(counts, count) {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, count)
    .map(([value]) => value)
}

function spreadRows(rows, limit) {
  if (rows.length <= limit) return rows
  const sorted = rows.slice().sort((a, b) => a.lat - b.lat || a.lon - b.lon || String(a.id).localeCompare(String(b.id)))
  const step = sorted.length / limit
  const out = []
  for (let i = 0; i < limit; i += 1) out.push(sorted[Math.floor(i * step)])
  return out
}

function clustersFor(rows, zoom) {
  const lonCell = 78.75 / (2 ** zoom)
  const found = new Map()
  for (const row of rows) {
    const cosLat = Math.max(0.15, Math.cos((row.lat * Math.PI) / 180))
    const latCell = Math.max(0.0005, lonCell * cosLat)
    const x = Math.floor(row.lon / lonCell)
    const y = Math.floor(row.lat / latCell)
    const key = `${x}:${y}`
    let cluster = found.get(key)
    if (!cluster) {
      cluster = {
        id: `c:${zoom}:${key}`,
        lat: 0,
        lon: 0,
        count: 0,
        brands: new Map(),
        operators: new Map(),
      }
      found.set(key, cluster)
    }
    cluster.lat += row.lat
    cluster.lon += row.lon
    cluster.count += 1
    if (row.brand) cluster.brands.set(row.brand, (cluster.brands.get(row.brand) || 0) + 1)
    if (row.operator) cluster.operators.set(row.operator, (cluster.operators.get(row.operator) || 0) + 1)
  }
  let clusters = [...found.values()].map((cluster) => ({
    id: cluster.id,
    lat: round(cluster.lat / cluster.count, 5),
    lon: round(cluster.lon / cluster.count, 5),
    count: cluster.count,
    brands: topValues(cluster.brands, 3),
    operators: topValues(cluster.operators, 2),
  }))
  clusters.sort((a, b) => b.count - a.count || a.id.localeCompare(b.id))
  let truncated = false
  if (clusters.length > MAX_CLUSTERS) {
    clusters = clusters.slice(0, MAX_CLUSTERS)
    truncated = true
  }
  return { clusters, truncated }
}

function clampNumber(value, min, max, fallback) {
  const number = numOf(value)
  if (number == null) return fallback
  return Math.min(max, Math.max(min, number))
}

/**
 * Cameras or clusters inside a box.
 *
 * Under zoom 15 the box is grouped into screen-sized clusters; at zoom 15 and
 * above individual cameras come back, thinned across the box when over limit.
 */
async function flockCamerasInBox({ minLat, maxLat, minLon, maxLon, zoom, limit }) {
  const cacheHit = cache.rows.length > 0 && Date.now() - cache.fetchedAt < TTL_MS
  const loaded = await loadFlockCameras()
  const rows = loaded.rows
  const south = clampNumber(minLat, -90, 90, -90)
  const north = clampNumber(maxLat, -90, 90, 90)
  const west = clampNumber(minLon, -180, 180, -180)
  const east = clampNumber(maxLon, -180, 180, 180)
  const z = Math.round(clampNumber(zoom, 0, 20, 8))
  const lim = Math.round(clampNumber(limit, 1, MAX_LIMIT, DEFAULT_LIMIT))
  const matched = rows.filter((row) => (
    row.lat >= Math.min(south, north)
    && row.lat <= Math.max(south, north)
    && row.lon >= Math.min(west, east)
    && row.lon <= Math.max(west, east)
  ))
  const clustered = z < CLUSTER_UNDER_ZOOM
  let cameras = []
  let clusters = []
  let truncated = false
  if (clustered) {
    const result = clustersFor(matched, z)
    clusters = result.clusters
    truncated = result.truncated
  } else {
    cameras = matched.length > lim ? spreadRows(matched, lim) : matched
    truncated = matched.length > cameras.length
  }
  return {
    cacheHit,
    total: rows.length,
    matched: matched.length,
    returned: clustered ? clusters.length : cameras.length,
    clustered,
    zoom: z,
    cameras,
    clusters,
    truncated,
    source: SOURCE,
    attribution: ATTRIBUTION,
    updatedAt: new Date(loaded.fetchedAt).toISOString(),
  }
}

async function getFlockStatus() {
  const cacheHit = cache.rows.length > 0 && Date.now() - cache.fetchedAt < TTL_MS
  if (!cache.rows.length) {
    try {
      await loadFlockCameras()
    } catch { /* the caller reports an empty status */ }
  } else if (!cacheHit) {
    // Refresh in the background; the response is still the last good count.
    loadFlockCameras().catch(() => {})
  }
  return {
    cacheHit,
    total: cache.rows.length,
    updatedAt: cache.fetchedAt ? new Date(cache.fetchedAt).toISOString() : null,
    source: SOURCE,
    attribution: ATTRIBUTION,
    cacheTtlMinutes: Math.round(TTL_MS / 60000),
  }
}

module.exports = {
  FLOCK_CAMERA_URLS,
  SOURCE,
  ATTRIBUTION,
  flockCamerasInBox,
  getFlockStatus,
  loadFlockCameras,
}
