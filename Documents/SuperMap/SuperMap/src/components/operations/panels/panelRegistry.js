/** The ten homepage panels, as previews on the desktop and tiles on the dashboard. */
import {
  BatmanPreview, BulletinPreview, CrimePreview, HazardsPreview, HeadlinesPreview,
  MapPreview, MarketsPreview, OrbitalPreview, SituationPreview, XPreview,
} from './previews'
import { doorTitle } from '../../../lib/appRegistry'

/**
 * Each preview wears artwork no other preview and no desktop door wears, and
 * says a name no door says, so a grid of them never shows the same picture or
 * the same words twice. A preview called "Batman Mode" next to the Batman Mode
 * door read as the same thing twice, so it says what it holds instead.
 */
export const PANEL_PREVIEWS = [
  { id: 'situation', title: "ThielBot's Threat Summary", icon: 'system-properties', size: { w: 420, h: 300 }, component: SituationPreview, pageLabel: 'Batman Mode', pageView: 'batman-overview' },
  { id: 'map', title: 'Live map', icon: 'my-network-places', size: { w: 520, h: 380 }, component: MapPreview, pageLabel: 'Maps', pageView: 'osint-map' },
  { id: 'headlines', title: 'Headlines', icon: 'internet-properties', size: { w: 440, h: 340 }, component: HeadlinesPreview, pageLabel: 'News', pageView: 'news-feeds' },
  { id: 'x', title: 'X posts', icon: 'camera', size: { w: 460, h: 300 }, component: XPreview, pageLabel: 'X feeds', pageView: 'osint-x' },
  { id: 'markets', title: 'Markets', icon: 'monitor', size: { w: 420, h: 320 }, component: MarketsPreview, pageLabel: 'Markets', pageView: 'news-feeds' },
  { id: 'hazards', title: 'Earthquakes', icon: 'laptop', size: { w: 420, h: 300 }, component: HazardsPreview, pageLabel: 'Live map', pageView: 'community-map' },
  { id: 'orbital', title: 'NASA EONET', icon: 'pinball', size: { w: 420, h: 300 }, component: OrbitalPreview, pageLabel: 'Batman Mode', pageView: 'batman-overview' },
  { id: 'batman', title: 'Case files', icon: 'folder-closed-alt', size: { w: 420, h: 300 }, component: BatmanPreview, pageLabel: 'Cases', pageView: 'batman-cases' },
  { id: 'bulletin', title: 'Bulletin board', icon: 'file', size: { w: 420, h: 300 }, component: BulletinPreview, pageLabel: 'The Bulletin', pageView: 'bulletin' },
  { id: 'crime', title: 'Crime Data', icon: 'user-support', size: { w: 420, h: 260 }, component: CrimePreview, pageLabel: 'Crime Data', pageView: 'crime' },
]

export function panelById(id) {
  return PANEL_PREVIEWS.find((panel) => panel.id === id) || null
}

/**
 * Two panels with one name read as one thing twice, and a panel wearing a door's
 * own name reads as a second door. Both are caught on the first dev render.
 */
if (import.meta.env.DEV) {
  const seen = new Map()
  for (const panel of PANEL_PREVIEWS) {
    if (seen.has(panel.title)) console.warn('[panelRegistry]', panel.title, 'is both', seen.get(panel.title), 'and', panel.id)
    seen.set(panel.title, panel.id)
    const door = doorTitle(panel.pageView)
    if (door && door === panel.title && panel.id !== panel.pageView) console.warn('[panelRegistry]', panel.id, 'wears the name of the', door, 'door')
  }
}
