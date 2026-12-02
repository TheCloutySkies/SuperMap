/**
 * Batman Mode's unified object index.
 *
 * Sources are the app's existing stores, never a visitor-triggered upstream:
 * published snapshot/API (news, X, events, console signals, entity graph),
 * community pins (Firestore or local), the account vault and local cases.
 * A record is deliberately flat: one shape for every kind, so one query and
 * one set of facets can span all of them.
 */
import Fuse from 'fuse.js'
import { getConsoleState, startConsole } from '../../../lib/consoleStore'
import { getHomeState, startHomePolling, subscribeHome } from '../../../lib/homeStore'
import { DOMAINS, REGIONS, REGION_OPTIONS, regionForPoint } from '../../../lib/consoleSignals'
import { dedupeStories } from '../../../lib/storyDedupe'
import { apiGetJson } from '../../../lib/homeBootstrap'
import { loadSnapshot, subscribeSnapshot, startSnapshotPolling } from '../../../lib/snapshotClient'
import { subscribeCommunityPins } from '../../accounts/communityPins'
import { localCases } from '../caseStore'

export const OBJECT_KINDS = Object.freeze([
  { id: 'article', label: 'Articles', icon: 'FileText' },
  { id: 'xpost', label: 'X posts', icon: 'AtSign' },
  { id: 'event', label: 'Events', icon: 'MapPin' },
  { id: 'signal', label: 'Signals', icon: 'Radio' },
  { id: 'person', label: 'People', icon: 'User' },
  { id: 'org', label: 'Organisations', icon: 'Building2' },
  { id: 'location', label: 'Locations', icon: 'Globe' },
  { id: 'document', label: 'Documents', icon: 'FolderOpen' },
  { id: 'pin', label: 'Community pins', icon: 'Crosshair' },
  { id: 'case', label: 'Cases', icon: 'Briefcase' },
])

const KIND_IDS = new Set(OBJECT_KINDS.map((kind) => kind.id))
const ACCOUNTS_KEY = 'supermap.accounts.local.v1'

/**
 * Extraction writes "Spain", "Spain's" and "Spain’s" as three separate places.
 * One place has to read as one place, so every name is compared by this key:
 * the possessive, a leading article and the punctuation go, never the words.
 */
export function cleanName(value) {
  return String(value || '')
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
    .replace(/'s$/i, '')
    .replace(/^the\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function nameKey(value) {
  return cleanName(value)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** How a record's theater was decided, in words an analyst can check. */
const THEATER_FROM_LABELS = {
  'name hint': 'the place name the extractor read',
  country: 'the country named with it',
  'country code': 'the country code published with it',
  'entity graph': 'the entity graph’s own theater field',
  'signal region': 'the published signal’s region',
  coordinates: 'the record’s published coordinates',
  published: 'the published record',
  none: 'nothing published with it',
}

export function theaterFromLabel(value) {
  return THEATER_FROM_LABELS[value] || THEATER_FROM_LABELS.none
}

/** Where every theater in this scope came from, largest first. */
export function theaterOrigins(records) {
  const counts = new Map()
  for (const row of Array.isArray(records) ? records : []) {
    const value = row.theaterFrom || 'none'
    counts.set(value, (counts.get(value) || 0) + 1)
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count, label: theaterFromLabel(value) }))
    .sort((a, b) => b.count - a.count)
}

const FEED_KINDS = new Set(['article', 'xpost', 'event', 'signal'])

let mentionMemo = { builtAt: null, rows: [] }

/** The feed records' comparable text, normalised once per index build. */
function mentionRows(index) {
  if (mentionMemo.builtAt === index.builtAt) return mentionMemo.rows
  const rows = []
  for (const row of index.records) {
    if (!FEED_KINDS.has(row.kind)) continue
    rows.push({ row, hay: nameKey(`${row.title} ${row.summary}`) })
  }
  mentionMemo = { builtAt: index.builtAt, rows }
  return rows
}

/**
 * The extraction trail: the published records whose text named this object.
 * This is where a place, person or theater was read from, and each one opens.
 */
export function sourceMentions(index, object, limit = 6) {
  if (!object || !index?.records) return []
  const key = nameKey(object.title)
  if (key.length < 3) return []
  const out = []
  for (const entry of mentionRows(index)) {
    if (entry.row.id === object.id || !entry.hay.includes(key)) continue
    out.push(entry.row)
    if (out.length >= limit) break
  }
  return out
}

function num(value, fallback = null) {
  // A missing coordinate or score is missing, not zero: Number(null) is 0,
  // which used to place every record without coordinates at 0,0 in Africa.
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

function record(entry) {
  if (!entry || !entry.id || !entry.title) return null
  const lat = num(entry.lat)
  const lon = num(entry.lon)
  // A theater given by its feed wins; otherwise the record's own coordinates
  // decide it, and only then is there nothing to say.
  const computed = !entry.theater && lat != null && lon != null ? regionForPoint(lon, lat) : null
  const theater = entry.theater || computed || 'global'
  return {
    id: String(entry.id),
    kind: KIND_IDS.has(entry.kind) ? entry.kind : 'document',
    title: String(entry.title).slice(0, 180),
    summary: String(entry.summary || '').slice(0, 320),
    source: String(entry.source || '').slice(0, 80),
    sourceId: entry.sourceId ? String(entry.sourceId).slice(0, 120) : null,
    url: entry.url ? String(entry.url).slice(0, 600) : null,
    lat,
    lon,
    t: num(entry.t),
    tags: (Array.isArray(entry.tags) ? entry.tags : []).slice(0, 8).map((tag) => String(tag).slice(0, 24)),
    // Risk is the desk's own rubric, not a percentage of confidence: carried
    // as it reads, so a record can say "4/5 · HIGH" instead of "80%".
    risk: num(entry.risk),
    riskLabel: entry.riskLabel ? String(entry.riskLabel).slice(0, 12) : null,
    confidence: Math.min(1, Math.max(0, num(entry.confidence, 0.6))),
    theater,
    // Only a theater that is not Global has a reason worth reading out.
    theaterFrom: theater === 'global'
      ? 'none'
      : (entry.theaterFrom || (computed ? 'coordinates' : 'published')),
    theaterBecause: entry.theaterBecause ? String(entry.theaterBecause).slice(0, 60) : null,
    aliases: (Array.isArray(entry.aliases) ? entry.aliases : [])
      .map((alias) => String(alias).trim().slice(0, 60))
      .filter((alias, i, all) => alias && alias !== String(entry.title) && all.indexOf(alias) === i)
      .slice(0, 4),
    ref: entry.ref || null,
  }
}

function fromHome(payload) {
  const out = []
  const features = Array.isArray(payload?.news?.features) ? payload.news.features : []
  const news = dedupeStories(features.map((feature) => feature?.properties || {}).filter(Boolean))
  for (const props of news) {
    const item = record({
      id: `article:${props.id || props.link || props.title}`,
      kind: 'article',
      title: props.title || props.headline,
      summary: props.description || props.summary || '',
      source: props.source || 'press',
      sourceId: props.id,
      url: props.link || props.url,
      t: atOf(props.timestamp, props.pubDate, props.date),
      tags: props.tags,
      risk: num(props.risk_score),
      riskLabel: props.risk_label || null,
      confidence: num(props.risk_score) != null ? Math.min(1, num(props.risk_score) / 5) : 0.6,
    })
    if (item) out.push(item)
  }
  const posts = Array.isArray(payload?.osintX) ? payload.osintX : []
  for (const post of posts) {
    const item = record({
      id: `xpost:${post.id || post.tweetId || post.url}`,
      kind: 'xpost',
      title: post.title || String(post.content || '').slice(0, 110),
      summary: post.content || '',
      source: post.account ? `@${post.account}` : 'X',
      sourceId: post.id || post.tweetId,
      url: post.url,
      t: atOf(post.timestamp, post.createdAtMs, post.date),
      tags: post.tags,
      risk: num(post.risk_score),
      riskLabel: post.risk_label || null,
      confidence: num(post.risk_score) != null ? Math.min(1, num(post.risk_score) / 5) : 0.6,
    })
    if (item) out.push(item)
  }
  const events = Array.isArray(payload?.events?.events) ? payload.events.events : []
  for (const row of events) {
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
    })
    if (item) out.push(item)
  }
  return out
}

function fromSignals(signals) {
  const out = []
  for (const signal of Array.isArray(signals) ? signals : []) {
    if (!signal?.title) continue
    const domain = DOMAINS[signal.domain]
    const item = record({
      id: `signal:${signal.id}`,
      kind: 'signal',
      title: signal.title,
      summary: signal.detail || signal.raw || '',
      source: signal.source || domain?.label || 'published feed',
      sourceId: signal.id,
      url: signal.link,
      lat: signal.lat,
      lon: signal.lon,
      t: signal.at,
      tags: [domain?.plain || signal.domain, ...(signal.tags || [])].filter(Boolean),
      confidence: signal.confidence,
      theater: signal.region,
      theaterFrom: signal.region ? 'signal region' : undefined,
      ref: { source: signal.source || 'signal', sourceId: signal.id, url: signal.link || null, signal },
    })
    if (item) out.push(item)
  }
  return out
}

/**
 * The published entities snapshot can be older than the API's theater hints, so
 * a place name that belongs to a theater is read here the same way the API
 * reads it. Specific theaters come first, so Moscow stays in Ukraine.
 */
const NAME_THEATERS = [
  ['ukraine', /ukrain|russia|moscow|kyiv|kiev|donetsk|kharkiv|odesa|belgorod/i],
  ['mideast', /israel|gaza|iran|lebanon|syria|yemen|hezbollah|hamas/i],
  ['pacific', /taiwan|china|beijing|japan|tokyo|korea|philippines/i],
  ['southAsia', /india|pakistan|kashmir|afghan|kabul|bangladesh/i],
  ['africa', /congo|sudan|nigeria|sahel|ethiopia|somalia|mali|libya|kenya/i],
  ['americas', /united states|washington|pentagon|mexico|brazil|venezuela|colombia/i],
  ['baltic', /poland|baltic|estonia|latvia|lithuania|stockholm|finland|nato/i],
  ['europe', /europe|eurozone|spain|france|german|italy|portug|netherlands|belgium|austria|switzer|greece|ireland|united kingdom|britain|london|england|scotland|wales|madrid|barcelona|paris|berlin|rome|lisbon|vienna|amsterdam|athens|dublin|prague|budapest|warsaw|zurich|milan|munich|brussels|copenhagen|oslo|helsinki|reykjavik|cyprus|malta/i],
]

/** The theater a published name is known to sit in, for records the API left Global. */
export function theaterForName(name) {
  const value = String(name || '')
  if (value.length < 2) return null
  for (const [theater, pattern] of NAME_THEATERS) if (pattern.test(value)) return theater
  return null
}

/** Map the database's entity types onto the navigator's object kinds. */
export function entityKind(type) {
  const value = String(type || '').toLowerCase()
  if (value === 'person') return 'person'
  if (value === 'organization' || value === 'company') return 'org'
  if (['city', 'country', 'region', 'airport', 'facility', 'infrastructure', 'place'].includes(value)) return 'location'
  return null
}

function fromEntities(payload) {
  const rows = Array.isArray(payload?.entities) ? payload.entities : (Array.isArray(payload) ? payload : [])
  const groups = new Map()
  for (const row of rows) {
    const kind = entityKind(row?.type)
    if (!kind || !row.name) continue
    const key = nameKey(row.name)
    if (key.length < 2) continue
    const groupKey = `${kind}:${key}`
    const group = groups.get(groupKey) || {
      key: groupKey, kind, names: new Map(), spellings: new Set(), aliases: new Set(), types: new Set(),
      events: 0, lastSeen: null, lat: null, lon: null, theater: null,
      theaterFrom: null, theaterBecause: null,
    }
    const display = cleanName(row.name)
    if (display) group.names.set(display, (group.names.get(display) || 0) + 1)
    // Keep the spellings that were published ("Spain's", "Spain’s") so the
    // record can say which names folded into this one — one line per name, not
    // one per apostrophe glyph.
    const spelling = String(row.name)
      .replace(/[\u2018\u2019\u02bc]/g, "'")
      .replace(/[\s,.;:]+$/, '')
      .trim()
    if (spelling) group.spellings.add(spelling)
    for (const alias of Array.isArray(row.aliases) ? row.aliases : []) {
      const clean = cleanName(alias)
      if (clean && nameKey(clean) === key) group.aliases.add(clean)
    }
    group.events += num(row.eventCount, 0)
    const seen = num(row.lastSeen)
    if (seen != null && (group.lastSeen == null || seen > group.lastSeen)) group.lastSeen = seen
    if (group.lat == null && num(row.lat) != null) group.lat = num(row.lat)
    if (group.lon == null && num(row.lon) != null) group.lon = num(row.lon)
    if (num(row.lat) != null && !group.theaterFrom) {
      group.theaterFrom = 'coordinates'
      group.theaterBecause = null
    }
    if (row.theater && row.theater !== 'global' && !group.theater) {
      group.theater = row.theater
      group.theaterFrom = row.theaterFrom || 'entity graph'
      group.theaterBecause = row.theaterBecause || null
    }
    if (row.type) group.types.add(String(row.type))
    groups.set(groupKey, group)
  }

  const out = []
  for (const group of groups.values()) {
    const title = [...group.names.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0]?.[0] || ''
    if (!title) continue
    // A record's own coordinates decide its theater before its name does.
    if (!group.theater && group.theaterFrom !== 'coordinates') {
      const hinted = theaterForName(title)
      if (hinted) {
        group.theater = hinted
        group.theaterFrom = 'name hint'
        group.theaterBecause = title
      }
    }
    const type = [...group.types][0] || 'place'
    const aliases = [...group.spellings]
      .filter((name) => name !== title && nameKey(name) === nameKey(title))
      .slice(0, 3)
    const item = record({
      id: `entity:${group.key}`,
      kind: group.kind,
      title,
      summary: `${type}${group.events ? ` · ${group.events} published event${group.events === 1 ? '' : 's'}` : ''}${aliases.length ? ` · also ${aliases.join(', ')}` : ''}`,
      source: 'extracted from published reports',
      sourceId: group.key,
      lat: group.lat,
      lon: group.lon,
      t: group.lastSeen,
      tags: [type, ...[...group.aliases].filter((alias) => alias !== title).slice(0, 3)],
      confidence: Math.min(0.95, 0.55 + Math.min(5, group.events) * 0.08),
      theater: group.theater,
      theaterFrom: group.theaterFrom,
      theaterBecause: group.theaterBecause,
      aliases,
      ref: {
        source: 'entity graph',
        sourceId: group.key,
        url: null,
        entity: { id: group.key, name: title, type, eventCount: group.events, aliases },
      },
    })
    if (item) out.push(item)
  }
  return out
}

/** Outlets and accounts are organisations too — a second, always-present feed. */
function fromAttributedSources(payload) {
  const out = []
  const seen = new Set()
  const features = Array.isArray(payload?.news?.features) ? payload.news.features : []
  const posts = Array.isArray(payload?.osintX) ? payload.osintX : []
  const add = (name, source, tag) => {
    const clean = cleanName(String(name || '').replace(/^@/, ''))
    const key = nameKey(clean)
    if (key.length < 2 || clean.length > 80 || seen.has(key)) return
    seen.add(key)
    const item = record({
      id: `org:ref:${key}`,
      kind: 'org',
      title: clean,
      summary: `Mentioned as ${source} in the published feed.`,
      source,
      tags: [tag],
      confidence: 0.5,
    })
    if (item) out.push(item)
  }
  for (const feature of features) add(feature?.properties?.source, 'news outlet', 'outlet')
  for (const post of posts) add(post?.account, 'X account', 'account')
  return out
}

function readVault() {
  try {
    const parsed = JSON.parse(localStorage.getItem(ACCOUNTS_KEY) || '{}')
    return Array.isArray(parsed?.vault) ? parsed.vault : []
  } catch { return [] }
}

/** The account vault: Firestore rows when signed in, the real local shape otherwise. */
function fromVault(vault) {
  const out = []
  for (const row of Array.isArray(vault) ? vault : []) {
    const location = row.location || row.payload?.location
    const item = record({
      id: `document:${row.id || row.url || row.title}`,
      kind: 'document',
      title: row.title || row.name,
      summary: row.summary || '',
      source: 'saved in vault',
      url: row.sourceUrl || row.url || row.link,
      lat: location?.lat,
      lon: location?.lon ?? location?.lng,
      t: atOf(row.createdAtMs, row.updatedAtMs),
      tags: row.tags,
      confidence: 0.6,
    })
    if (item) out.push(item)
  }
  return out
}

function pinPoint(row) {
  const geometry = typeof row.geometryJson === 'string' ? JSON.parse(row.geometryJson || '{}') : (row.geometryJson || {})
  const point = geometry?.coordinates
  const fallback = typeof row.geometry === 'object' ? row.geometry?.coordinates : null
  const coords = Array.isArray(point) && typeof point[0] === 'number' ? point : (Array.isArray(fallback) && typeof fallback[0] === 'number' ? fallback : null)
  const at = row.createdAtMs || (row.createdAt?.toMillis ? row.createdAt.toMillis() : null)
  return { point: coords, at }
}

function fromPins(pins) {
  const out = []
  for (const row of Array.isArray(pins) ? pins : []) {
    const { point, at } = pinPoint(row)
    const item = record({
      id: `pin:${row.id}`,
      kind: 'pin',
      title: row.title || row.label,
      summary: row.summary || row.description || row.note || '',
      source: row.ownerName || 'community pin',
      sourceId: row.id,
      url: row.url,
      lat: point ? num(point[1]) : null,
      lon: point ? num(point[0]) : null,
      t: atOf(at, row.updatedAtMs),
      tags: row.tags || [row.kind].filter(Boolean),
      confidence: 0.6,
    })
    if (item) out.push(item)
  }
  return out
}

function fromCases(userUid) {
  const out = []
  for (const row of localCases(userUid)) {
    const item = record({
      id: `case:${row.id}`,
      kind: 'case',
      title: row.title,
      summary: row.description || `${(row.nodes || []).length} items in this case`,
      source: 'my cases',
      sourceId: row.id,
      t: atOf(row.updatedAtMs, row.createdAtMs),
      tags: ['case'],
      confidence: 0.6,
      ref: { source: 'case', sourceId: row.id, url: '/batman/cases', caseId: row.id },
    })
    if (item) out.push(item)
  }
  return out
}

/* --------------------------------------------------------- live source state */

let entitiesPayload = null
let pins = []
let vault = []
let pinnedUid = null
let entityListener = null
let homeListener = null
/** The desk index the collector publishes, or null while there is none to read. */
let publishedIndex = null
let indexListener = null

/**
 * A published row is built on the server, so it carries no `ref` and no
 * `aliases`, and it writes its theater reason as a word rather than a phrase.
 * Fill those in here, so a record panel never shows a hole where a field is.
 */
function fromPublished(row) {
  if (!row?.id || !row.title) return null
  return {
    id: String(row.id),
    kind: KIND_IDS.has(row.kind) ? row.kind : 'document',
    title: String(row.title),
    summary: String(row.summary || ''),
    source: String(row.source || ''),
    sourceId: row.sourceId ? String(row.sourceId) : null,
    url: row.url || null,
    lat: num(row.lat),
    lon: num(row.lon),
    t: num(row.t),
    tags: (Array.isArray(row.tags) ? row.tags : []).map((tag) => String(tag)),
    risk: num(row.risk),
    riskLabel: row.riskLabel ? String(row.riskLabel) : null,
    confidence: Math.min(1, Math.max(0, num(row.confidence, 0.6))),
    theater: row.theater || 'global',
    theaterFrom: row.theaterFrom || 'published',
    theaterBecause: row.theaterBecause || null,
    aliases: [],
    // The key and the copies are what the record panel says "also reported by"
    // from, so they survive the trip out of the snapshot.
    canonicalKey: String(row.canonicalKey || row.id),
    alsoReportedBy: (Array.isArray(row.alsoReportedBy) ? row.alsoReportedBy : []).map((id) => String(id)),
    mentionKeys: (Array.isArray(row.mentions) ? row.mentions : []).map((key) => String(key)),
    ref: { source: row.source || 'published index', sourceId: row.sourceId || row.id, url: row.url || null },
  }
}

/** Read the published index once the manifest names it, and again on each version. */
function loadPublishedIndex() {
  return loadSnapshot('index').then((data) => {
    if (!data || !Array.isArray(data.records) || !data.records.length) return null
    if (publishedIndex && publishedIndex.builtAt && publishedIndex.builtAt === data.builtAt) {
      return publishedIndex
    }
    publishedIndex = data
    window.dispatchEvent(new CustomEvent('supermap:discovery-changed'))
    return publishedIndex
  }).catch(() => null)
}

/** Entities: published snapshot first, API cache second. Never an upstream call. */
export function startDiscoverySources() {
  startSnapshotPolling()
  // Articles, X posts and events come from the home snapshot, and signals from
  // the console. Without starting them the index holds entities only.
  startHomePolling()
  startConsole()
  if (!homeListener) {
    homeListener = subscribeHome(() => {
      window.dispatchEvent(new CustomEvent('supermap:discovery-changed'))
    })
  }
  if (!indexListener) {
    indexListener = subscribeSnapshot(({ state }) => {
      if (state !== 'ready') return
      loadPublishedIndex()
    })
  }
  if (!publishedIndex) loadPublishedIndex()
  if (!entityListener) {
    entityListener = subscribeSnapshot(({ state, manifest }) => {
      if (state !== 'ready' || !manifest?.sources?.entities?.file) return
      loadSnapshot('entities').then((data) => {
        if (data) { entitiesPayload = data; window.dispatchEvent(new CustomEvent('supermap:discovery-changed')) }
      }).catch(() => {})
    })
  }
  if (!entitiesPayload) {
    loadSnapshot('entities').then((data) => {
      if (data) { entitiesPayload = data; window.dispatchEvent(new CustomEvent('supermap:discovery-changed')) }
    }).catch(() => {})
    apiGetJson('/api/entities', { timeoutMs: 10000 }).then((res) => {
      if (res?.data?.entities) {
        entitiesPayload = res.data
        window.dispatchEvent(new CustomEvent('supermap:discovery-changed'))
      }
    }).catch(() => {})
  }
  return () => {}
}

/** Community pins use the real Firestore/local subscription. */
export function subscribePins(cb) {
  return subscribeCommunityPins((rows) => {
    pins = Array.isArray(rows) ? rows : []
    cb(pins)
  })
}

export function setDiscoveryVault(rows, uid) {
  vault = Array.isArray(rows) ? rows : readVault()
  pinnedUid = uid || null
}

export function readLocalVault() {
  return readVault()
}

const WEB_HITS_KEY = 'supermap.batman.webSearch.v1'

/**
 * The search hits the analyst kept.
 *
 * A web search is a click, never a source the index reaches for: only what was
 * stored here can appear as a record, and it stays after the tab is gone.
 */
export function readWebHits() {
  try {
    const parsed = JSON.parse(localStorage.getItem(WEB_HITS_KEY) || '[]')
    return Array.isArray(parsed) ? parsed.filter((row) => row && row.url) : []
  } catch {
    return []
  }
}

/** Keep one hit, so the tag facet and a filed case can still see it later. */
export function rememberWebHit(hit) {
  const url = String(hit?.url || '').trim()
  if (!url) return null
  const row = {
    url,
    title: String(hit.title || url).slice(0, 180),
    snippet: String(hit.snippet || hit.content || '').slice(0, 320),
    source: String(hit.source || 'Web search').slice(0, 60),
    tags: (Array.isArray(hit.tags) ? hit.tags : ['web']).slice(0, 8).map((tag) => String(tag).slice(0, 24)),
    t: Number.isFinite(Number(hit.t)) ? Number(hit.t) : Date.now(),
  }
  try {
    const rows = [row, ...readWebHits().filter((entry) => entry.url !== url)].slice(0, 40)
    localStorage.setItem(WEB_HITS_KEY, JSON.stringify(rows))
  } catch { /* private mode */ }
  return row
}

/** A stored hit becomes an ordinary record: a page, its source and its tags. */
function fromWebSearch(rows) {
  const out = []
  for (const row of rows) {
    const item = record({
      id: `web:${row.url}`,
      kind: 'document',
      title: row.title,
      summary: row.snippet || '',
      source: row.source || 'Web search',
      sourceId: row.url,
      url: row.url,
      t: row.t,
      tags: row.tags,
    })
    if (item) out.push(item)
  }
  return out
}

/**
 * "EMSC" and "emsc" are one outlet, the same way a place and its possessive
 * are one place: a source is folded onto its most published spelling.
 */
function foldSourceCase(records) {
  const spellings = new Map()
  for (const row of records) {
    if (!row.source) continue
    const key = row.source.toLowerCase()
    const entry = spellings.get(key) || new Map()
    entry.set(row.source, (entry.get(row.source) || 0) + 1)
    spellings.set(key, entry)
  }
  const best = new Map()
  for (const [key, entry] of spellings) {
    const pick = [...entry.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]
    if (pick) best.set(key, pick[0])
  }
  for (const row of records) {
    const pick = row.source ? best.get(row.source.toLowerCase()) : null
    if (pick) row.source = pick
  }
  return records
}

let cached = { key: '', records: [], fuse: null }

/** Build (or reuse) the index from the current store state. */
export function getDiscoveryIndex({ userUid = null, force = false } = {}) {
  const home = getHomeState().payload
  const consoleState = getConsoleState()
  const webHits = readWebHits()
  const key = JSON.stringify([
    publishedIndex?.builtAt || null,
    publishedIndex?.records?.length || 0,
    home?.savedAt || null,
    home?.news?.features?.length || 0,
    home?.osintX?.length || 0,
    home?.events?.events?.length || 0,
    consoleState.version || null,
    consoleState.computedAt || null,
    entitiesPayload?.exportedAt || null,
    entitiesPayload?.entities?.length || 0,
    pins.length,
    vault.length,
    userUid || pinnedUid || '',
    localCases(userUid).length,
    webHits.length,
  ])
  if (!force && cached.key === key) return cached
  // The published build is the desk's own answer, and the same rows ThielBot
  // Analysis answers from. What it cannot hold is a visitor's own vault, pins,
  // cases and live signals, so those are the only records added on top of it.
  const published = publishedIndex
    ? publishedIndex.records.map(fromPublished).filter(Boolean)
    : []
  const sources = published.length
    ? [
      ...published,
      ...fromCases(userUid),
      ...fromPins(pins),
      ...fromVault(vault),
      ...fromSignals(consoleState.signals),
      ...fromWebSearch(webHits),
    ]
    // Nothing published yet: build the same index in the browser, as before.
    : [
      ...fromCases(userUid),
      ...fromPins(pins),
      ...fromVault(vault),
      ...fromAttributedSources(home),
      ...fromEntities(entitiesPayload),
      ...fromSignals(consoleState.signals),
      ...fromHome(home),
      ...fromWebSearch(webHits),
    ]
  const deduped = new Map()
  for (const item of sources) {
    if (item && !deduped.has(item.id)) deduped.set(item.id, item)
  }
  const records = foldSourceCase([...deduped.values()].sort((a, b) => (b.t || 0) - (a.t || 0)))
  cached = {
    key,
    records,
    builtAt: Date.now(),
    // The published inverted index, when there is one: a query that misses in
    // Fuse but hits an exact token still finds its records.
    tokens: published.length ? (publishedIndex.tokens || null) : null,
    fuse: new Fuse(records, {
      keys: [
        { name: 'title', weight: 3 },
        { name: 'summary', weight: 1 },
        { name: 'source', weight: 1 },
        { name: 'tags', weight: 1.5 },
      ],
      threshold: 0.36,
      ignoreLocation: true,
      includeScore: true,
      minMatchCharLength: 2,
    }),
  }
  return cached
}

/** Plain query, no syntax: fuzzy on text, exact tokens on small facets. */
export function searchIndex(index, query, limit = 400) {
  const q = String(query || '').trim()
  if (!q) return []
  if (q.length < 2) {
    const needle = q.toLowerCase()
    return index.records
      .filter((row) => `${row.title} ${row.summary} ${row.tags.join(' ')}`.toLowerCase().includes(needle))
      .slice(0, limit)
  }
  // The published index says which records each word is in, which is what makes
  // a word common to a person's reports find the person as well as the reports.
  const words = q.toLowerCase().match(/[a-z0-9]{4,}/g) || []
  if (index.tokens && words.length) {
    const scores = new Map()
    const bump = (id, score) => scores.set(id, (scores.get(id) || 0) + score)
    for (const word of words) for (const id of index.tokens[word] || []) bump(id, 3)
    const needle = q.toLowerCase()
    for (const row of index.records) {
      if (`${row.title} ${row.summary}`.toLowerCase().includes(needle)) bump(row.id, 4)
    }
    // A place, person or organisation the query names also brings the records
    // that mention it, which is the same expansion the API answers with.
    const key = nameKey(q)
    const entity = index.records.find((row) => (
      ['person', 'org', 'location'].includes(row.kind) && nameKey(row.title) === key
    ))
    if (entity) {
      for (const row of index.records) {
        if ((row.mentionKeys || []).includes(key)) bump(row.id, 3)
      }
    }
    if (scores.size) {
      const byId = new Map(index.records.map((row) => [row.id, row]))
      return [...scores.entries()]
        .map(([id, score]) => ({ row: byId.get(id), score }))
        .filter((entry) => entry.row)
        .sort((a, b) => b.score - a.score || (b.row.t || 0) - (a.row.t || 0))
        .slice(0, limit)
        .map((entry) => entry.row)
    }
  }
  return index.fuse.search(q, { limit }).map((entry) => entry.item)
}

/** Facet counts are always computed from the scope the user has already chosen. */
export function facetCounts(records, field, filter = () => true) {
  const counts = new Map()
  for (const row of records) {
    if (!filter(row)) continue
    const values = Array.isArray(row[field]) ? row[field] : [row[field]]
    for (const value of values) {
      if (value == null || value === '') continue
      const key = String(value)
      counts.set(key, (counts.get(key) || 0) + 1)
    }
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
}

export function theaterLabel(id) {
  return REGIONS[id]?.label || REGION_OPTIONS.find((entry) => entry.id === id)?.label || id || 'Everywhere'
}

/** Shared entities/tags/theater/time: the "related objects" in a record panel. */
export function relatedObjects(index, object, limit = 6) {
  if (!object) return []
  const tags = new Set(object.tags || [])
  return index.records
    .filter((row) => row.id !== object.id)
    .map((row) => {
      let score = 0
      if (object.theater && row.theater === object.theater) score += 3
      if (object.source && row.source === object.source) score += 2
      for (const tag of row.tags || []) if (tags.has(tag)) score += 2
      if (object.t && row.t && Math.abs(object.t - row.t) <= 24 * 60 * 60 * 1000) score += 1
      return { row, score }
    })
    .filter((entry) => entry.score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.row)
}
