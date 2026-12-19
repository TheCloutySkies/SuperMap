/**
 * Batman cases — the shape of a case, and the conversions every surface needs.
 *
 * A case is one Firestore document (private by default), with a local copy so a
 * slow or failed write never blanks a board. The document has a hard 1 MiB cap,
 * so nodes and edges are capped here and a heavy field (an article body, a photo)
 * is stored as a reference, never as content.
 */

export const SCHEMA_VERSION = 1

/** Lucide component names — icons are rendered by lucide-react, never emoji. */
export const NODE_KINDS = [
  { id: 'person', label: 'Person', icon: 'User', color: '#4a90d9' },
  { id: 'org', label: 'Organisation', icon: 'Building2', color: '#93c5fd' },
  { id: 'article', label: 'Article', icon: 'FileText', color: '#8b9bb4' },
  { id: 'event', label: 'Event', icon: 'MapPin', color: '#facc15' },
  { id: 'xpost', label: 'X post', icon: 'AtSign', color: '#22d3ee' },
  { id: 'text', label: 'Note', icon: 'StickyNote', color: '#9aa7b4' },
  { id: 'link', label: 'Link', icon: 'Link2', color: '#60a5fa' },
  { id: 'location', label: 'Location', icon: 'Globe', color: '#57e389' },
  { id: 'image', label: 'Image', icon: 'Image', color: '#e879f9' },
  { id: 'aircraft', label: 'Aircraft', icon: 'Plane', color: '#a78bfa' },
  { id: 'vessel', label: 'Vessel', icon: 'Ship', color: '#fb923c' },
  { id: 'signal', label: 'Signal', icon: 'Radio', color: '#ff3b5c' },
]

export const NODE_KIND_IDS = NODE_KINDS.map((kind) => kind.id)

export function kindMeta(id) {
  return NODE_KINDS.find((kind) => kind.id === id) || NODE_KINDS.find((kind) => kind.id === 'text')
}

export const EDGE_TYPES = [
  { id: 'supports', label: 'Supports', color: '#57e389' },
  { id: 'contradicts', label: 'Contradicts', color: '#ff3b5c' },
  { id: 'mentions', label: 'Mentions', color: '#93c5fd' },
  { id: 'located-at', label: 'Located at', color: '#facc15' },
  { id: 'part-of', label: 'Part of', color: '#a78bfa' },
  { id: 'leads-to', label: 'Leads to', color: '#22d3ee' },
  { id: 'same-as', label: 'Same as', color: '#e879f9' },
  { id: 'related', label: 'Related', color: '#8b9bb4' },
]

export function edgeMeta(id) {
  return EDGE_TYPES.find((type) => type.id === id) || EDGE_TYPES[EDGE_TYPES.length - 1]
}

export const CASE_LIMITS = {
  nodes: 400,
  edges: 800,
  dataBytes: 2048,
  warnBytes: 900 * 1024,
}

let counter = 0

export function newId(prefix = 'n') {
  counter += 1
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return `${prefix}-${crypto.randomUUID().slice(0, 8)}`
  return `${prefix}-${Date.now().toString(36)}-${counter}`
}

/** Keep a node's own data small: JSON-safe, strings trimmed, 2 KB at most. */
export function trimData(data) {
  if (!data || typeof data !== 'object') return {}
  const out = {}
  let budget = CASE_LIMITS.dataBytes
  for (const [key, value] of Object.entries(data)) {
    if (value == null) continue
    const text = typeof value === 'string' ? value.trim() : JSON.stringify(value)
    if (!text) continue
    const room = budget - key.length - 4
    if (room <= 8) break
    out[key] = text.length > room ? text.slice(0, room) : (typeof value === 'string' ? text : value)
    budget -= key.length + String(out[key]).length + 4
  }
  return out
}

/** A number the item actually carries, or null: `Number(null)` is 0, not "no value". */
function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

export function nodeOf({
  kind = 'text',
  title = '',
  ref = null,
  data = {},
  lat = null,
  lon = null,
  t = null,
  tags = [],
  confidence = 0.6,
  note = '',
  x = null,
  y = null,
} = {}) {
  return {
    id: newId('n'),
    kind: NODE_KIND_IDS.includes(kind) ? kind : 'text',
    title: String(title || '').trim().slice(0, 180) || 'Untitled',
    ref: ref && (ref.url || ref.source || ref.canonicalKey) ? {
      source: String(ref.source || '').slice(0, 60),
      sourceId: ref.sourceId ? String(ref.sourceId).slice(0, 120) : null,
      url: ref.url ? String(ref.url).slice(0, 500) : null,
      // The desk's own key for the thing: two copies of one record filed from
      // different doors are the same node, not two.
      canonicalKey: ref.canonicalKey ? String(ref.canonicalKey).slice(0, 200) : null,
    } : null,
    data: trimData(data),
    lat: numberOrNull(lat),
    lon: numberOrNull(lon),
    t: numberOrNull(t),
    tags: Array.isArray(tags) ? tags.slice(0, 8).map((tag) => String(tag).slice(0, 24)) : [],
    confidence: Math.min(1, Math.max(0, numberOrNull(confidence) ?? 0.6)),
    note: String(note || '').slice(0, 500),
    x: numberOrNull(x),
    y: numberOrNull(y),
  }
}

export function edgeOf({
  from,
  to,
  type = 'related',
  direction = 'directed',
  confidence = 0.6,
  note = '',
} = {}) {
  return {
    id: newId('e'),
    from,
    to,
    type: EDGE_TYPES.some((entry) => entry.id === type) ? type : 'related',
    direction: direction === 'undirected' ? 'undirected' : 'directed',
    confidence: Math.min(1, Math.max(0, Number(confidence) || 0.6)),
    note: String(note || '').slice(0, 300),
  }
}

/** The node kind a source item becomes when it is sent to a case. */
export function kindForItem(item) {
  const type = String(item?.type || item?.kind || '').toLowerCase()
  // A kind both lists share is kept as it is: a person filed from the record
  // panel is a person in the case, not a note about one. Without this, "text"
  // matched the x/tweet rule below and was filed as an X post.
  if (NODE_KIND_IDS.includes(type)) return type
  // The desk's own ids that are not node kinds still name a thing.
  if (type.includes('pin') || type.includes('place')) return 'location'
  if (type === 'case') return item?.url ? 'link' : 'text'
  if (type.includes('xpost') || type.includes('tweet') || type.includes('twitter') || type.includes('post')) return 'xpost'
  if (type.includes('aircraft')) return 'aircraft'
  if (type.includes('ship') || type.includes('vessel')) return 'vessel'
  if (type.includes('event') || type.includes('conflict')) return 'event'
  if (type.includes('signal')) return 'signal'
  if (type.includes('video')) return 'link'
  if (type.includes('news') || type.includes('article') || type.includes('document') || item?.url) return 'article'
  return 'text'
}

/** What a source item becomes: used to label the picker before a node exists. */
export function cleanItemForNode(item) {
  return {
    kind: kindForItem(item),
    title: String(item?.title || item?.name || '').slice(0, 180),
    url: item?.url || item?.link || null,
  }
}

/** Any item from any surface → a node with its reference and trimmed fields. */
export function nodeFromItem(item, kind) {
  const resolved = NODE_KIND_IDS.includes(kind) ? kind : kindForItem(item)
  const lat = Number(item?.lat ?? item?.latitude ?? item?.coordinates?.[1])
  const lon = Number(item?.lon ?? item?.lng ?? item?.longitude ?? item?.coordinates?.[0])
  const t = Number(item?.t ?? item?.timestampMs ?? item?.createdAtMs)
    || Date.parse(item?.timestamp || item?.pubDate || item?.date || '')
  return nodeOf({
    kind: resolved,
    title: item?.title || item?.name || item?.summary || 'Untitled',
    ref: {
      source: item?.source || item?.feed || item?.type || 'site',
      sourceId: item?.id || item?.guid || null,
      url: item?.url || item?.link || null,
      canonicalKey: item?.canonicalKey || item?.ref?.canonicalKey || null,
    },
    data: {
      summary: item?.summary || item?.description || item?.contentSnippet || '',
      source: item?.source || '',
      category: item?.category || '',
      // A news record carries the desk's rubric as `risk`; a signal carries a
      // score. Both land in the node's one score field.
      score: item?.score ?? item?.threatScore ?? item?.risk ?? null,
    },
    lat: Number.isFinite(lat) ? lat : null,
    lon: Number.isFinite(lon) ? lon : null,
    t: Number.isFinite(t) && t > 0 ? t : null,
    tags: item?.tags || [],
    confidence: numberOrNull(item?.confidence) ?? 0.6,
  })
}

export function emptyCase({ ownerUid, title = 'Untitled case', description = '' } = {}) {
  const now = Date.now()
  return {
    id: newId('case'),
    ownerUid: ownerUid || 'local',
    title: String(title || 'Untitled case').slice(0, 120),
    description: String(description || '').slice(0, 600),
    visibility: 'private',
    shareToken: null,
    memberUids: [ownerUid || 'local'],
    nodes: [],
    edges: [],
    map: { center: [10, 20], zoom: 1.6, basemapId: 'dark-matter' },
    report: { title: '', body: '', sections: [], evidenceNodeIds: [] },
    aiNotes: [],
    createdAtMs: now,
    updatedAtMs: now,
    schemaVersion: SCHEMA_VERSION,
  }
}

export function caseBytes(caseDoc) {
  try {
    return new Blob([JSON.stringify(caseDoc)]).size
  } catch {
    return JSON.stringify(caseDoc).length
  }
}

/** Refuse what the document cap cannot hold; warn before it gets there. */
export function caseGuard(caseDoc) {
  const nodes = caseDoc?.nodes?.length || 0
  const edges = caseDoc?.edges?.length || 0
  if (nodes > CASE_LIMITS.nodes) return { ok: false, error: `A case holds ${CASE_LIMITS.nodes} items; this one has ${nodes}.` }
  if (edges > CASE_LIMITS.edges) return { ok: false, error: `A case holds ${CASE_LIMITS.edges} links; this one has ${edges}.` }
  const bytes = caseBytes(caseDoc)
  if (bytes > CASE_LIMITS.warnBytes) return { ok: false, error: `This case is ${Math.round(bytes / 1024)} KB, near the 1 MB document limit. Split it.` }
  return { ok: true, bytes }
}

function stamp(ms) {
  const at = Number(ms)
  if (!Number.isFinite(at) || at <= 0) return ''
  return new Date(at).toISOString().slice(0, 16).replace('T', ' ')
}

/** The case as a Markdown report: the grown-up export of the board. */
export function caseMarkdown(caseDoc) {
  const nodes = caseDoc?.nodes || []
  const edges = caseDoc?.edges || []
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const lines = [`# ${caseDoc?.title || 'Untitled case'}`, '']
  if (caseDoc?.description) lines.push(caseDoc.description, '')
  lines.push(`_${nodes.length} items · ${edges.length} links · updated ${new Date(caseDoc?.updatedAtMs || Date.now()).toISOString().slice(0, 10)}_`, '')
  if (caseDoc?.report?.body) lines.push('## Summary', '', caseDoc.report.body, '')
  for (const kind of NODE_KINDS) {
    const group = nodes.filter((node) => node.kind === kind.id)
    if (!group.length) continue
    lines.push(`## ${kind.label}s`, '')
    for (const node of group) {
      const when = stamp(node.t)
      const confidence = Number.isFinite(node.confidence) ? ` · confidence ${Math.round(node.confidence * 100)}%` : ''
      lines.push(`- **${node.title}**${when ? ` — ${when}` : ''}${confidence}`)
      // A note's own text is already its title; only a second line is new.
      if (node.note && node.note !== node.title) lines.push(`  - ${node.note}`)
      if (node.ref?.url) lines.push(`  - ${node.ref.url}`)
    }
    lines.push('')
  }
  if (edges.length) {
    lines.push('## Links', '')
    for (const edge of edges) {
      lines.push(`- ${byId.get(edge.from)?.title || edge.from} → ${edgeMeta(edge.type).label.toLowerCase()} → ${byId.get(edge.to)?.title || edge.to} (${Math.round((edge.confidence || 0) * 100)}%)`)
      // The note is the finding: without it the line is only a shape.
      if (edge.note) lines.push(`  - ${edge.note}`)
    }
    lines.push('')
  }
  return lines.join('\n')
}

/** Pins and links as GeoJSON, so the board can be opened in any GIS. */
export function caseGeoJson(caseDoc) {
  const nodes = caseDoc?.nodes || []
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const features = []
  for (const node of nodes) {
    if (!Number.isFinite(node.lat) || !Number.isFinite(node.lon)) continue
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [node.lon, node.lat] },
      properties: { id: node.id, kind: node.kind, title: node.title, note: node.note || null, t: node.t, url: node.ref?.url || null },
    })
  }
  for (const edge of caseDoc?.edges || []) {
    const a = byId.get(edge.from)
    const b = byId.get(edge.to)
    if (!a || !b) continue
    if (![a.lat, a.lon, b.lat, b.lon].every(Number.isFinite)) continue
    features.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [[a.lon, a.lat], [b.lon, b.lat]] },
      properties: { id: edge.id, type: edge.type, confidence: edge.confidence, note: edge.note || '' },
    })
  }
  return { type: 'FeatureCollection', features }
}

/** The same pins and links as KML, for Google Earth and ATAK. */
export function caseKml(caseDoc) {
  const esc = (value) => String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const nodes = caseDoc?.nodes || []
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const placemarks = nodes
    .filter((node) => Number.isFinite(node.lat) && Number.isFinite(node.lon))
    .map((node) => `    <Placemark><name>${esc(node.title)}</name><description>${esc(node.note || node.ref?.url || '')}</description><Point><coordinates>${node.lon},${node.lat},0</coordinates></Point></Placemark>`)
  const lines = (caseDoc?.edges || [])
    .map((edge) => {
      const a = byId.get(edge.from)
      const b = byId.get(edge.to)
      if (!a || !b) return null
      if (![a.lat, a.lon, b.lat, b.lon].every(Number.isFinite)) return null
      return `    <Placemark><name>${esc(edgeMeta(edge.type).label)}</name><description>${esc(edge.note || '')}</description><LineString><coordinates>${a.lon},${a.lat},0 ${b.lon},${b.lat},0</coordinates></LineString></Placemark>`
    })
    .filter(Boolean)
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<kml xmlns="http://www.opengis.net/kml/2.2">',
    '  <Document>',
    `    <name>${esc(caseDoc?.title || 'Batman Mode case')}</name>`,
    ...placemarks,
    ...lines,
    '  </Document>',
    '</kml>',
  ].join('\n')
}
