/**
 * The one place popup HTML is escaped.
 *
 * MapLibre popups take an HTML string, so every value that came from a feed, a
 * pin or a third-party layer has to be escaped before it is interpolated: a
 * headline title is attacker-influenced text.
 */
const ENTITIES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ENTITIES[char])
}

/**
 * A URL safe to put in `href`/`src`: http, https and mailto only, so a feed
 * cannot hand the popup a `javascript:` link. Anything else becomes an empty
 * string, and the caller renders no link at all.
 */
export function attrSafeUrl(value) {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  let parsed
  try {
    parsed = new URL(raw, 'https://supermap.invalid/')
  } catch {
    return ''
  }
  if (!['http:', 'https:', 'mailto:'].includes(parsed.protocol)) return ''
  return esc(raw)
}
