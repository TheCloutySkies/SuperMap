/**
 * Where the API lives, for every caller (`${getApiBase()}/api/...`).
 *
 * A deployed page talks to its own origin (`/api/...`, proxied by the host) and
 * keeps the Render host as a second candidate. The iPhone wrapper has no dev
 * server: inside it `localhost` is the app's own webview, so loopback would
 * point every request at the phone itself. The wrapper always talks to Render.
 */
import { isNativeApp } from './nativePlatform'

/** Second candidate when same-origin /api is not proxied (the API sends CORS for it). */
export const DIRECT_API_BASE = 'https://supermap-api.onrender.com'
export const DEV_API_BASE = 'http://localhost:3001'

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/i

export function isLoopbackHost(hostname) {
  return LOOPBACK.test(String(hostname || '')) || String(hostname || '').endsWith('.local')
}

/** `npm run build:ios` runs Vite in mode ios; the wrapper also injects Capacitor. */
function isIosBuild() {
  return import.meta.env?.VITE_APP_TARGET === 'ios'
    || import.meta.env?.MODE === 'ios'
    || isNativeApp()
}

export function getApiBase() {
  const raw = import.meta.env?.VITE_API_URL
  if (raw !== undefined && raw !== '') return String(raw).replace(/\/$/, '')
  if (isIosBuild()) return DIRECT_API_BASE
  if (typeof window === 'undefined') return DEV_API_BASE
  const { hostname, origin, protocol } = window.location
  if (protocol === 'capacitor:') return DIRECT_API_BASE
  if (isLoopbackHost(hostname)) return DEV_API_BASE
  return origin
}

/** Bases to try, in order, for a request that must not fail on one bad base. */
export function apiBases() {
  const bases = [getApiBase()]
  if (!import.meta.env?.VITE_API_URL) bases.push(DIRECT_API_BASE)
  return [...new Set(bases.filter(Boolean).map((b) => String(b).replace(/\/$/, '')))]
}
