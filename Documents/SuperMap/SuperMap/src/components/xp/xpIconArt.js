/**
 * The XP artwork map: a name in the app becomes a slug in /xp-icons, and every
 * slug exists at 16, 32 and 48 px. Unmapped names fall back to the flat SVG.
 *
 * Every slug below is cut from the 35 files in High-Res_XP_Icons, so this is the
 * real Windows XP artwork rather than a redrawing of it.
 */
export const XP_ART = {
  // Doors, and the picture each one wears. No two doors share one.
  dashboard: 'my-computer',
  home: 'my-computer',
  maps: 'earth',
  news: 'list-file',
  feeds: 'list-file',
  bulletin: 'network-computers',
  crime: 'minesweeper',
  weather: 'display',
  batman: 'manage-your-server',
  tools: 'folder-open',
  resources: 'folder-closed',
  // Reports reads as the same document as the News door; it has no door of its
  // own today, so it is never on screen beside it.
  reports: 'list-file',
  accounts: 'user-accounts',
  account: 'user-accounts',
  vault: 'my-profile-folder',
  videos: 'video-file',
  webcams: 'camera',
  settings: 'user-personalization',
  situation: 'system-properties',
  // The artwork by its own slug, for callers that name a file directly.
  'activate-windows': 'activate-windows',
  camera: 'camera',
  display: 'display',
  'disk-image-file': 'disk-image-file',
  earth: 'earth',
  file: 'file',
  'folder-closed': 'folder-closed',
  'folder-closed-alt': 'folder-closed-alt',
  'folder-open': 'folder-open',
  freecell: 'freecell',
  'game-controller': 'game-controller',
  hearts: 'hearts',
  'internet-properties': 'internet-properties',
  laptop: 'laptop',
  'list-file': 'list-file',
  'manage-your-server': 'manage-your-server',
  minesweeper: 'minesweeper',
  monitor: 'monitor',
  'music-file': 'music-file',
  'my-computer': 'my-computer',
  'my-network-places': 'my-network-places',
  'my-profile-folder': 'my-profile-folder',
  'network-computers': 'network-computers',
  phone: 'phone',
  pinball: 'pinball',
  'sounds-speech-and-audio-devices': 'sounds-speech-and-audio-devices',
  'system-properties': 'system-properties',
  'user-1': 'user-1',
  'user-2': 'user-2',
  'user-accounts': 'user-accounts',
  'user-personalization': 'user-personalization',
  'user-support': 'user-support',
  'users-computer': 'users-computer',
  video: 'video',
  'video-file': 'video-file',
}

export function iconArt(name, size = 16) {
  const slug = XP_ART[name]
  if (!slug) return null
  // The 48 px artwork for anything drawn larger than 16, so a phone's 20 pt icon
  // is sharp on its pixel-dense screen rather than a 16 px file blown up.
  const rounded = size > 16 ? 48 : 16
  return `/xp-icons/${slug}-${rounded}.png`
}
