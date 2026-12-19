import { isNativeApp } from './lib/nativePlatform'

/** Good Palantir's GP + globe mark (transparent PNG for both themes). */
export const BRAND_LOGO_SRC = '/gp-globe.png'
export const BRAND_LOGO_ALT = 'Good Palantir'

/** User-visible product name (repo/package folders stay SuperMap). */
export const PRODUCT_NAME = 'Good Palantir'

/** User-visible name for AI ask/chat/threat-summary assistant. */
export const AI_ASSISTANT_NAME = 'ThielBot'

/** Canonical Crime Intelligence page view id (ModeRail CRIME, Radial, Home, Omnibar). */
export const CRIME_VIEW_ID = 'crime'
/** Legacy ids redirected to CRIME_VIEW_ID — never open the old Maps crime-map overlay. */
export const CRIME_VIEW_ALIASES = Object.freeze(['crime-map', 'crime-intel'])

/** Strategic desk: conflict, orbital, cyber and infrastructure. */
export const STRATEGIC_VIEW_ID = 'strategic'

/** Batman: the investigation workspace — cases, evidence board, timeline, report. */
export const BATMAN_VIEW_ID = 'batman'
export function isBatmanView(viewId) {
  // Reports is a view inside the mode, so /batman/reports is the mode too; without
  // it the shell did not render at all and the Reports tab emptied the page.
  return viewId === BATMAN_VIEW_ID || viewId === 'batman-overview'
    || viewId === 'batman-cases' || viewId === 'batman-reports'
}

export function resolveCrimeViewId(viewId) {
  if (viewId === CRIME_VIEW_ID || CRIME_VIEW_ALIASES.includes(viewId)) return CRIME_VIEW_ID
  return viewId
}

/** True when the dedicated CrimeIntelligenceView should render. */
export function isCrimeIntelligenceView(viewId) {
  return viewId === CRIME_VIEW_ID || viewId === 'crime-intel'
}

/** Strategic desk routes on STRATEGIC_VIEW_ID. */
export function isStrategicView(viewId) {
  return viewId === STRATEGIC_VIEW_ID
}

// LocalStorage keys
export const STORAGE_KEYS = {
  HAS_CONFIGURED: 'supermap_hasConfigured',
  TAB_VISIBILITY: 'supermap_tabVisibility',
  CONFIG_PROFILE: 'supermap_configProfile',
  AOI_FEATURES: 'supermap_aoiFeatures',
  SAVED_POINTS: 'supermap_savedPoints',
  LOCATION_REQUESTED: 'supermap_locationRequested',
  RAPIDAPI_KEYS: 'supermap_rapidapiKeys',
  VISUALS_PREFS: 'supermap_visualsPrefs',
  MOBILE_PROMPT_SEEN: 'supermap_mobilePromptSeen',
  ACCOUNT_PROMPT_SEEN: 'supermap_accountPromptSeen',
  ACCOUNT_PROMPT_PENDING: 'supermap_accountPromptPending',
  MAP_TOOLS_FAB_POS: 'supermap_map_tools_fab_pos',
  MAP_TOOLS_CHROME: 'supermap_map_tools_chrome',
  MAP_TOOLS_PANELS: 'supermap_map_tools_panels',
  PRINT_STATE: 'supermap_printState',
}

function scopedKey(baseKey, userId) {
  const uid = String(userId || '').trim()
  return uid ? `${baseKey}:${uid}` : baseKey
}

// Intelligence layer toggle keys (default all off)
export const DEFAULT_LAYER_TOGGLES = {
  openRailwayMap: false,
  powerGrid: false,
  liveWildfires: false,
  gdacs: false,
  usgsEarthquakes: false,
  emscEarthquakes: false,
  nwsAlerts: false,
  usgsVolcanoes: false,
  nhcTropical: false,
  milAircraft: false,
  milShips: false,
  noaaRadar: false,
  aoiDraw: false,
  sentinel2BurnScars: false,
  utilityOutages: false,
  commsInfrastructure: false,
  dayNightTerminator: false,
  ukraineFrontline: false,
  iodaOutages: false,
  fccTowers: false,
  dataCenters: false,
  odintRegions: false,
  surveillanceCapabilities: false,
  /** Enabled only on the dedicated flock-map view. */
  flockCameras: false,
  crimeStateRates: false,
  crimeCityHighlight: false,
  /** Strategic layers: snapshot-backed, so a toggle costs no upstream call. */
  warspottingLosses: false,
  satelliteTracks: false,
  radiationSafecast: false,
  weatherBalloons: false,
  ucdpEvents: false,
}

export function getAoiFeatures() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.AOI_FEATURES)
    if (!raw) return { type: 'FeatureCollection', features: [] }
    return JSON.parse(raw)
  } catch {
    return { type: 'FeatureCollection', features: [] }
  }
}

export function setAoiFeatures(fc) {
  localStorage.setItem(STORAGE_KEYS.AOI_FEATURES, JSON.stringify(fc))
}

export function getSavedPoints() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SAVED_POINTS)
    const parsed = raw ? JSON.parse(raw) : null
    if (!parsed || parsed.type !== 'FeatureCollection' || !Array.isArray(parsed.features)) {
      return { type: 'FeatureCollection', features: [] }
    }
    return parsed
  } catch {
    return { type: 'FeatureCollection', features: [] }
  }
}

export function setSavedPoints(fc) {
  localStorage.setItem(STORAGE_KEYS.SAVED_POINTS, JSON.stringify(fc))
}

// Default visibility for map/feed tabs (user can hide in Settings)
export const DEFAULT_TAB_VISIBILITY = {
  osintMap: true,
  conflictMap: true,
  crimeMap: true,
  exploreMap: true,
  geolocateMap: true,
  flockMap: true,
  liveWebcams: true,
  printMap: true,
  newsFeeds: true,
  osintX: true,
  broadcasts: true,
}

export function getTabVisibility(userId = null) {
  try {
    const raw = localStorage.getItem(scopedKey(STORAGE_KEYS.TAB_VISIBILITY, userId))
    if (!raw) {
      // Backward compatibility with older global key.
      const legacy = localStorage.getItem(STORAGE_KEYS.TAB_VISIBILITY)
      if (!legacy) return { ...DEFAULT_TAB_VISIBILITY }
      const parsedLegacy = JSON.parse(legacy)
      return { ...DEFAULT_TAB_VISIBILITY, ...parsedLegacy }
    }
    const parsed = JSON.parse(raw)
    return { ...DEFAULT_TAB_VISIBILITY, ...parsed }
  } catch {
    return { ...DEFAULT_TAB_VISIBILITY }
  }
}

export function setTabVisibility(prefs, userId = null) {
  localStorage.setItem(scopedKey(STORAGE_KEYS.TAB_VISIBILITY, userId), JSON.stringify(prefs))
}

export function hasConfigured() {
  return localStorage.getItem(STORAGE_KEYS.HAS_CONFIGURED) === 'true'
}

export function setConfigured(value = true) {
  localStorage.setItem(STORAGE_KEYS.HAS_CONFIGURED, value ? 'true' : 'false')
}

export function getConfigProfile() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.CONFIG_PROFILE)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

export function setConfigProfile(profile) {
  localStorage.setItem(STORAGE_KEYS.CONFIG_PROFILE, JSON.stringify(profile || {}))
}

export function getRapidApiKeys() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.RAPIDAPI_KEYS)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

export function setRapidApiKeys(keys) {
  localStorage.setItem(STORAGE_KEYS.RAPIDAPI_KEYS, JSON.stringify(keys || {}))
}

const DEFAULT_VISUALS = { theme: 'dark', compact: false, fontSize: 'normal' }

function defaultVisuals() {
  // The wrapper only ever shows the phone shell, so the phone layout is its
  // default; a choice saved in Settings still wins.
  return isNativeApp() ? { ...DEFAULT_VISUALS, layoutMode: 'mobile' } : { ...DEFAULT_VISUALS }
}

export function getVisualsPrefs(userId = null) {
  try {
    const raw = localStorage.getItem(scopedKey(STORAGE_KEYS.VISUALS_PREFS, userId))
    let parsed = null
    if (!raw) {
      const legacy = localStorage.getItem(STORAGE_KEYS.VISUALS_PREFS)
      if (!legacy) return defaultVisuals()
      parsed = JSON.parse(legacy)
    } else {
      parsed = JSON.parse(raw)
    }
    // Constant night mode — ignore any stored light theme
    const prefs = { ...DEFAULT_VISUALS, ...parsed, theme: 'dark' }
    if (!prefs.layoutMode && isNativeApp()) prefs.layoutMode = 'mobile'
    return prefs
  } catch {
    return defaultVisuals()
  }
}

export function setVisualsPrefs(prefs, userId = null) {
  const next = { ...(prefs || {}), theme: 'dark' }
  localStorage.setItem(scopedKey(STORAGE_KEYS.VISUALS_PREFS, userId), JSON.stringify(next))
}

// Basemap definitions: id, label, style (URL or inline style object)
export const BASEMAPS = [
  {
    id: 'arcgis-topo',
    label: 'ArcGIS Topo World',
    type: 'raster',
    attribution: 'Esri',
    tiles: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    ],
    tileSize: 256,
  },
  {
    id: 'osm-standard',
    label: 'OpenStreetMap',
    type: 'raster',
    attribution: '© OpenStreetMap',
    tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
    tileSize: 256,
  },
  {
    id: 'hybrid',
    label: 'Hybrid',
    type: 'hybrid',
    attribution: 'Esri, Maxar, Earthstar Geographics',
    imagery: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    ],
    labels: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
    ],
    tileSize: 256,
  },
  {
    id: 'high-res-satellite',
    label: 'High-Res Satellite',
    type: 'raster',
    attribution: 'Esri, Maxar, Earthstar Geographics',
    tiles: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    ],
    tileSize: 256,
  },
  {
    // CARTO CDN dark_all now watermarks "API KEY REQUIRED" without a paid key.
    // Esri Canvas Dark Gray is keyless ArcGIS Online (same family as other BASEMAPS).
    id: 'dark-matter',
    label: 'Dark Matter',
    type: 'hybrid',
    attribution: 'Esri, OpenStreetMap contributors',
    imagery: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    ],
    labels: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
    ],
    tileSize: 256,
  },
  {
    id: 'topography',
    label: 'OpenTopoMap',
    type: 'raster',
    attribution: '© OpenTopoMap',
    tiles: ['https://a.tile.opentopomap.org/{z}/{x}/{y}.png'],
    tileSize: 256,
  },
  {
    // CARTO Voyager CDN requires a key; use keyless Esri World Street Map instead.
    id: 'carto-voyager',
    label: 'Carto Voyager',
    type: 'raster',
    attribution: 'Esri, OpenStreetMap contributors',
    tiles: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    ],
    tileSize: 256,
  },
  {
    id: 'nasa-black-marble',
    label: 'NASA Black Marble (night lights)',
    type: 'raster',
    attribution: 'NASA, Esri',
    tiles: [
      'https://tiles.arcgis.com/tiles/P3ePLMYs2RVChkJx/arcgis/rest/services/Earth_at_Night_WM/MapServer/tile/{z}/{y}/{x}',
    ],
    tileSize: 256,
  },
  {
    id: 'esri-hillshade',
    label: 'ESRI Hillshade',
    type: 'raster',
    attribution: 'Esri',
    tiles: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/Elevation/World_Hillshade/MapServer/tile/{z}/{y}/{x}',
    ],
    tileSize: 256,
  },
  {
    id: 'usgs-national-map',
    label: 'USGS National Map (USA)',
    type: 'raster',
    attribution: 'USGS',
    tiles: [
      'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}',
    ],
    tileSize: 256,
  },
]
