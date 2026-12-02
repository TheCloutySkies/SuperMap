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

/**
 * @param {string} command  the OpenOSINT subcommand that produced this output
 * @param {string|object|Array} json  parsed output, or the raw stdout text
 * @param {string} target  the requested target, used to skip echoing the input
 */
export function nodesFromCommand(command, json, target = '') {
  let parsed = json
  if (typeof json === 'string') {
    const text = json.trim()
    const start = text.search(/[[{]/)
    if (start < 0) return []
    try {
      parsed = JSON.parse(text.slice(start))
    } catch {
      // A human `[SCAN RESULTS]` heading can precede the JSON body.
      const bodyStart = text.indexOf('\n')
      if (bodyStart < 0) return []
      const body = text.slice(bodyStart + 1).trim()
      if (!/^[[{]/.test(body)) return []
      try {
        parsed = JSON.parse(body)
      } catch {
        return []
      }
    }
  }
  if (parsed == null) return []

  const nodes = []
  const seen = new Set()
  const wantedTarget = String(target || '').trim().toLowerCase()
  for (const leaf of stringLeaves(parsed)) {
    const value = leaf.value
    const lastKey = leaf.path.split('.').pop().replace(/\[\d+\]/g, '')
    if (['command', 'target', 'source', 'sourceUrl', 'source_url', 'ip'].includes(lastKey)) continue
    if (!value || value.length < 2 || value.length > 700) continue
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
