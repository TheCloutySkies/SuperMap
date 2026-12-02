/**
 * Turn one URLhaus answer into case nodes. Pure: no network, no Firebase, so it
 * can be tested against saved answers.
 *
 * abuse.ch answers with `{ query_status: 'ok', ... }`: a host answer lists the
 * URLs that were reported against it, and a URL answer lists the payloads it
 * served. `no_results` is an answer too, not a failure. Everything is clipped
 * before it reaches a case document, and a host keeps its hostname so the case's
 * map can place it.
 */
export const MAX_NODES = 120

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

/** URLhaus answers with `"tags": ["elf", "mozi"]` or one comma-separated line. */
function tagList(tags) {
  const list = Array.isArray(tags) ? tags : String(tags || '').split(',')
  return list.map((tag) => clip(tag, 24)).filter(Boolean).slice(0, 8)
}

/** A host that served signed malware: the host and the URLs filed against it. */
function hostNodes(json, target) {
  const nodes = []
  const reference = clip(json.urlhaus_reference, 500)
  const host = clip(json.host || target)
  if (host) {
    const blacklists = json.blacklists && typeof json.blacklists === 'object'
      ? Object.entries(json.blacklists)
        .map(([name, state]) => `${name}:${clip(state, 24)}`)
        .join(' ')
        .slice(0, 200)
      : ''
    nodes.push({
      id: 'uh-host',
      kind: 'org',
      title: host.slice(0, 180),
      data: {
        source: 'URLhaus',
        ...(json.firstseen ? { firstSeen: clip(json.firstseen, 60) } : {}),
        ...(json.url_count ? { urlCount: clip(json.url_count, 20) } : {}),
        ...(blacklists ? { blacklists } : {}),
      },
      confidence: 0.7,
      source: 'URLhaus · host',
      ref: reference ? { url: reference } : null,
    })
  }
  const seen = new Set()
  for (const row of (json.urls || [])) {
    const url = clip(row?.url, 500)
    if (!url || seen.has(url.toLowerCase())) continue
    seen.add(url.toLowerCase())
    const status = clip(row?.url_status, 40)
    nodes.push({
      id: `uh-url-${nodes.length}`,
      kind: 'link',
      title: url.slice(0, 180),
      data: {
        source: 'URLhaus',
        url,
        ...(status ? { status } : {}),
        ...(row?.threat ? { threat: clip(row.threat, 60) } : {}),
        ...(row?.date_added ? { dateAdded: clip(row.date_added, 60) } : {}),
      },
      tags: tagList(row?.tags),
      confidence: status === 'online' ? 0.7 : 0.6,
      source: 'URLhaus · host',
      ref: { url: clip(row?.urlhaus_reference, 500) || reference || url },
    })
    if (nodes.length >= MAX_NODES) break
  }
  return nodes
}

/** One reported URL and the payloads it served. */
function urlNodes(json, target) {
  const nodes = []
  const url = clip(json.url || target, 500)
  const reference = clip(json.urlhaus_reference, 500)
  if (url) {
    nodes.push({
      id: 'uh-url',
      kind: 'link',
      title: url.slice(0, 180),
      data: {
        source: 'URLhaus',
        url,
        ...(json.url_status ? { status: clip(json.url_status, 40) } : {}),
        ...(json.threat ? { threat: clip(json.threat, 60) } : {}),
        ...(json.date_added ? { dateAdded: clip(json.date_added, 60) } : {}),
      },
      tags: tagList(json.tags),
      confidence: 0.7,
      source: 'URLhaus · url',
      ref: reference ? { url: reference } : { url },
    })
  }
  const seen = new Set()
  for (const payload of (json.payloads || [])) {
    const name = clip(payload?.filename || payload?.signature)
    if (!name || seen.has(name.toLowerCase())) continue
    seen.add(name.toLowerCase())
    nodes.push({
      id: `uh-payload-${nodes.length}`,
      kind: 'text',
      title: name.slice(0, 180),
      data: {
        source: 'URLhaus',
        ...(payload?.response_size ? { size: clip(payload.response_size, 40) } : {}),
        ...(payload?.signature ? { signature: clip(payload.signature, 60) } : {}),
      },
      confidence: 0.6,
      source: 'URLhaus · url',
      ref: reference ? { url: reference } : { url },
    })
    if (nodes.length >= MAX_NODES) break
  }
  return nodes
}

/**
 * @param {string} targetType  `host` or `url`, the API endpoint that answered
 * @param {string|object} json  the answer text, or it already parsed
 * @param {string} target  the requested host or URL, used to skip an empty echo
 */
export function nodesFromUrlhaus(targetType, json, target = '') {
  const parsed = parseOutput(json)
  if (!parsed) return []
  const state = String(parsed.query_status || '').toLowerCase()
  if (state === 'no_results') return []
  // abuse.ch refuses a bad Auth-Key, an unsupported endpoint or a bad host as a
  // query status; that is a failed request, never a quiet empty answer.
  if (state !== 'ok') throw new Error(`URLhaus answered "${state || 'nothing'}"`)
  const nodes = String(targetType) === 'url' ? urlNodes(parsed, target) : hostNodes(parsed, target)
  return nodes.slice(0, MAX_NODES)
}
