/**
 * Turn one OpenOSINT `--json` answer into case nodes. Pure: no network, no
 * Firebase, so it can be tested against saved command output.
 *
 * The CLI's JSON shape is not a stable, documented contract field by field, so
 * this walks whatever it returns: scalar leaves become nodes, a `url` next to a
 * value becomes that node's source link, and a new shape yields fewer nodes
 * rather than a crash. Everything is clipped before it reaches a case document.
 */
export const MAX_NODES = 120

/** Run bookkeeping and echoes of the request, never evidence. */
const SKIP_KEYS = new Set([
  'command', 'target', 'source', 'sourceUrl', 'source_url', 'ip', 'tool', 'timestamp',
])
/** The CLI writes "[DNS] A: ...", "[+] Registrar: ..." and "• ..." lines. */
const PREFIX = /^(?:\[[^\]]{1,12}\]|•|\*)\s*/
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:/

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9]((?:[a-z0-9-]{0,61})?[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})\.?$/i
const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/
const IPV6 = /^[0-9a-f:]+$/i

function isDomain(value) {
  return DOMAIN.test(value)
}
export function isIp(value) {
  if (IPV4.test(value)) return value.split('.').every((part) => Number(part) <= 255)
  return value.includes(':') && IPV6.test(value)
}

export function kindForValue(value) {
  const text = String(value || '').trim()
  if (EMAIL.test(text)) return 'person'
  if (isDomain(text) || isIp(text)) return 'org'
  if (/^https?:\/\//i.test(text)) return 'link'
  return 'text'
}

function stringLeaves(input, prefix = '', out = [], depth = 0, containers = []) {
  if (input && typeof input === 'object' && !Array.isArray(input)) containers.push(input)
  if (depth > 8 || out.length > 2400) return out
  if (Array.isArray(input)) {
    input.slice(0, 250).forEach((entry, index) => stringLeaves(entry, `${prefix}[${index}]`, out, depth + 1, containers))
    return out
  }
  if (input && typeof input === 'object') {
    for (const [key, value] of Object.entries(input)) {
      stringLeaves(value, prefix ? `${prefix}.${key}` : key, out, depth + 1, containers)
    }
    containers.pop()
    return out
  }
  if (input != null && input !== '') out.push({ path: prefix, value: String(input).trim(), containers: [...containers] })
  return out
}

/** The nearest `url`, `link` or `source` sibling, walking out of nested objects. */
function urlFor(containers = []) {
  for (const container of [...containers].reverse()) {
    for (const key of ['url', 'link', 'source', 'sourceUrl', 'source_url', 'href']) {
      if (typeof container?.[key] === 'string' && /^https?:\/\//i.test(container[key])) return container[key]
    }
  }
  return null
}

/** A `loc` pair, as ipinfo writes it: `52.3676,4.9041`. */
function parsePair(text) {
  const value = String(text || '').trim()
  const match = /^(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/.exec(value)
  if (!match) return null
  const lat = Number(match[1])
  const lon = Number(match[2])
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  return { lat, lon }
}

/** The first coordinate pair in the answer, and where it was written. */
function coordinatesFrom(leaves) {
  for (const leaf of leaves) {
    const pair = parsePair(leaf.value)
    if (pair) return { ...pair, containers: leaf.containers || [], key: leaf.path }
  }
  // ipinfo's `loc` is one string; other answers split the pair in two fields.
  const lat = leaves.find((leaf) => /(?:^|\.)(?:lat|latitude)$/i.test(leaf.path))
  const lon = leaves.find((leaf) => /(?:^|\.)(?:lon|lng|longitude)$/i.test(leaf.path))
  if (!lat || !lon) return null
  const pair = parsePair(`${lat.value},${lon.value}`)
  if (!pair) return null
  return { ...pair, containers: lon.containers || [], key: lat.path }
}

/**
 * One node stands where the answer says the target is, titled with the place it
 * names. A case's map only ever places an item: the coordinates come from a
 * public lookup here, so the map itself looks nothing up.
 */
function placeFromLeaves(command, leaves, target) {
  const found = coordinatesFrom(leaves)
  if (!found) return null
  const field = (pattern) => {
    for (const leaf of leaves) {
      const key = leaf.path.split('.').pop().replace(/\[\d+\]/g, '')
      if (!pattern.test(key)) continue
      const value = cleanValue(leaf.value)
      if (value) return value
    }
    return ''
  }
  const city = field(/^city$/i)
  const country = field(/^country$/i)
  const title = [city, country].filter(Boolean).join(', ')
    || String(target || '').trim()
    || 'Coordinates'
  return {
    id: `oo-${command}-location`,
    kind: 'location',
    title: title.slice(0, 180),
    lat: found.lat,
    lon: found.lon,
    data: {
      command: String(command || ''),
      key: String(found.key || 'loc').slice(0, 120),
      ...(city ? { city } : {}),
      ...(country ? { country } : {}),
    },
    confidence: 0.6,
    source: `OpenOSINT · ${command}`,
    ref: { url: urlFor(found.containers) },
  }
}

/** Parse stdout that may carry a human heading or a log line before the JSON. */
function parseOutput(json) {
  if (typeof json !== 'string') return json
  const text = json.trim()
  const start = text.search(/[[{]/)
  if (start < 0) return null
  try {
    return JSON.parse(text.slice(start))
  } catch {
    // A human `[SCAN RESULTS]` heading can precede the JSON body.
    const bodyStart = text.indexOf('\n')
    if (bodyStart < 0) return null
    const body = text.slice(bodyStart + 1).trim()
    if (!/^[[{]/.test(body)) return null
    try {
      return JSON.parse(body)
    } catch {
      return null
    }
  }
}

/**
 * Strip the CLI's line markers and drop what is not evidence: a heading over
 * the lines that follow, the run's timestamp, tool notes, punctuation stubs.
 */
function cleanValue(raw) {
  const text = String(raw || '').trim()
  if (text.startsWith('[*]')) return ''
  const value = text.replace(PREFIX, '').trim()
  if (value.length < 2 || value.length > 700) return ''
  if (value.endsWith(':')) return ''
  if (ISO_TIME.test(value)) return ''
  // No letters at all means a counter, a score or a stub — an IP address is the
  // exception, and the one bare number worth keeping.
  if (!/[a-z]/i.test(value) && kindForValue(value) !== 'org') return ''
  return value
}

/**
 * An exposure report answers with graded findings. The DNS plumbing it walked
 * to reach them is not evidence, so only the findings become nodes.
 */
function findingNodes(command, findings) {
  const nodes = []
  const seen = new Set()
  for (const finding of findings) {
    const title = String(finding?.title || '').trim()
    if (!title) continue
    const severity = String(finding?.severity || '').trim().toUpperCase()
    const label = (severity ? `${severity}: ${title}` : title).slice(0, 180)
    const key = label.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    nodes.push({
      id: `oo-${command}-${nodes.length}`,
      kind: 'text',
      title: label,
      data: {
        command: String(command || ''),
        key: String(finding.id || finding.category || '').slice(0, 120),
        ...(finding.evidence ? { evidence: String(finding.evidence).slice(0, 400) } : {}),
      },
      confidence: 0.6,
      source: `OpenOSINT · ${command}`,
      ref: { url: urlFor([finding]) },
    })
    if (nodes.length >= MAX_NODES) break
  }
  return nodes
}

/**
 * @param {string} command  the OpenOSINT subcommand that produced this output
 * @param {string|object|Array} json  parsed output, or the raw stdout text
 * @param {string} target  the requested target, used to skip echoing the input
 */
export function nodesFromCommand(command, json, target = '') {
  const parsed = parseOutput(json)
  if (parsed == null) return []
  if (Array.isArray(parsed.findings)) return findingNodes(command, parsed.findings)

  // The CLI answers with `{ tool, target, timestamp, results: [...], error }`.
  const body = Array.isArray(parsed.results) ? parsed.results : parsed

  const leaves = stringLeaves(body)
  const nodes = []
  const seen = new Set()
  // A place leads the answer it was found in, so the map opens on the target.
  const place = placeFromLeaves(command, leaves, target)
  if (place) {
    nodes.push(place)
    seen.add(`${place.kind}:${place.title.toLowerCase()}`)
  }
  const wantedTarget = String(target || '').trim().toLowerCase()
  for (const leaf of leaves) {
    const lastKey = leaf.path.split('.').pop().replace(/\[\d+\]/g, '')
    if (SKIP_KEYS.has(lastKey)) continue
    const value = cleanValue(leaf.value)
    if (!value) continue
    if (value.toLowerCase() === wantedTarget) continue
    if (/^(true|false|null|none|n\/a|unknown|ok|pass|fail)$/i.test(value)) continue
    // Bare numbers (counts, ports, scores) are context, not evidence items.
    if (/^-?\d+(?:\.\d+)?$/.test(value)) continue
    const kind = kindForValue(value)
    const title = value.slice(0, 180)
    const key = `${kind}:${title.toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    nodes.push({
      id: `oo-${command}-${nodes.length}`,
      kind,
      title,
      data: { command: String(command || ''), key: leaf.path.slice(0, 120) },
      confidence: 0.5,
      source: `OpenOSINT · ${command}`,
      ref: { url: urlFor(leaf.containers || []) },
    })
    if (nodes.length >= MAX_NODES) break
  }
  return nodes
}

/** Merge several commands' answers, keeping the first copy of each item. */
export function mergeCommandNodes(entries, target = '') {
  const merged = []
  const seen = new Set()
  for (const entry of entries || []) {
    const nodes = nodesFromCommand(entry.command, entry.output ?? entry.json, entry.target ?? target)
    for (const node of nodes) {
      const key = `${node.kind}:${node.title.toLowerCase()}`
      if (seen.has(key)) continue
      seen.add(key)
      merged.push({ ...node, id: `oo-${merged.length}` })
      if (merged.length >= MAX_NODES) return merged
    }
  }
  return merged
}
