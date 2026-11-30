import { BATMAN_VIEW_ID, CRIME_VIEW_ID, WEATHER_VIEW_ID, STRATEGIC_VIEW_ID, resolveCrimeViewId, CRIME_VIEW_ALIASES } from '../constants'

export const BATMAN_OVERVIEW_VIEW_ID = 'batman-overview'
export const BATMAN_CASES_VIEW_ID = 'batman-cases'
const BATMAN_VIEW_IDS = new Set([BATMAN_VIEW_ID, BATMAN_OVERVIEW_VIEW_ID, BATMAN_CASES_VIEW_ID])

/** Mode ids used by the mode rail, the phone shell and App. */
export const APP_MODES = {
  HOME: 'HOME',
  MAPS: 'MAPS',
  CRIME: 'CRIME',
  WEATHER: 'WEATHER',
  STRATEGIC: 'STRATEGIC',
  BATMAN: 'BATMAN',
  FEEDS: 'FEEDS',
  BULLETIN: 'BULLETIN',
  TOOLS: 'TOOLS',
  RESOURCES: 'RESOURCES',
  REPORTS: 'REPORTS',
  SETTINGS: 'SETTINGS',
}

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

const VIEW_TO_PATH = Object.freeze({
  desktop: '/',
  home: '/dashboard',
  'community-map': '/maps',
  'osint-map': '/maps/osint',
  'conflict-map': '/maps/conflict',
  'explore-map': '/maps/explore',
  'geolocate-map': '/maps/geolocate',
  'flock-map': '/maps/flock',
  'live-webcams': '/maps/webcams',
  'print-map': '/maps/print',
  [CRIME_VIEW_ID]: '/crime',
  'crime-intel': '/crime',
  'crime-map': '/crime',
  [WEATHER_VIEW_ID]: '/weather',
  [STRATEGIC_VIEW_ID]: '/batman/overview', // legacy alias → Batman Mode Overview
  [BATMAN_VIEW_ID]: '/batman/overview',
  [BATMAN_OVERVIEW_VIEW_ID]: '/batman/overview',
  [BATMAN_CASES_VIEW_ID]: '/batman/cases',
  'batman-reports': '/batman/reports',
  'news-feeds': '/news',
  'recent-videos': '/news/videos',
  'osint-x': '/news/x',
  broadcasts: '/news/broadcasts',
  tools: '/tools',
  resources: '/resources',
  'report-maker': '/reports',
  forensics: '/forensics',
  bulletin: '/bulletin',
  settings: '/settings',
  accounts: '/accounts',
  'search-results': '/search',
  thielbot: '/thielbot',
})

const PATH_TO_VIEW = Object.freeze({
  '/': 'desktop',
  '/dashboard': 'home',
  '/maps': 'community-map',
  '/crime': CRIME_VIEW_ID,
  '/weather': WEATHER_VIEW_ID,
  '/strategic': BATMAN_OVERVIEW_VIEW_ID, // old desk URL now lands in Batman Mode
  '/batman': BATMAN_OVERVIEW_VIEW_ID,
  '/batman/overview': BATMAN_OVERVIEW_VIEW_ID,
  '/batman/cases': BATMAN_CASES_VIEW_ID,
  '/batman/reports': 'batman-reports',
  '/news': 'news-feeds',
  '/news/osint': 'news-feeds',
  '/news/videos': 'recent-videos',
  '/news/x': 'osint-x',
  '/news/broadcasts': 'broadcasts',
  '/tools': 'tools',
  '/resources': 'resources',
  '/reports': 'report-maker',
  '/forensics': 'forensics',
  '/bulletin': 'bulletin',
  '/settings': 'settings',
  '/accounts': 'accounts',
  '/search': 'search-results',
  '/thielbot': 'thielbot',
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
  if (resolved === CRIME_VIEW_ID) return APP_MODES.CRIME
  if (resolved === WEATHER_VIEW_ID) return APP_MODES.WEATHER
  if (BATMAN_VIEW_IDS.has(resolved)) return APP_MODES.BATMAN
  if (resolved === 'thielbot') return APP_MODES.BATMAN
  if (MAP_VIEW_IDS.has(resolved)) return APP_MODES.MAPS
  if (FEED_VIEW_IDS.has(resolved) || resolved === 'search-results') return APP_MODES.FEEDS
  if (resolved === 'home') return APP_MODES.HOME
  if (resolved === 'desktop') return APP_MODES.HOME
  if (resolved === 'forensics') return APP_MODES.TOOLS
  if (resolved === 'tools') return APP_MODES.TOOLS
  if (resolved === 'resources') return APP_MODES.RESOURCES
  if (resolved === 'report-maker') return APP_MODES.REPORTS
  if (resolved === 'bulletin') return APP_MODES.BULLETIN
  if (resolved === 'settings') return APP_MODES.SETTINGS
  if (resolved === 'accounts') return APP_MODES.SETTINGS
  return APP_MODES.HOME
}

export { MAP_VIEW_IDS, FEED_VIEW_IDS, MAP_TOOL_TO_VIEW, BATMAN_VIEW_IDS }
