/**
 * The desk index: one row per real-world object, built from the published
 * sources rather than from a visitor's browser.
 *
 * The collector publishes this build as `index.<run>.json`, and ThielBot Analysis
 * answers from the same rows, so a search and an answer never disagree. Local
 * vault, pins and cases are merged in the browser, never here.
 */
const { getHomePayload } = require('./homeBootstrap')
const { dedupeStories, storyUrlKey } = require('./storyDedupe')
const { listEntities } = require('../routes/entities')
const { cleanEntityName } = require('./entityExtraction')

const KIND_IDS = new Set([
  'article', 'xpost', 'event', 'signal', 'person', 'org', 'location', 'document', 'pin', 'case',
])

/** The same boxes the map uses, so a row's theater matches the map's regions. */
const REGION_BOXES = [
  ['ukraine', [22, 44, 42, 54]],
  ['baltic', [4, 52, 32, 66]],
  ['mideast', [25, 12, 63, 42]],
  ['europe', [-12, 35, 25, 60]],
  ['pacific', [95, 5, 155, 46]],
  ['southAsia', [60, 4, 95, 38]],
  ['africa', [-20, -36, 52, 34]],
  ['oceania', [110, -50, 180, 1]],
  ['americas', [-170, -58, -25, 73]],
]

/** A small rule-set, not a model: a topic an analyst can check by eye. */
const TOPICS = [
  ['conflict', /strike|airstrike|drone|shelling|offensive|frontline|troops|ceasefire|missile|artillery|battle|casualt/i],
  ['cyber', /hack|ransom|malware|breach|exploit|phishing|ddos|vulnerab/i],
  ['energy', /oil|gas pipeline|refiner|\bgrid\b|blackout|power plant|opec|barrel/i],
  ['weather', /storm|cyclone|hurricane|flood|heatwave|wildfire|earthquake|tsunami|forecast/i],
  ['politics', /election|parliament|minister|president|sanction|summit|treaty|\bvote\b/i],
  ['health', /outbreak|virus|measles|cholera|hospital|vaccine|influenza|h5n1/i],
  ['maritime', /vessel|tanker|shipping|strait|\bport\b|naval|fleet|maritime/i],
  ['space', /satellite|launch|orbit|rocket|\biss\b|space weather/i],
]

const STOP = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'was', 'were', 'has', 'have', 'are',
  'its', 'his', 'her', 'their', 'after', 'over', 'into', 'says', 'said', 'will', 'not',
])

function num(value, fallback = null) {
  if (value == null || value === '') return fallback
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function atOf(...values) {
  for (const value of values) {
    if (value == null || value === '') continue
    const n = Number(value)
    if (Number.isFinite(n) && n > 1e8 && n < 1e14) return n
    const parsed = Date.parse(String(value))
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

/** "Spain's", "Spain’s" and "Spain" are one place: compare by this key. */
function nameKey(value) {
  return cleanEntityName(value)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function tokensOf(text) {
  const words = nameKey(text).split(' ').filter((word) => word.length >= 4 && !STOP.has(word))
  return [...new Set(words)].slice(0, 24)
}

function regionForPoint(lon, lat) {
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return 'global'
  for (const [id, box] of REGION_BOXES) {
    if (lon >= box[0] && lon <= box[2] && lat >= box[1] && lat <= box[3]) return id
  }
  return 'global'
}

function topicOf(text) {
  const hay = String(text || '')
  for (const [topic, pattern] of TOPICS) if (pattern.test(hay)) return topic
  return null
}

function entityKind(type) {
  const value = String(type || '').toLowerCase()
  if (value === 'person') return 'person'
  if (value === 'organization' || value === 'company') return 'org'
  if (['city', 'country', 'region', 'airport', 'facility', 'infrastructure', 'place'].includes(value)) return 'location'
  return null
}

function record(entry) {
  if (!entry || !entry.id || !entry.title) return null
  const lat = num(entry.lat)
  const lon = num(entry.lon)
  const computed = !entry.theater && lat != null && lon != null ? regionForPoint(lon, lat) : null
  const theater = entry.theater || computed || 'global'
  const text = `${entry.title} ${entry.summary || ''}`
  return {
    id: String(entry.id).slice(0, 120),
    kind: KIND_IDS.has(entry.kind) ? entry.kind : 'document',
    title: String(entry.title).slice(0, 180),
    summary: String(entry.summary || '').slice(0, 320),
    source: String(entry.source || '').slice(0, 80),
    sourceId: entry.sourceId ? String(entry.sourceId).slice(0, 120) : null,
    url: entry.url ? String(entry.url).slice(0, 600) : null,
    lat,
    lon,
    t: num(entry.t),
    tags: (Array.isArray(entry.tags) ? entry.tags : []).filter(Boolean).slice(0, 8).map((tag) => String(tag).slice(0, 24)),
    confidence: Math.min(1, Math.max(0, num(entry.confidence, 0.6))),
    // Risk is published by the desk, so it is carried as risk: folded into
    // confidence it was shown as a percentage and never as "4/5 · HIGH".
    risk: num(entry.risk),
    riskLabel: entry.riskLabel ? String(entry.riskLabel).slice(0, 12) : null,
    confidenceFrom: String(entry.confidenceFrom || 'published source').slice(0, 60),
    theater,
    theaterFrom: theater === 'global' ? 'none' : (entry.theaterFrom || (computed ? 'coordinates' : 'published')),
    theaterBecause: entry.theaterBecause ? String(entry.theaterBecause).slice(0, 60) : null,
    topic: entry.topic || topicOf(text),
    canonicalKey: String(entry.canonicalKey || entry.id).slice(0, 160),
    mentions: (Array.isArray(entry.mentions) ? entry.mentions : []).slice(0, 6),
  }
}

/* ------------------------------------------------------------------ builders */

function fromHome(payload) {
  const out = []
  const features = Array.isArray(payload?.news?.features) ? payload.news.features : []
  const stories = dedupeStories(features.map((feature) => feature?.properties || {}).filter(Boolean))
  for (const props of stories) {
    const url = props.link || props.url || null
    const item = record({
      id: `article:${props.id || url || props.title}`,
      kind: 'article',
      title: props.title || props.headline,
      summary: props.description || props.summary || '',
      source: props.source || 'press',
      sourceId: props.id,
      url,
      t: atOf(props.timestamp, props.pubDate, props.date),
      tags: props.tags,
      confidence: num(props.risk_score) != null ? Math.min(1, num(props.risk_score) / 5) : 0.6,
      confidenceFrom: num(props.risk_score) != null ? 'published risk score' : 'published source',
      risk: num(props.risk_score),
      riskLabel: props.risk_label || undefined,
      canonicalKey: url ? `url:${storyUrlKey(url)}` : `title:${nameKey(props.title || props.headline)}`,
    })
    if (item) out.push(item)
  }
  const posts = Array.isArray(payload?.osintX) ? payload.osintX : []
  for (const post of posts) {
    const url = post.url || null
    const item = record({
      id: `xpost:${post.id || post.tweetId || url}`,
      kind: 'xpost',
      title: post.title || String(post.content || '').slice(0, 110),
      summary: post.content || '',
      source: post.account ? `@${post.account}` : 'X',
      sourceId: post.id || post.tweetId,
      url,
      t: atOf(post.timestamp, post.createdAtMs, post.date),
      tags: post.tags,
      confidence: num(post.risk_score) != null ? Math.min(1, num(post.risk_score) / 5) : 0.6,
      confidenceFrom: num(post.risk_score) != null ? 'published risk score' : 'published source',
      risk: num(post.risk_score),
      riskLabel: post.risk_label || undefined,
      canonicalKey: url ? `url:${storyUrlKey(url)}` : `title:${nameKey(post.title || post.content)}`,
    })
    if (item) out.push(item)
  }
  const events = Array.isArray(payload?.events?.events) ? payload.events.events : []
  for (const row of events) {
    const day = atOf(row.timestamp) ? new Date(atOf(row.timestamp)).toISOString().slice(0, 10) : 'undated'
    const item = record({
      id: `event:${row.id || `${row.lat},${row.lon},${row.title}`}`,
      kind: 'event',
      title: row.title,
      summary: row.description || '',
      source: row.source || 'event feed',
      sourceId: row.id,
      url: row.link,
      lat: row.lat,
      lon: row.lon,
      t: atOf(row.timestamp),
      tags: row.tags,
      confidence: 0.6,
      confidenceFrom: 'published event feed',
      canonicalKey: `geo:${Math.round(num(row.lat, 0) * 100) / 100},${Math.round(num(row.lon, 0) * 100) / 100}:${day}`,
    })
    if (item) out.push(item)
  }
  return out
}

/** The entity graph, one row per place, person or organisation. */
function fromEntities(rows) {
  const out = []
  for (const row of Array.isArray(rows) ? rows : []) {
    const kind = entityKind(row?.type)
    if (!kind || !row.name) continue
    const key = nameKey(row.name)
    if (key.length < 2) continue
    const type = String(row.type || 'place')
    const item = record({
      id: `entity:${kind}:${key}`,
      kind,
      title: cleanEntityName(row.name),
      summary: `${type}${row.eventCount ? ` · ${row.eventCount} published event${row.eventCount === 1 ? '' : 's'}` : ''}`,
      source: 'extracted from published reports',
      sourceId: key,
      lat: row.lat,
      lon: row.lon,
      t: row.lastSeen,
      tags: [type, ...(Array.isArray(row.aliases) ? row.aliases.slice(0, 3) : [])],
      confidence: Math.min(0.95, 0.55 + Math.min(5, num(row.eventCount, 0)) * 0.08),
      confidenceFrom: 'mention count in published reports',
      theater: row.theater && row.theater !== 'global' ? row.theater : undefined,
      theaterFrom: row.theater && row.theater !== 'global' ? (row.theaterFrom || 'name hint') : undefined,
      theaterBecause: row.theaterBecause || null,
      canonicalKey: `entity:${kind}:${key}`,
    })
    if (item) out.push(item)
  }
  return out
}

/** The mentions are what the index knows about a row: entity keys in its text. */
function attachMentions(records, entityRecords) {
  const byFirstToken = new Map()
  for (const row of entityRecords) {
    const key = nameKey(row.title)
    const first = key.split(' ')[0]
    if (!first || first.length < 3) continue
    const list = byFirstToken.get(first) || []
    list.push(key)
    byFirstToken.set(first, list)
  }
  for (const row of records) {
    if (row.kind !== 'article' && row.kind !== 'xpost' && row.kind !== 'event') continue
    const hay = nameKey(`${row.title} ${row.summary}`)
    const words = new Set(hay.split(' '))
    const hits = []
    for (const word of words) {
      for (const key of byFirstToken.get(word) || []) {
        if (key !== nameKey(row.title) && hay.includes(key) && !hits.includes(key)) hits.push(key)
        if (hits.length >= 6) break
      }
      if (hits.length >= 6) break
    }
    row.mentions = hits
  }
  return records
}

/* --------------------------------------------------------------------- build */

function facetOf(records, field) {
  const counts = new Map()
  for (const row of records) {
    const values = Array.isArray(row[field]) ? row[field] : [row[field]]
    for (const value of values) {
      if (value == null || value === '') continue
      counts.set(String(value), (counts.get(String(value)) || 0) + 1)
    }
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
}

/**
 * Build the index from the published sources. `home` and `entities` are optional
 * so a caller with cheaper data (the collector's own fetch, or a test) can pass it
 * and skip the work of fetching them again.
 */
async function build({ home = null, entities = null } = {}) {
  let payload = home
  if (!payload) {
    try {
      payload = await getHomePayload()
    } catch (err) {
      console.warn('[deskIndex] home payload:', err.message)
      payload = {}
    }
  }
  let rows = []
  try {
    rows = Array.isArray(entities) ? entities : listEntities({ limit: 2000 })
  } catch (err) {
    console.warn('[deskIndex] entity graph:', err.message)
  }

  const merged = new Map()
  const entityRecords = fromEntities(rows)
  for (const item of [...entityRecords, ...fromHome(payload || {})]) {
    if (!item) continue
    const existing = merged.get(item.canonicalKey)
    if (!existing) {
      merged.set(item.canonicalKey, item)
      continue
    }
    // One real-world thing, one row: the other copies are what it was also
    // reported by, never a second row in the results.
    existing.alsoReportedBy = [...(existing.alsoReportedBy || []), item.id].slice(0, 6)
    existing.mentions = [...new Set([...existing.mentions, ...item.mentions])].slice(0, 6)
    if ((!existing.source || existing.source === 'press') && item.source) existing.source = item.source
  }

  const records = attachMentions(
    [...merged.values()].sort((a, b) => (b.t || 0) - (a.t || 0)),
    entityRecords,
  )

  const tokens = {}
  for (const row of records) {
    for (const token of tokensOf(`${row.title} ${row.tags.join(' ')}`)) {
      if (!tokens[token]) tokens[token] = []
      if (tokens[token].length < 40) tokens[token].push(row.id)
    }
  }

  return {
    builtAt: new Date().toISOString(),
    records,
    canonical: Object.fromEntries(records.map((row) => [row.canonicalKey, row.id])),
    tokens,
    facets: {
      kind: facetOf(records, 'kind'),
      source: facetOf(records, 'source'),
      theater: facetOf(records, 'theater'),
      tag: facetOf(records, 'tags'),
      topic: facetOf(records, 'topic'),
    },
  }
}

const EMPTY_INDEX = { builtAt: null, records: [], canonical: {}, tokens: {}, facets: {} }

let cached = { at: 0, index: null }
let pending = null
const CACHE_MS = 10 * 60 * 1000

/**
 * The build the API answers from, rebuilt when it is older than ten minutes.
 * Callers that arrive during a rebuild share it rather than starting a second one.
 */
async function getIndex({ force = false } = {}) {
  if (!force && cached.index && Date.now() - cached.at < CACHE_MS) return cached.index
  if (!pending) {
    pending = (async () => {
      try {
        const index = await build()
        cached = { at: Date.now(), index }
        return index
      } catch (err) {
        console.warn('[deskIndex] build:', err.message)
        return cached.index || EMPTY_INDEX
      } finally {
        pending = null
      }
    })()
  }
  return pending
}

/**
 * Exact tokens first, then a substring pass, then entity expansion: asking about
 * a place also returns the records that name it.
 */
function search(index, query, { k = 8 } = {}) {
  const q = String(query || '').trim()
  if (!q || !index?.records?.length) return []
  const words = tokensOf(q)
  const byte = nameKey(q)
  const scores = new Map()
  const bump = (id, score) => scores.set(id, (scores.get(id) || 0) + score)

  for (const word of words) {
    for (const id of index.tokens?.[word] || []) bump(id, 3)
  }
  let entityHit = null
  for (const row of index.records) {
    if (row.kind === 'person' || row.kind === 'org' || row.kind === 'location') {
      const key = nameKey(row.title)
      if (key === byte) entityHit = key
    }
  }
  for (const row of index.records) {
    const hay = `${row.title} ${row.summary}`.toLowerCase()
    if (byte.length >= 3 && hay.includes(byte)) bump(row.id, 4)
    if (entityHit && (row.mentions || []).includes(entityHit)) bump(row.id, 3)
  }

  const byId = new Map(index.records.map((row) => [row.id, row]))
  return [...scores.entries()]
    .map(([id, score]) => ({ row: byId.get(id), score }))
    .filter((entry) => entry.row && entry.score > 0)
    .sort((a, b) => b.score - a.score || (b.row.t || 0) - (a.row.t || 0))
    .slice(0, Math.max(1, Math.min(40, k)))
    .map((entry) => entry.row)
}

/** A row's neighbourhood: its canonical copies, co-mentions and same theater. */
function related(index, id, limit = 6) {
  if (!id || !index?.records) return []
  const target = index.records.find((row) => row.id === id || row.canonicalKey === id)
  if (!target) return []
  const tags = new Set(target.tags || [])
  return index.records
    .filter((row) => row.id !== target.id)
    .map((row) => {
      let score = 0
      if (row.canonicalKey === target.canonicalKey) score += 5
      if (target.theater && row.theater === target.theater) score += 2
      for (const tag of row.tags || []) if (tags.has(tag)) score += 2
      for (const key of target.mentions || []) if ((row.mentions || []).includes(key)) score += 2
      if (target.t && row.t && Math.abs(target.t - row.t) <= 24 * 60 * 60 * 1000) score += 1
      return { row, score }
    })
    .filter((entry) => entry.score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.row)
}

/** One line per record, for a prompt: id, kind, title, source, theater, date. */
function toLine(row) {
  const when = row.t ? new Date(row.t).toISOString().slice(0, 10) : 'no date'
  return `[${row.id}] ${row.kind}|${row.title.slice(0, 60)}|${row.source || 'unknown'}|${row.theater || 'global'}|${when}|${Math.round((row.confidence || 0) * 100)}%`
}

module.exports = {
  build,
  getIndex,
  search,
  related,
  toLine,
  nameKey,
  topicOf,
  tokensOf,
  invalidate() {
    cached = { at: 0, index: null }
  },
}
