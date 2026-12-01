/**
 * One list of doors.
 *
 * A door is a place a visitor can open. It has one id, one name and one path,
 * and the router, the mode rail, the start menu, the desktop and the omnibar all
 * read it from here, so a door cannot be called one thing on the desktop and
 * another in the omnibar, and an old path cannot be a redirect in one table and
 * a dead end in another.
 *
 * Pictures stay where they are drawn: `components/xp/doorIcons.js` makes the
 * desktop and phone artwork, and `features/accounts/menuCatalog.js` takes the
 * rail's names and glyphs from the modes below.
 */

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

/**
 * The mode rail and the circular menu: what each mode is called, which door it
 * opens, and whether it can be hidden. Home and Settings stay pinned.
 */
export const MODES = Object.freeze([
  { id: APP_MODES.HOME, label: 'Home', icon: '⌂', pinned: true, door: 'home' },
  { id: APP_MODES.MAPS, label: 'Maps', icon: '◎', door: 'community-map' },
  { id: APP_MODES.CRIME, label: 'Crime', icon: '📉', door: 'crime' },
  { id: APP_MODES.WEATHER, label: 'Weather', icon: '☁', door: 'weather' },
  { id: APP_MODES.BATMAN, label: 'Batman Mode', icon: '🦇', door: 'batman-overview' },
  { id: APP_MODES.FEEDS, label: 'News', icon: '☰', door: 'news-feeds' },
  { id: APP_MODES.BULLETIN, label: 'Bulletin', icon: '▤', door: 'bulletin' },
  { id: APP_MODES.TOOLS, label: 'Tools', icon: '⚒', door: 'tools' },
  { id: APP_MODES.RESOURCES, label: 'Resources', icon: '▣', door: 'resources' },
  { id: APP_MODES.SETTINGS, label: 'Settings', icon: '⚙', pinned: true, door: 'settings' },
])

/**
 * Every door, in the order the app reads them.
 *
 * `path` is the address the door is published at. `aliases` are paths that
 * still work and lead to that same address: the router replaces an alias with
 * the door's own path, so an old link keeps landing on the right page instead
 * of falling through to the desktop.
 */
export const DOORS = Object.freeze([
  { id: 'home', title: 'Dashboard', path: '/dashboard', aliases: ['/home'], mode: APP_MODES.HOME },
  { id: 'community-map', title: 'Community map', path: '/maps', aliases: ['/live-map', '/livemap', '/maps/community'], mode: APP_MODES.MAPS },
  { id: 'osint-map', title: 'OSINT map', path: '/maps/osint', aliases: [], mode: APP_MODES.MAPS },
  { id: 'conflict-map', title: 'Conflict map', path: '/maps/conflict', aliases: [], mode: APP_MODES.MAPS },
  { id: 'explore-map', title: 'Explore map', path: '/maps/explore', aliases: [], mode: APP_MODES.MAPS },
  { id: 'geolocate-map', title: 'Geolocate map', path: '/maps/geolocate', aliases: [], mode: APP_MODES.MAPS },
  { id: 'flock-map', title: 'Flock cameras', path: '/maps/flock', aliases: [], mode: APP_MODES.MAPS },
  { id: 'live-webcams', title: 'Live webcams', path: '/maps/webcams', aliases: [], mode: APP_MODES.MAPS },
  { id: 'print-map', title: 'Print map', path: '/maps/print', aliases: [], mode: APP_MODES.MAPS },
  { id: 'crime', title: 'Crime Intelligence', path: '/crime', aliases: [], mode: APP_MODES.CRIME },
  { id: 'weather', title: 'Weather', path: '/weather', aliases: [], mode: APP_MODES.WEATHER },
  { id: 'batman-overview', title: 'Batman Overview', path: '/batman/overview', aliases: ['/batman'], mode: APP_MODES.BATMAN },
  { id: 'batman-cases', title: 'Cases', path: '/batman/cases', aliases: [], mode: APP_MODES.BATMAN },
  { id: 'batman-reports', title: 'Case reports', path: '/batman/reports', aliases: [], mode: APP_MODES.BATMAN },
  { id: 'thielbot', title: 'ThielBot Analysis', path: '/thielbot', aliases: ['/strategic', '/situation'], mode: APP_MODES.BATMAN },
  { id: 'news-feeds', title: 'News', path: '/news', aliases: ['/news/osint'], mode: APP_MODES.FEEDS },
  { id: 'recent-videos', title: 'Recent videos', path: '/news/videos', aliases: [], mode: APP_MODES.FEEDS },
  { id: 'osint-x', title: 'X / OSINT', path: '/news/x', aliases: [], mode: APP_MODES.FEEDS },
  { id: 'broadcasts', title: 'Broadcasts', path: '/news/broadcasts', aliases: [], mode: APP_MODES.FEEDS },
  { id: 'tools', title: 'Tools', path: '/tools', aliases: [], mode: APP_MODES.TOOLS },
  { id: 'forensics', title: 'Forensics', path: '/forensics', aliases: [], mode: APP_MODES.TOOLS },
  { id: 'resources', title: 'Resources', path: '/resources', aliases: [], mode: APP_MODES.RESOURCES },
  { id: 'handover', title: 'Handover', path: '/handover', aliases: ['/notes'], mode: APP_MODES.RESOURCES },
  { id: 'report-maker', title: 'Reports', path: '/reports', aliases: [], mode: APP_MODES.REPORTS },
  { id: 'bulletin', title: 'Bulletin', path: '/bulletin', aliases: [], mode: APP_MODES.BULLETIN },
  { id: 'settings', title: 'Settings', path: '/settings', aliases: [], mode: APP_MODES.SETTINGS },
  { id: 'accounts', title: 'Accounts', path: '/accounts', aliases: [], mode: APP_MODES.SETTINGS },
  { id: 'search-results', title: 'Search', path: '/search', aliases: [], mode: APP_MODES.FEEDS },
])

const DOOR_BY_ID = new Map(DOORS.map((door) => [door.id, door]))

/**
 * The door an id names, or null when the id is not a door.
 * @param {string} id
 */
export function doorById(id) {
  return DOOR_BY_ID.get(String(id || '')) || null
}

/**
 * What a door is called, or '' when the id is not a door.
 * @param {string} id
 */
export function doorTitle(id) {
  return DOOR_BY_ID.get(String(id || ''))?.title || ''
}

/**
 * The path a door is published at, or null when the id is not a door.
 * @param {string} id
 */
export function doorPath(id) {
  return DOOR_BY_ID.get(String(id || ''))?.path || null
}

/**
 * The door a mode opens, or null when the mode has none.
 * @param {string} mode
 */
export function doorForMode(mode) {
  const entry = MODES.find((row) => row.id === mode)
  return entry ? doorById(entry.door) : null
}

/**
 * Two doors with one name read as one thing twice, and a path listed twice
 * sends a visitor to whichever table wins. Both are caught on the first dev
 * render rather than in a screenshot.
 */
if (import.meta.env.DEV) {
  const titles = new Map()
  const paths = new Map()
  const aliases = new Map()
  const problems = []

  for (const door of DOORS) {
    if (titles.has(door.title)) problems.push(`${door.title} is both ${titles.get(door.title)} and ${door.id}`)
    titles.set(door.title, door.id)
    if (paths.has(door.path)) problems.push(`${door.path} is both ${paths.get(door.path)} and ${door.id}`)
    paths.set(door.path, door.id)
    if (!String(door.path).startsWith('/')) problems.push(`${door.id} has no path`)
    // A door's mode is one of the app's modes; a mode without a rail entry is
    // fine (Reports is reached from inside Batman Mode, not from the rail).
    if (!Object.values(APP_MODES).includes(door.mode)) problems.push(`${door.id} is in no mode`)
  }

  for (const door of DOORS) {
    for (const alias of door.aliases || []) {
      if (alias === door.path) problems.push(`${door.id} aliases its own path`)
      if (paths.has(alias)) problems.push(`${alias} is already ${paths.get(alias)}'s path`)
      if (aliases.has(alias)) problems.push(`${alias} leads to both ${aliases.get(alias)} and ${door.id}`)
      aliases.set(alias, door.id)
    }
  }

  for (const mode of MODES) {
    if (!DOOR_BY_ID.has(mode.door)) problems.push(`${mode.id} opens ${mode.door}, which is no door`)
  }

  if (problems.length) console.warn('[appRegistry]', problems.join('; '))
}
