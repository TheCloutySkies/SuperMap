/**
 * One drawing per door, for the desktop, the phone's tabs and its sheet.
 *
 * Two doors that share a picture read as the same thing twice, so every door
 * here resolves to its own artwork. Keep the pairs apart here rather than at
 * each call site. The fallback is the plain folder, never another door's face.
 */
export const MODE_ICONS = {
  HOME: 'dashboard',
  DESKTOP: 'dashboard',
  MAPS: 'maps',
  CRIME: 'crime',
  WEATHER: 'weather',
  BATMAN: 'batman',
  FEEDS: 'news',
  BULLETIN: 'bulletin',
  TOOLS: 'tools',
  RESOURCES: 'resources',
  SETTINGS: 'settings',
  ACCOUNTS: 'accounts',
  // Reports is not a desktop door or a phone tab today; the panels that make and
  // read reports live inside Batman Mode.
  REPORTS: 'reports',
}

export function modeIcon(modeId) {
  return MODE_ICONS[String(modeId || '').toUpperCase()] || 'folder'
}
