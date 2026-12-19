/**
 * Key economic indicators from FRED's public CSV downloads.
 *
 * The five series below are the dashboard's economy row: inflation,
 * unemployment, GDP growth, the Fed funds rate and the 10 year Treasury yield.
 * Each file is read every six hours and cached; a failed series is left out rather
 * than filled with an old or invented number.
 */
const axios = require('axios')
const apiResultCache = require('./apiResultCache')

const NAMESPACE = 'economy'
const CACHE_KEY = 'indicators'
const TTL_SEC = apiResultCache.TTL.SIX_HOURS
const STALE_TTL_SEC = apiResultCache.TTL.WEEKLY
const REQUEST_TIMEOUT_MS = 12000
const SOURCE = 'FRED, Federal Reserve Bank of St. Louis'
const SOURCE_URL = 'https://fred.stlouisfed.org/'
const FRED_CSV = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id='

const SERIES = [
  { id: 'cpi', series: 'CPIAUCSL', label: 'CPI inflation', kind: 'cpi' },
  { id: 'unemployment', series: 'UNRATE', label: 'Unemployment' },
  { id: 'gdp', series: 'A191RL1Q225SBEA', label: 'GDP growth', note: 'Annualized, latest quarter' },
  { id: 'fedfunds', series: 'FEDFUNDS', label: 'Fed funds rate' },
  { id: 'treasury10y', series: 'DGS10', label: '10 year Treasury' },
]

function round(value, digits = 2) {
  if (!Number.isFinite(value)) return null
  const size = 10 ** digits
  return Math.round(value * size) / size
}

/** Parse a FRED CSV into [{ date, value }] with empty placeholders dropped. */
function parseCsv(text) {
  const rows = []
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line || /^observation_date|^DATE|^DATE\b/i.test(line)) continue
    const comma = line.indexOf(',')
    if (comma < 0) continue
    const date = line.slice(0, comma).trim()
    const raw = line.slice(comma + 1).trim().replace(/^"|"$/g, '')
    if (!date || raw === '' || raw === '.' || /^[A-Za-z]/i.test(raw)) continue
    const value = Number(raw)
    if (!Number.isFinite(value)) continue
    rows.push({ date, value })
  }
  rows.sort((a, b) => a.date.localeCompare(b.date))
  return rows
}

async function fetchSeries(id) {
  const res = await axios.get(`${FRED_CSV}${encodeURIComponent(id)}`, {
    timeout: REQUEST_TIMEOUT_MS,
    headers: {
      'User-Agent': 'GoodPalantir/1.0 (+https://supermap.vercel.app)',
      Accept: 'text/csv,text/plain',
    },
    responseType: 'text',
    transformResponse: [(data) => data],
  })
  return parseCsv(res.data)
}

function indicatorFor(series, rows) {
  if (!rows.length) return null
  const latest = rows[rows.length - 1]
  if (series.kind === 'cpi') {
    // Year over year: the same month one year earlier. A monthly index is the
    // only way to turn the CPI level into the inflation rate people read.
    const [year, month] = latest.date.split('-')
    const previous = rows.find((row) => row.date === `${Number(year) - 1}-${month}-01`)
      || rows.find((row) => row.date.startsWith(`${Number(year) - 1}-${month}`))
    if (!previous || !previous.value) return null
    const value = round(((latest.value / previous.value) - 1) * 100, 1)
    if (!Number.isFinite(value)) return null
    return {
      id: series.id,
      label: series.label,
      value,
      unit: '%',
      display: `${value.toFixed(1)}%`,
      date: latest.date,
      note: 'Year over year',
    }
  }
  const value = series.id === 'treasury10y' || series.id === 'fedfunds'
    ? round(latest.value, 2)
    : round(latest.value, 1)
  if (!Number.isFinite(value)) return null
  return {
    id: series.id,
    label: series.label,
    value,
    unit: '%',
    display: `${value.toFixed(series.id === 'treasury10y' || series.id === 'fedfunds' ? 2 : 1)}%`,
    date: latest.date,
    note: series.note || null,
  }
}

async function buildEconomy() {
  const results = await Promise.allSettled(
    SERIES.map(async (series) => ({ series, rows: await fetchSeries(series.series) }))
  )
  const indicators = []
  for (const result of results) {
    if (result.status !== 'fulfilled') continue
    const row = indicatorFor(result.value.series, result.value.rows)
    if (row) indicators.push(row)
  }
  if (!indicators.length) throw new Error('FRED did not return any indicator')
  return {
    ok: true,
    indicators,
    source: SOURCE,
    sourceUrl: SOURCE_URL,
    updatedAt: new Date().toISOString(),
  }
}

async function getEconomy({ force = false } = {}) {
  const hit = await apiResultCache.getOrFetch(
    NAMESPACE,
    CACHE_KEY,
    { ttlSec: TTL_SEC, staleTtlSec: STALE_TTL_SEC, force },
    buildEconomy,
  ).catch(() => null)

  if (hit?.value) {
    return {
      ...hit.value,
      stale: Boolean(hit.stale),
      cached: Boolean(hit.fromCache),
      ageMs: hit.ageMs,
    }
  }

  const stale = apiResultCache.getStale(NAMESPACE, CACHE_KEY, STALE_TTL_SEC)
  if (stale?.value) {
    return { ...stale.value, stale: true, cached: true, ageMs: stale.ageMs }
  }

  return {
    ok: false,
    indicators: [],
    source: SOURCE,
    sourceUrl: SOURCE_URL,
    updatedAt: null,
    stale: true,
    cached: false,
    error: 'The economic indicators are not available right now.',
  }
}

module.exports = {
  SOURCE,
  SOURCE_URL,
  SERIES,
  parseCsv,
  indicatorFor,
  getEconomy,
}
