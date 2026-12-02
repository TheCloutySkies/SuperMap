/**
 * Turn one ThreatFox answer into case nodes. Pure: no network, no Firebase, so
 * it can be tested against saved answers.
 *
 * ThreatFox answers `search_ioc` and `search_hash` the same way, with
 * `{ query_status: 'ok', data: [...] }`: one row per indicator, naming the
 * malware family that uses it, how confident the report is, and the samples
 * MalwareBazaar holds. `no_results` is an answer too, not a failure. Everything
 * is clipped before it reaches a case document, and an address or a domain keeps
 * its hostname so the case's map can place it.
 */
export const MAX_NODES = 120
export const MAX_SAMPLES = 12

/** Parse an answer that may arrive as the response text or already parsed. */
function parseOutput(json) {
  if (json && typeof json === 'object') return json
  if (typeof json !== 'string') return null
  const start = json.search(/[[{]/)
  if (start < 0) return null
  try {
    return JSON.parse(json.slice(start))
  } catch {
    return null
  }
}

function clip(value, max = 180) {
  return String(value == null ? '' : value).trim().slice(0, max)
}

/** ThreatFox answers with `"tags": ["CobaltStrike", "exe"]` or `null`. */
function tagList(tags) {
  const list = Array.isArray(tags) ? tags : String(tags || '').split(',')
  return list.map((tag) => clip(tag, 24)).filter(Boolean).slice(0, 8)
}

/**
 * The case's node kinds carry a colour and an icon, so an indicator is filed as
 * what it is: an address or a domain is a host, a URL is a link, a hash is text.
 */
function iocKind(iocType) {
  const type = String(iocType || '').toLowerCase()
  if (type === 'url') return 'link'
  if (type === 'domain' || type === 'ip' || type === 'ip:port' || type === 'hostname') return 'org'
  return 'text'
}

/** ThreatFox reports confidence 0-100; a case link reads 0-1. */
function confidenceOf(level) {
  const value = Number(level)
  if (!Number.isFinite(value) || value <= 0) return 0.6
  return Math.min(1, Math.max(0.1, value / 100))
}

/** One bucket per malware family, so six IOCs of one family are one item. */
function addFamily(families, row) {
  const key = clip(row?.malware_printable || row?.malware, 120).toLowerCase()
  if (!key) return
  const seen = clip(row?.first_seen, 60)
  const last = clip(row?.last_seen, 60)
  const existing = families.get(key)
  if (existing) {
    existing.iocs += 1
    if (seen && (!existing.firstSeen || seen < existing.firstSeen)) existing.firstSeen = seen
    if (last && (!existing.lastSeen || last > existing.lastSeen)) existing.lastSeen = last
    return
  }
  families.set(key, {
    title: clip(row?.malware_printable || row?.malware, 120),
    family: clip(row?.malware, 120),
    alias: clip(row?.malware_alias, 160),
    malpedia: clip(row?.malware_malpedia, 500),
    threatType: clip(row?.threat_type, 60),
    iocs: 1,
    firstSeen: seen,
    lastSeen: last,
  })
}

/** One bucket per sample hash: an IOC's samples arrive with each of its rows. */
function addSamples(samples, row) {
  for (const sample of (row?.malware_samples || [])) {
    const sha256 = clip(sample?.sha256_hash, 64).toLowerCase()
    const md5 = clip(sample?.md5_hash, 32).toLowerCase()
    const key = sha256 || md5
    if (!key || samples.has(key) || samples.size >= MAX_SAMPLES) continue
    samples.set(key, {
      sha256,
      md5,
      seen: clip(sample?.time_stamp, 60),
      bazaar: clip(sample?.malware_bazaar, 500),
    })
  }
}

/**
 * @param {string|object} json  the answer text, or it already parsed
 * @param {string} target  the requested indicator, used when a row names none
 */
export function nodesFromThreatFox(json, target = '') {
  const parsed = parseOutput(json)
  if (!parsed) return []
  const state = String(parsed.query_status || '').toLowerCase()
  if (state === 'no_results') return []
  // abuse.ch refuses a bad Auth-Key or an unsupported query as a query status;
  // that is a failed request, never a quiet empty answer.
  if (state !== 'ok') throw new Error(`ThreatFox answered "${state || 'nothing'}"`)
  const rows = Array.isArray(parsed.data) ? parsed.data : []
  const nodes = []
  const families = new Map()
  const samples = new Map()

  rows.forEach((row, index) => {
    const ioc = clip(row?.ioc || (index === 0 ? target : ''), 500)
    const manner = clip(row?.ioc_type, 40)
    addFamily(families, row)
    addSamples(samples, row)
    if (!ioc) return
    const malware = clip(row?.malware_printable || row?.malware, 120)
    const level = Number(row?.confidence_level)
    nodes.push({
      id: `tf-ioc-${index}`,
      kind: iocKind(manner),
      title: ioc.slice(0, 180),
      data: {
        source: 'ThreatFox',
        ...(manner ? { iocType: manner } : {}),
        ...(row?.threat_type ? { threatType: clip(row.threat_type, 60) } : {}),
        ...(malware ? { malware } : {}),
        ...(Number.isFinite(level) ? { confidence: String(level) } : {}),
        ...(row?.first_seen ? { firstSeen: clip(row.first_seen, 60) } : {}),
        ...(row?.last_seen ? { lastSeen: clip(row.last_seen, 60) } : {}),
      },
      tags: tagList(row?.tags),
      confidence: confidenceOf(row?.confidence_level),
      source: 'ThreatFox · indicator',
      ref: row?.reference ? { url: clip(row.reference, 500) } : null,
    })
  })

  for (const family of families.values()) {
    if (nodes.length >= MAX_NODES) break
    nodes.push({
      id: `tf-family-${nodes.length}`,
      kind: 'signal',
      title: family.title.slice(0, 180),
      data: {
        source: 'ThreatFox',
        ...(family.family ? { family: family.family } : {}),
        ...(family.alias ? { alias: family.alias } : {}),
        ...(family.threatType ? { threatType: family.threatType } : {}),
        indicators: String(family.iocs),
        ...(family.firstSeen ? { firstSeen: family.firstSeen } : {}),
        ...(family.lastSeen ? { lastSeen: family.lastSeen } : {}),
      },
      confidence: 0.7,
      source: 'ThreatFox · malware',
      ref: family.malpedia ? { url: family.malpedia } : null,
    })
  }

  for (const sample of samples.values()) {
    if (nodes.length >= MAX_NODES) break
    const title = sample.sha256 || sample.md5
    nodes.push({
      id: `tf-sample-${nodes.length}`,
      kind: 'text',
      title,
      data: {
        source: 'ThreatFox',
        ...(sample.md5 ? { md5: sample.md5 } : {}),
        ...(sample.sha256 ? { sha256: sample.sha256 } : {}),
        ...(sample.seen ? { seen: sample.seen } : {}),
      },
      confidence: 0.6,
      source: 'ThreatFox · sample',
      ref: { url: sample.bazaar || `https://bazaar.abuse.ch/sample/${sample.sha256 || sample.md5}/` },
    })
  }

  return nodes.slice(0, MAX_NODES)
}
