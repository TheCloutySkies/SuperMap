/**
 * The Doomsday Clock, from the Bulletin of the Atomic Scientists.
 *
 * The clock is set once a year, so the page is read once and cached. The live
 * value is shown with the date it was set and the next announcement date; if
 * the page cannot be read, the last good copy is served and marked stale.
 */
const axios = require('axios')
const apiResultCache = require('./apiResultCache')

const SOURCE_URL = 'https://thebulletin.org/doomsday-clock/'
const NAMESPACE = 'doomsday-clock'
const CACHE_KEY = 'current'
const TTL_SEC = apiResultCache.TTL.DAILY
const STALE_TTL_SEC = apiResultCache.TTL.WEEKLY
const REQUEST_TIMEOUT_MS = 12000

// The 2026 setting. Used only when the page and every cache are unreachable.
const SEED = Object.freeze({
  secondsToMidnight: 85,
  year: 2026,
  setDate: '2026-01-27',
  setDateText: 'January 27, 2026',
  nextAnnouncement: '2027-01-26',
  nextAnnouncementText: 'January 26, 2027',
  source: 'Bulletin of the Atomic Scientists',
  sourceUrl: SOURCE_URL,
})

function clean(value) {
  return String(value || '').replace(/\s+/g, ' ').trim()
}

/** "January 27, 2026" to "2026-01-27", or "" when it is not a date. */
function isoDate(text) {
  const value = clean(text)
  if (!value) return ''
  const at = Date.parse(`${value} 12:00:00 UTC`)
  if (!Number.isFinite(at)) return ''
  return new Date(at).toISOString().slice(0, 10)
}

function parseClock(html) {
  // Tags can split a sentence ("time </strong>will be announced"), so the page
  // is read as text with its tags turned into spaces.
  const text = String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
  const secondsMatch = text.match(/It is now\s+(\d+)\s+seconds?\s+to midnight/i)
  const minutesMatch = text.match(/It is now\s+(\d+)\s+minutes?\s+to midnight/i)
  let seconds = null
  if (secondsMatch) seconds = Number(secondsMatch[1])
  else if (minutesMatch) seconds = Number(minutesMatch[1]) * 60
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new Error('Doomsday Clock time not found on the Bulletin page')
  }

  const setMatch = text.match(/On\s+([A-Z][a-z]+\s+\d{1,2},\s+\d{4}),\s+the Doomsday Clock was set at/i)
  const setText = setMatch ? clean(setMatch[1]) : ''
  const setDate = isoDate(setText)
  const year = setDate ? Number(setDate.slice(0, 4)) : null

  const nextMatch = text.match(
    /The\s+\d{4}\s+Doomsday Clock time\s+will be announced[^.]*?on\s+([A-Z][a-z]+\s+\d{1,2},\s+\d{4})/i
  )
  const nextText = nextMatch ? clean(nextMatch[1]) : ''
  const nextDate = isoDate(nextText)

  return {
    secondsToMidnight: seconds,
    year,
    setDate: setDate || null,
    setDateText: setText || null,
    nextAnnouncement: nextDate || null,
    nextAnnouncementText: nextText || null,
    source: 'Bulletin of the Atomic Scientists',
    sourceUrl: SOURCE_URL,
    fetchedAt: new Date().toISOString(),
    stale: false,
  }
}

async function fetchClock() {
  const res = await axios.get(SOURCE_URL, {
    timeout: REQUEST_TIMEOUT_MS,
    headers: {
      'User-Agent': 'GoodPalantir/1.0 (+https://supermap.vercel.app)',
      Accept: 'text/html,application/xhtml+xml',
    },
    validateStatus: (status) => status >= 200 && status < 400,
  })
  return parseClock(res.data)
}

async function getDoomsdayClock({ force = false } = {}) {
  const hit = await apiResultCache.getOrFetch(
    NAMESPACE,
    CACHE_KEY,
    { ttlSec: TTL_SEC, staleTtlSec: STALE_TTL_SEC, force },
    async () => {
      const value = await fetchClock()
      return value
    },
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

  return { ...SEED, fetchedAt: null, stale: true, cached: false, seed: true }
}

module.exports = {
  SEED,
  SOURCE_URL,
  getDoomsdayClock,
  parseClock,
}
