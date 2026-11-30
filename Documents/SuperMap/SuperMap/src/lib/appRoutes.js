import { BATMAN_VIEW_ID, CRIME_VIEW_ID, WEATHER_VIEW_ID, STRATEGIC_VIEW_ID, resolveCrimeViewId, CRIME_VIEW_ALIASES } from '../constants'
import { APP_MODES, DOORS, doorById } from './appRegistry'

export { APP_MODES }

export const BATMAN_OVERVIEW_VIEW_ID = 'batman-overview'
export const BATMAN_CASES_VIEW_ID = 'batman-cases'
const BATMAN_VIEW_IDS = new Set([BATMAN_VIEW_ID, BATMAN_OVERVIEW_VIEW_ID, BATMAN_CASES_VIEW_ID])

/** Map tool URL segment → activeView id. `/maps` alone → community-map. */
const MAP_TOOL_TO_VIEW = Object.freeze({
  community: 'community-map',
  'community-map': 'community-map',
  osint: 'osint-map',
  'osint-map': 'osint-map',
  conflict: 'conflict-map',
  'conflict-map': 'conflict-map',
  explore: 'explore-map',
  'explore-map': 'explore-map',
  geolocate: 'geolocate-map',
  'geolocate-map': 'geolocate-map',
  flock: 'flock-map',
  'flock-map': 'flock-map',
  webcams: 'live-webcams',
  'live-webcams': 'live-webcams',
  print: 'print-map',
  'print-map': 'print-map',
})

const VIEW_TO_MAP_TOOL = Object.freeze({
  'community-map': null,
  'osint-map': 'osint',
  'conflict-map': 'conflict',
  'explore-map': 'explore',
  'geolocate-map': 'geolocate',
  'flock-map': 'flock',
  'live-webcams': 'webcams',
  'print-map': 'print',
})

/**
 * Where each view id lives. Every door answers for its own path; what is left
 * here is the desktop, the old ids a link may still carry, and the crime
 * aliases the crime view resolves through rather than opening twice.
 */
const VIEW_TO_PATH = Object.freeze({
  desktop: '/',
  ...Object.fromEntries(DOORS.map((door) => [door.id, door.path])),
  [BATMAN_VIEW_ID]: '/batman/overview',
  [STRATEGIC_VIEW_ID]: '/thielbot', // the old desk id now opens ThielBot Analysis
  'crime-intel': '/crime',
  'crime-map': '/crime',
})

/**
 * Where each path lands. A door answers for its own path and for every path it
 * was published under before, so an old link never falls through to the desktop.
 */
const PATH_TO_VIEW = Object.freeze({
  '/': 'desktop',
  ...Object.fromEntries(DOORS.map((door) => [door.path, door.id])),
  ...Object.fromEntries(DOORS.flatMap((door) => (door.aliases || []).map((alias) => [alias, door.id]))),
})

const FEED_VIEW_IDS = new Set([
  'osint-x',
  'advanced-search',
  'news-feeds',
  'broadcasts',
  'recent-videos',
])

const MAP_VIEW_IDS = new Set(Object.keys(VIEW_TO_MAP_TOOL))

/**
 * Normalize pathname: strip trailing slash (except `/`), drop query/hash.
 * @param {string} pathname
 * @returns {string}
 */
export function normalizePath(pathname) {
  if (!pathname || typeof pathname !== 'string') return '/'
  let p = pathname.split('?')[0].split('#')[0].trim() || '/'
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1)
  return p || '/'
}

/**
 * Parse a location pathname into a view id.
 * Unknown paths → `{ viewId: 'home', unknown: true }` (caller should redirect to `/`).
 * @param {string} pathname
 * @returns {{ viewId: string, mapTool?: string|null, unknown?: boolean }}
 */
export function viewFromPath(pathname) {
  const path = normalizePath(pathname)
  if (PATH_TO_VIEW[path]) {
    const viewId = PATH_TO_VIEW[path]
    return {
      viewId,
      mapTool: MAP_VIEW_IDS.has(viewId) ? VIEW_TO_MAP_TOOL[viewId] : undefined,
    }
  }
  if (path.startsWith('/maps/')) {
    const tool = path.slice('/maps/'.length)
    const viewId = MAP_TOOL_TO_VIEW[tool]
    if (viewId) return { viewId, mapTool: VIEW_TO_MAP_TOOL[viewId] }
  }
  if (path.startsWith('/batman/shared/')) return { viewId: BATMAN_VIEW_ID }
  return { viewId: 'home', unknown: true }
}

/**
 * The address a path should end up at, or null when it is already there.
 *
 * An alias is not an error and not a page of its own: this is what lets the
 * router swap it for its door's path rather than sending the visitor home.
 * @param {string} pathname
 * @returns {string|null}
 */
export function canonicalPath(pathname) {
  const path = normalizePath(pathname)
  const viewId = PATH_TO_VIEW[path]
  if (!viewId) return null
  const door = doorById(viewId)
  if (!door || door.path === path) return null
  return door.path
}

/**
 * Build a path for a view id (omnibar / ModeRail / Home quick links).
 * @param {string} viewId
 * @returns {string}
 */
export function pathFromView(viewId) {
  if (!viewId) return '/'
  const resolved = resolveCrimeViewId(viewId)
  if (VIEW_TO_PATH[resolved]) return VIEW_TO_PATH[resolved]
  if (CRIME_VIEW_ALIASES.includes(viewId)) return '/crime'
  const lowered = String(viewId).toLowerCase()
  if (VIEW_TO_PATH[lowered]) return VIEW_TO_PATH[lowered]
  return null
}

/**
 * Default path for a ModeRail mode id.
 * @param {string} mode
 * @returns {string}
 */
export function pathFromMode(mode) {
  switch (mode) {
    case APP_MODES.HOME:
      return '/'
    case APP_MODES.MAPS:
      return '/maps'
    case APP_MODES.CRIME:
      return '/crime'
    case APP_MODES.WEATHER:
      return '/weather'
    case APP_MODES.BATMAN:
      return '/batman/overview'
    case APP_MODES.FEEDS:
      return '/news'
    case APP_MODES.BULLETIN:
      return '/bulletin'
    case APP_MODES.TOOLS:
      return '/tools'
    case APP_MODES.RESOURCES:
      return '/resources'
    case APP_MODES.REPORTS:
      return '/reports'
    case APP_MODES.SETTINGS:
      return '/settings'
    default:
      return '/'
  }
}

/**
 * Derive ModeRail mode from active view id.
 * @param {string} viewId
 * @returns {string}
 */
export function modeFromView(viewId) {
  const resolved = resolveCrimeViewId(viewId)
  // A door carries its own mode, so a door added to the registry needs no line
  // here. Only the ids that are not doors are named below.
  const door = doorById(resolved)
  if (door) return door.mode
  if (BATMAN_VIEW_IDS.has(resolved)) return APP_MODES.BATMAN
  if (resolved === 'desktop') return APP_MODES.HOME
  if (FEED_VIEW_IDS.has(resolved)) return APP_MODES.FEEDS
  return APP_MODES.HOME
}

/**
 * Every door answers for the path it says it does, and every path it was
 * published under still reaches it. This is the check that keeps the two
 * tables in step with the registry.
 */
if (import.meta.env.DEV) {
  for (const door of DOORS) {
    if (VIEW_TO_PATH[door.id] !== door.path) {
      console.warn('[appRoutes]', door.id, 'is listed as', VIEW_TO_PATH[door.id], 'but says', door.path)
    }
    if (viewFromPath(door.path).viewId !== door.id) {
      console.warn('[appRoutes]', door.path, 'does not land on', door.id)
    }
    for (const alias of door.aliases || []) {
      if (canonicalPath(alias) !== door.path) console.warn('[appRoutes]', alias, 'does not reach', door.path)
    }
  }
}

export { MAP_VIEW_IDS, FEED_VIEW_IDS, MAP_TOOL_TO_VIEW, BATMAN_VIEW_IDS }
