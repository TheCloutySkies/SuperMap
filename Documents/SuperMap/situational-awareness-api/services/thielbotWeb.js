/**
 * ThielBot's online search.
 *
 * Uses the app's existing Brave and SearXNG path, reads the top results' main
 * text when asked, and caches each query. Search results are always citations:
 * title, URL, snippet and the page text kept next to them.
 */
const axios = require('axios')
const cheerio = require('cheerio')
const apiResultCache = require('./apiResultCache')
const { safeUrl, redirectGuard } = require('./urlSafety')
const { performBraveSearch } = require('./search/braveSearch')
const { performSearxSearch } = require('./search/searxRouter')
const Parser = require('rss-parser')

const rss = new Parser()

const NAMESPACE = 'thielbot-web'
const TTL_SEC = apiResultCache.TTL.HOURLY
const STALE_TTL_SEC = 4 * 60 * 60
const PAGE_TIMEOUT_MS = 8000
const PAGE_MAX_BYTES = 500000
const PAGE_MAX_CHARS = 1600
const SEARCH_TIMEOUT_MS = 12000

function clean(value, max = 2000) {
  return String(value == null ? '' : value)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/** A short, searchable query built from a headline or a question. */
function searchQuery(raw, maxWords = 14) {
  const words = String(raw || '')
    .replace(/[“”"'’]/g, ' ')
    .replace(/[^\p{L}\p{N}\s-]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, maxWords)
  return words.join(' ').trim()
}

function pageText(html) {
  const text = String(html || '')
  if (!text) return ''
  let $ = null
  try {
    $ = cheerio.load(text)
  } catch (_) {
    return clean(text.replace(/<[^>]+>/g, ' '), PAGE_MAX_CHARS)
  }
  $('script, style, noscript, svg, iframe, form, nav, footer, header, aside').remove()
  const main = $('article').first().length
    ? $('article').first()
    : $('main').first().length
      ? $('main').first()
      : $('[role="main"]').first().length
        ? $('[role="main"]').first()
        : $('body')
  return clean(main.text(), PAGE_MAX_CHARS)
}

async function fetchPageText(url) {
  const checked = safeUrl(url)
  if (!checked.ok) return ''
  try {
    const res = await axios.get(checked.url, {
      timeout: PAGE_TIMEOUT_MS,
      maxContentLength: PAGE_MAX_BYTES,
      maxBodyLength: PAGE_MAX_BYTES,
      maxRedirects: 3,
      beforeRedirect: redirectGuard(),
      responseType: 'text',
      transformResponse: [(data) => data],
      headers: {
        'User-Agent': 'GoodPalantir/1.0 (+https://supermap.vercel.app)',
        Accept: 'text/html,application/xhtml+xml',
      },
      validateStatus: (status) => status >= 200 && status < 300,
    })
    const type = String(res.headers?.['content-type'] || '')
    if (type && !/text\/html|application\/xhtml/i.test(type)) return ''
    return pageText(res.data)
  } catch (_) {
    return ''
  }
}

async function bingRssSearch(query) {
  try {
    const res = await axios.get('https://www.bing.com/search', {
      params: { format: 'rss', q: query },
      timeout: SEARCH_TIMEOUT_MS,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/124 Safari/537.36',
        Accept: 'application/rss+xml,application/xml,text/xml',
      },
      responseType: 'text',
      transformResponse: [(data) => data],
    })
    const feed = await rss.parseString(String(res.data || ''))
    return (feed.items || []).map((item) => ({
      title: item.title || '',
      url: item.link || '',
      content: item.contentSnippet || item.content || '',
    }))
  } catch (_) {
    return []
  }
}

async function runSearch(query, limit) {
  const braveKey = String(process.env.BRAVE_SEARCH_API_KEY || '').trim()
  if (braveKey) {
    try {
      const brave = await performBraveSearch(query, braveKey)
      if (brave && Array.isArray(brave.results) && brave.results.length) return brave.results
    } catch (_) { /* fall through to SearXNG */ }
  }
  try {
    const searx = await performSearxSearch(query, { limit })
    if (Array.isArray(searx?.results) && searx.results.length) return searx.results
  } catch (_) { /* fall through to the RSS search */ }
  // Keyless fallback: Bing's RSS search is a plain feed, so a deployment with
  // no Brave key still gets current web results when SearXNG instances fail.
  return bingRssSearch(query)
}

async function searchRaw(query, { limit = 5, pageLimit = 2, force = false } = {}) {
  const q = clean(query, 300)
  if (!q) return { query: '', results: [], fetchedAt: new Date().toISOString() }
  const key = `${q.toLowerCase()}|${limit}|${pageLimit}`
  const hit = await apiResultCache.getOrFetch(
    NAMESPACE,
    key,
    { ttlSec: TTL_SEC, staleTtlSec: STALE_TTL_SEC, force },
    async () => {
      const raw = await runSearch(q, Math.min(Math.max(limit * 2, 8), 20))
      const seen = new Set()
      const rows = []
      for (const row of raw) {
        const url = clean(row?.url, 600)
        if (!url || seen.has(url)) continue
        const checked = safeUrl(url)
        if (!checked.ok) continue
        seen.add(url)
        rows.push({
          title: clean(row?.title || hostOf(checked.url) || 'Result', 220),
          url: checked.url,
          snippet: clean(row?.content || row?.snippet || '', 500),
          source: hostOf(checked.url),
          text: '',
        })
        if (rows.length >= Math.min(Math.max(limit, 1), 8)) break
      }
      if (pageLimit > 0) {
        const reads = await Promise.allSettled(
          rows.slice(0, pageLimit).map((row) => fetchPageText(row.url))
        )
        reads.forEach((read, index) => {
          if (read.status === 'fulfilled' && read.value) rows[index].text = read.value
        })
      }
      return { query: q, results: rows, fetchedAt: new Date().toISOString() }
    },
  ).catch(() => null)
  if (hit?.value) return hit.value
  return { query: q, results: [], fetchedAt: new Date().toISOString(), error: 'Search is not available right now.' }
}

/** Search the web for one question. */
async function searchWeb(query, opts = {}) {
  return searchRaw(query, {
    limit: Math.min(Math.max(Number(opts.limit) || 5, 1), 8),
    pageLimit: Math.min(Math.max(Number(opts.pageLimit ?? 2), 0), 3),
    force: Boolean(opts.force),
  })
}

/** Queries for the threat summary, built from the top risk headlines. */
function queriesForThreat(headlines = [], max = 3) {
  const queries = []
  const seen = new Set()
  for (const row of headlines) {
    const title = typeof row === 'string' ? row : (row?.title || '')
    const q = searchQuery(title, 12)
    if (q.length < 8) continue
    const key = q.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    queries.push(`${q} latest`)
    if (queries.length >= max) break
  }
  if (!queries.length) queries.push('major world conflict and security news today')
  return queries
}

/**
 * A compact set of web sources for the threat summary. Each query reads two
 * pages at most; the first 3 useful links per query are kept.
 */
async function threatWebSources(headlines = [], { maxQueries = 3, perQuery = 3 } = {}) {
  const queries = queriesForThreat(headlines, maxQueries)
  const results = await Promise.allSettled(
    queries.map((query) => searchWeb(query, { limit: 4, pageLimit: 2 }))
  )
  const byUrl = new Map()
  for (const result of results) {
    if (result.status !== 'fulfilled') continue
    for (const row of (result.value?.results || []).slice(0, perQuery)) {
      if (!row?.url || byUrl.has(row.url)) continue
      byUrl.set(row.url, row)
      if (byUrl.size >= 8) break
    }
    if (byUrl.size >= 8) break
  }
  return { queries, results: [...byUrl.values()] }
}

module.exports = {
  searchQuery,
  searchWeb,
  fetchPageText,
  pageText,
  queriesForThreat,
  threatWebSources,
}
