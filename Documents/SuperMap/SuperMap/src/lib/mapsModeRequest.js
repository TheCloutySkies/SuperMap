/**
 * A maps mode asked for by a native route (Siri, a shortcut, a quick action).
 * The map host mounts after the route has moved the page, so the request is
 * kept until the map host is there to take it.
 */
let pending = ''

export function requestMapsMode(mode) {
  if (mode !== 'flock' && mode !== 'print') return
  pending = mode
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('supermap:maps-mode', { detail: mode }))
  }
}

export function takeMapsMode() {
  const mode = pending
  pending = ''
  return mode
}
