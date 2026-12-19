import { useRef, useEffect, useCallback, useState } from 'react'
import maplibregl from 'maplibre-gl'
import MapboxDraw from '@mapbox/mapbox-gl-draw'
import 'maplibre-gl/dist/maplibre-gl.css'
import '@mapbox/mapbox-gl-draw/dist/mapbox-gl-draw.css'
import { BASEMAPS, STORAGE_KEYS, DEFAULT_LAYER_TOGGLES } from '../constants'
import { getAoiFeatures, setAoiFeatures, getSavedPoints, setSavedPoints } from '../constants'
import { MAPLIBRE_DRAW_STYLES } from '../lib/mapboxDrawStyles'
import { capMapPixelRatio } from '../lib/mapPerf'
import { emojiToImageData, stampPinIcons } from '../lib/mapEmoji'
import { categorySidc, EARTHQUAKE_SIDC, ensureSidcIcon, sidcIconId } from '../lib/milSymbols'
import { clearDraftMarker, syncDraftMarker } from '../lib/draftMarker'
import { attrSafeUrl, esc as escHtml } from '../lib/escapeHtml'
import DraftPinSheet from './DraftPinSheet'
import './DraftPinSheet.css'
import { createCommunityPin } from '../features/accounts/communityPins'
import {
  fetchOverpassPower,
  fetchOverpassCellTowers,
  fetchNasaFirmsArea,
  fetchGdacsEvents,
  fetchUsgsEarthquakes,
  fetchEmscEarthquakes,
  fetchNwsAlerts,
  fetchUsgsVolcanoes,
  fetchNhcTropical,
  fetchUtilityOutages,
  fetchFccTowers,
  fetchDatacenters,
  fetchOdintRegions,
  fetchSurveillanceCapabilities,
  fetchFlockCameras,
  fetchWindyWebcams,
} from '../services/layerServices'
import { buildTerminatorGeoJSON } from '../services/solarTerminator'
import { fetchMilitaryAircraft, fetchUkraineFrontline, fetchInternetOutages, frontlinePopupHtml } from '../services/newLayerFetchers'
import {
  aircraftIconLayout,
  aircraftPopupHtml,
  ensureMovementIcons,
  fetchAircraftPhoto,
  fetchAircraftRoute,
  fetchAircraftTrace,
  fetchShipDetail,
  fetchShipPhoto,
  fetchShipRoute,
  fetchShipTrack,
  mountMovementPhoto,
  installRouteLayers,
  refreshVectorTiles,
  setRouteData,
  SHIP_TILES,
  shipDetailRows,
  shipIconLayout,
  shipPopupHtml,
  shipTrackFeature,
} from '../lib/movementIcons'
import { buildCrimeStateChoropleth, CRIME_RATE_COLOR_EXPRESSION } from '../services/crimeLayers'
import MapControls from './MapControls'
import MapToolsRadial from './MapToolsRadial'
import DrawHUD from './DrawHUD'
import PinEditorDialog from './PinEditorDialog'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import WeatherHUD from './WeatherHUD'
import CoordinatesDisplay from './CoordinatesDisplay'
import LegendControl from 'mapboxgl-legend'
import 'mapboxgl-legend/dist/style.css'
import GlobeMinimap from 'mapbox-gl-globe-minimap'
import './MapView.css'
import { getApiBase } from '../lib/homeBootstrap'
import { isNativeApp } from '../lib/nativePlatform'
import { openExternal, saveFile } from '../lib/nativeActions'
import {
  fetchStrategicWarspotting,
  fetchStrategicSatellites,
  fetchStrategicRadiation,
  fetchStrategicBalloons,
  fetchStrategicUcdp,
} from '../services/strategicLayers'

// Improve @mapbox/mapbox-gl-draw compatibility on MapLibre.
MapboxDraw.constants.classes.CANVAS = 'maplibregl-canvas'
MapboxDraw.constants.classes.CONTROL_BASE = 'maplibregl-ctrl'
MapboxDraw.constants.classes.CONTROL_PREFIX = 'maplibregl-ctrl-'
MapboxDraw.constants.classes.CONTROL_GROUP = 'maplibregl-ctrl-group'
MapboxDraw.constants.classes.ATTRIBUTION = 'maplibregl-ctrl-attrib'

const MIN_POWER_ZOOM = 14
const FETCH_DEBOUNCE_MS = 400
const MOUSEMOVE_THROTTLE_MS = 60
/** Windy bbox queries only after the user zooms in enough to keep requests local. */
const MIN_WEBCAM_ZOOM = 8
const WEBCAM_FETCH_DEBOUNCE_MS = 450
const FLOCK_MARKER_URL = '/assets/flock-camera-marker.png'
const FLOCK_ICON_ID = 'flock-camera-marker'
/* DeFlock records the bearing each ALPR camera faces, so the view can be drawn as
   the wedge it reads plates through. The arc and the range are the estimate: a
   plate is read over roughly 40° at about 30 m, and the popup says so. */
const FLOCK_CONE_HALF_ANGLE_DEG = 20
const FLOCK_CONE_RANGE_M = 30
const FLOCK_CONE_STEPS = 8
/** Below this zoom the whole country is in view and a cone per camera is noise. */
const FLOCK_CONE_MIN_ZOOM = 14
/** The last fetched camera set, so a pan can redraw cones without fetching again. */
let flockCameraFeatures = []

/** A point `metres` from [lon, lat] along `bearingDeg`, clockwise from north. */
function pointAlong([lon, lat], bearingDeg, metres) {
  const earthRadius = 6371008.8
  const angular = metres / earthRadius
  const bearing = (bearingDeg * Math.PI) / 180
  const lat1 = (lat * Math.PI) / 180
  const lon1 = (lon * Math.PI) / 180
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(angular) + Math.cos(lat1) * Math.sin(angular) * Math.cos(bearing))
  const lon2 = lon1 + Math.atan2(
    Math.sin(bearing) * Math.sin(angular) * Math.cos(lat1),
    Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2),
  )
  return [(lon2 * 180) / Math.PI, (lat2 * 180) / Math.PI]
}

/** The wedge a camera sees through, or null when its record carries no bearing. */
function flockConeFeature(feature) {
  const coords = feature?.geometry?.coordinates
  const bearing = Number(feature?.properties?.direction)
  if (!Array.isArray(coords) || !Number.isFinite(bearing)) return null
  const ring = [coords]
  for (let step = 0; step <= FLOCK_CONE_STEPS; step += 1) {
    const offset = -FLOCK_CONE_HALF_ANGLE_DEG + (step * FLOCK_CONE_HALF_ANGLE_DEG * 2) / FLOCK_CONE_STEPS
    ring.push(pointAlong(coords, bearing + offset, FLOCK_CONE_RANGE_M))
  }
  ring.push(coords)
  return {
    type: 'Feature',
    properties: {
      ...feature.properties,
      coneHalfAngleDeg: FLOCK_CONE_HALF_ANGLE_DEG,
      coneRangeM: FLOCK_CONE_RANGE_M,
    },
    geometry: { type: 'Polygon', coordinates: [ring] },
  }
}

/**
 * Draw one cone per camera in view, under the markers. It is rebuilt on every pan
 * and zoom from the set already fetched, so the source only ever holds what is on
 * screen and never the whole country.
 */
function buildFlockCones(map) {
  if (!map || !map.getStyle?.()) return
  const zoom = map.getZoom()
  const bounds = map.getBounds()
  const features = zoom >= FLOCK_CONE_MIN_ZOOM
    ? flockCameraFeatures
      .filter((feature) => Array.isArray(feature?.geometry?.coordinates) && bounds.contains(feature.geometry.coordinates))
      .map(flockConeFeature)
      .filter(Boolean)
    : []
  const data = { type: 'FeatureCollection', features }

  if (map.getSource('intel-flock-cones')) {
    map.getSource('intel-flock-cones').setData(data)
    return
  }
  map.addSource('intel-flock-cones', { type: 'geojson', data })
  // Under the markers: a cone is context for the icon it belongs to.
  const before = ['intel-flock-cameras-clusters', 'intel-flock-cameras-layer', 'intel-flock-cameras-icon']
    .find((id) => map.getLayer(id))
  map.addLayer({
    id: 'intel-flock-cones-fill',
    type: 'fill',
    source: 'intel-flock-cones',
    minzoom: FLOCK_CONE_MIN_ZOOM,
    paint: {
      'fill-color': '#4DA6FF',
      'fill-opacity': 0.2,
      'fill-outline-color': '#93CBFF',
    },
  }, before)
  // A pale fill alone washes out over the light topo basemap, so the two edges
  // of the wedge are drawn in the camera's own cyan.
  map.addLayer({
    id: 'intel-flock-cones-line',
    type: 'line',
    source: 'intel-flock-cones',
    minzoom: FLOCK_CONE_MIN_ZOOM,
    paint: {
      'line-color': '#4DA6FF',
      'line-width': 1,
      'line-opacity': 0.55,
    },
  })
}

/** Layer emoji markers (documented in PR): hurricane 🌀, volcano 🌋, news 📰, mil ✈, FCC 📡 */
const LAYER_EMOJI = {
  hurricane: '🌀',
  volcano: '🌋',
  news: '📰',
  milAircraft: '✈',
  fccTower: '📡',
  osint: '🔎',
}

const EMOJI_ICON_IDS = {
  hurricane: 'emoji-hurricane',
  volcano: 'emoji-volcano',
  news: 'emoji-news',
  earthquake: sidcIconId(EARTHQUAKE_SIDC),
  milAircraft: 'emoji-mil-aircraft',
  fccTower: 'emoji-fcc-tower',
  osint: 'emoji-osint',
}

function ensureEmojiIcons(map) {
  if (!map || typeof map.addImage !== 'function') return
  ensureSidcIcon(map, EARTHQUAKE_SIDC)
  Object.entries(EMOJI_ICON_IDS).forEach(([key, id]) => {
    if (map.hasImage(id)) return
    const emoji = LAYER_EMOJI[key]
    if (!emoji) return
    const data = emojiToImageData(emoji, 64)
    if (!data) return
    try {
      map.addImage(id, data, { pixelRatio: 2 })
    } catch (_) { /* ignore duplicate */ }
  })
}

function emojiIconLayer(id, source, iconId, { size = 0.9, filter = null, minzoom = undefined, maxzoom = undefined } = {}) {
  const layer = {
    id,
    type: 'symbol',
    source,
    layout: {
      'icon-image': iconId,
      'icon-size': size,
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
      'icon-anchor': 'center',
    },
  }
  if (filter) layer.filter = filter
  if (minzoom != null) layer.minzoom = minzoom
  if (maxzoom != null) layer.maxzoom = maxzoom
  return layer
}

/**
 * Load a raster marker into the MapLibre style.
 * Firefox often fails or returns an unusable ImageBitmap from map.loadImage;
 * decode via HTMLImageElement → canvas ImageData (reliable across browsers).
 */
async function ensureMapImage(map, id, url) {
  if (!map || map.hasImage?.(id)) return true

  const addFromImageData = (imageData, pixelRatio = 2) => {
    if (!imageData || map.hasImage(id)) return true
    try {
      map.addImage(id, imageData, { pixelRatio })
      return true
    } catch (err) {
      console.warn('[SuperMap] map addImage failed', id, err?.message || err)
      return false
    }
  }

  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image()
      // Same-origin assets do not need CORS; keep anonymous for CDN icons.
      if (!String(url).startsWith('/') && !String(url).startsWith(window.location.origin)) {
        image.crossOrigin = 'anonymous'
      }
      image.onload = () => resolve(image)
      image.onerror = () => reject(new Error(`Failed to load ${url}`))
      image.src = url
    })
    if (typeof img.decode === 'function') {
      try { await img.decode() } catch (_) { /* decode optional */ }
    }
    const w = img.naturalWidth || img.width
    const h = img.naturalHeight || img.height
    if (!w || !h) return false
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return false
    ctx.clearRect(0, 0, w, h)
    ctx.drawImage(img, 0, 0)
    const data = ctx.getImageData(0, 0, w, h)
    if (addFromImageData(data, 2)) return true
  } catch (err) {
    console.warn('[SuperMap] canvas image path failed', id, err?.message || err)
  }

  try {
    const result = await map.loadImage(url)
    const image = result?.data ?? result
    if (!image) return false
    return addFromImageData(image, 1)
  } catch (err) {
    console.warn('[SuperMap] map image load failed', id, err?.message || err)
    return false
  }
}

const CLICKABLE_POINT_LAYERS = [
  'intel-power-points',
  'intel-firms-layer',
  'intel-gdacs-layer',
  'intel-usgs-layer',
  'intel-emsc-layer',
  'intel-nws-layer',
  'intel-nws-fill',
  'intel-volcanoes-layer',
  'intel-nhc-layer',
  'intel-outages-layer',
  'intel-comms-layer',
  'intel-fcc-towers-layer',
  'intel-datacenters-layer',
  'intel-odint-layer',
  'intel-surveillance-capabilities-layer',
  'intel-flock-cameras-layer',
  'intel-flock-cameras-icon',
  'intel-live-webcams-layer',
  'intel-mil-aircraft-layer',
  'intel-mil-aircraft-labels',
  'intel-mil-ships-layer',
  'intel-ioda-layer',
  'mapped-news-layer',
  'mapped-osint-layer',
  'mapped-conflict-events-layer',
  'search-results-layer',
  'intel-saved-points-layer',
  'intel-saved-points-halo',
  'intel-saved-points-label',
]

const MAP_GLYPHS = 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf'

const OSM_STYLE = {
  version: 8,
  glyphs: MAP_GLYPHS,
  sources: {
    osm: {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '© OpenStreetMap',
    },
  },
  layers: [{ id: 'osm', type: 'raster', source: 'osm', minzoom: 0, maxzoom: 19 }],
}

function buildRasterStyle(basemap) {
  const layers = [
    { id: 'basemap', type: 'raster', source: 'basemap', minzoom: 0, maxzoom: 22 },
  ]
  const sources = {
    basemap: {
      type: 'raster',
      tiles: basemap.tiles,
      tileSize: basemap.tileSize || 256,
      attribution: basemap.attribution,
    },
  }
  return { version: 8, glyphs: MAP_GLYPHS, sources, layers }
}

function buildHybridStyle(basemap) {
  const sources = {
    imagery: {
      type: 'raster',
      tiles: basemap.imagery,
      tileSize: basemap.tileSize || 256,
      attribution: basemap.attribution,
    },
    labels: {
      type: 'raster',
      tiles: basemap.labels,
      tileSize: basemap.tileSize || 256,
    },
  }
  const layers = [
    { id: 'imagery', type: 'raster', source: 'imagery', minzoom: 0, maxzoom: 22 },
    { id: 'labels', type: 'raster', source: 'labels', minzoom: 0, maxzoom: 22 },
  ]
  return { version: 8, glyphs: MAP_GLYPHS, sources, layers }
}

const RAILWAY_TILES = [
  'https://a.tiles.openrailwaymap.org/standard/{z}/{x}/{y}.png',
  'https://b.tiles.openrailwaymap.org/standard/{z}/{x}/{y}.png',
  'https://c.tiles.openrailwaymap.org/standard/{z}/{x}/{y}.png',
]

const RAINVIEWER_API = 'https://api.rainviewer.com/public/weather-maps.json'

function sentinelDailyWmsUrl(timeIso) {
  // NASA GIBS daily true-color imagery with explicit TIME parameter.
  const date = timeIso || new Date().toISOString().slice(0, 10)
  return `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_CorrectedReflectance_TrueColor/default/${date}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`
}

function addOrUpdateLayer(map, layerToggles, onLoading, getRadarWanted) {
  const addPower = (geoJson) => {
    if (map.getSource('intel-power')) {
      map.getSource('intel-power').setData(geoJson)
      return
    }
    map.addSource('intel-power', { type: 'geojson', data: geoJson })
    map.addLayer({
      id: 'intel-power-lines',
      type: 'line',
      source: 'intel-power',
      filter: ['in', ['get', 'power'], ['literal', ['line', 'cable']]],
      paint: { 'line-color': '#f59e0b', 'line-width': 2 },
    })
    map.addLayer({
      id: 'intel-power-points',
      type: 'circle',
      source: 'intel-power',
      filter: ['in', ['get', 'power'], ['literal', ['substation', 'plant']]],
      paint: { 'circle-radius': 8, 'circle-color': '#eab308', 'circle-stroke-width': 1, 'circle-stroke-color': '#ca8a04' },
    })
  }

  const removePower = () => {
    if (map.getLayer('intel-power-lines')) map.removeLayer('intel-power-lines')
    if (map.getLayer('intel-power-points')) map.removeLayer('intel-power-points')
    if (map.getSource('intel-power')) map.removeSource('intel-power')
  }

  const addFirms = (geoJson) => {
    if (map.getSource('intel-firms')) {
      map.getSource('intel-firms').setData(geoJson)
      return
    }
    map.addSource('intel-firms', { type: 'geojson', data: geoJson })
    map.addLayer({
      id: 'intel-firms-layer',
      type: 'circle',
      source: 'intel-firms',
      paint: { 'circle-radius': 6, 'circle-color': '#ef4444', 'circle-opacity': 0.9 },
    })
  }

  const removeFirms = () => {
    if (map.getLayer('intel-firms-layer')) map.removeLayer('intel-firms-layer')
    if (map.getSource('intel-firms')) map.removeSource('intel-firms')
  }

  const addGdacs = (geoJson) => {
    if (map.getSource('intel-gdacs')) {
      map.getSource('intel-gdacs').setData(geoJson)
      return
    }
    map.addSource('intel-gdacs', { type: 'geojson', data: geoJson })
    map.addLayer({
      id: 'intel-gdacs-layer',
      type: 'circle',
      source: 'intel-gdacs',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 4, 10, 14],
        'circle-color': '#f97316',
        'circle-opacity': 0.85,
        'circle-stroke-width': 2,
        'circle-stroke-color': '#fff',
      },
    })
  }

  const removeGdacs = () => {
    if (map.getLayer('intel-gdacs-layer')) map.removeLayer('intel-gdacs-layer')
    if (map.getSource('intel-gdacs')) map.removeSource('intel-gdacs')
  }

  const addUsgs = (geoJson) => {
    ensureEmojiIcons(map)
    if (map.getSource('intel-usgs')) {
      map.getSource('intel-usgs').setData(geoJson)
      return
    }
    map.addSource('intel-usgs', { type: 'geojson', data: geoJson })
    map.addLayer(emojiIconLayer('intel-usgs-layer', 'intel-usgs', EMOJI_ICON_IDS.earthquake, { size: 0.85 }))
  }

  const removeUsgs = () => {
    if (map.getLayer('intel-usgs-layer')) map.removeLayer('intel-usgs-layer')
    if (map.getSource('intel-usgs')) map.removeSource('intel-usgs')
  }


  const addEmsc = (geoJson) => {
    ensureEmojiIcons(map)
    if (map.getSource('intel-emsc')) {
      map.getSource('intel-emsc').setData(geoJson)
      return
    }
    map.addSource('intel-emsc', { type: 'geojson', data: geoJson })
    map.addLayer(emojiIconLayer('intel-emsc-layer', 'intel-emsc', EMOJI_ICON_IDS.earthquake, { size: 0.85 }))
  }

  const removeEmsc = () => {
    if (map.getLayer('intel-emsc-layer')) map.removeLayer('intel-emsc-layer')
    if (map.getSource('intel-emsc')) map.removeSource('intel-emsc')
  }

  const addNwsAlerts = (geoJson) => {
    if (map.getSource('intel-nws')) {
      map.getSource('intel-nws').setData(geoJson)
      return
    }
    map.addSource('intel-nws', { type: 'geojson', data: geoJson })
    map.addLayer({
      id: 'intel-nws-fill',
      type: 'fill',
      source: 'intel-nws',
      filter: ['any', ['==', ['geometry-type'], 'Polygon'], ['==', ['geometry-type'], 'MultiPolygon']],
      paint: {
        'fill-color': '#f59e0b',
        'fill-opacity': 0.25,
      },
    })
    map.addLayer({
      id: 'intel-nws-line',
      type: 'line',
      source: 'intel-nws',
      filter: ['any',
        ['==', ['geometry-type'], 'Polygon'],
        ['==', ['geometry-type'], 'MultiPolygon'],
        ['==', ['geometry-type'], 'LineString'],
      ],
      paint: {
        'line-color': '#f59e0b',
        'line-width': 2,
        'line-opacity': 0.8,
      },
    })
    map.addLayer({
      id: 'intel-nws-layer',
      type: 'circle',
      source: 'intel-nws',
      filter: ['==', ['geometry-type'], 'Point'],
      paint: {
        'circle-radius': 7,
        'circle-color': '#f59e0b',
        'circle-opacity': 0.9,
        'circle-stroke-width': 1,
        'circle-stroke-color': '#fff',
      },
    })
  }

  const removeNwsAlerts = () => {
    if (map.getLayer('intel-nws-layer')) map.removeLayer('intel-nws-layer')
    if (map.getLayer('intel-nws-line')) map.removeLayer('intel-nws-line')
    if (map.getLayer('intel-nws-fill')) map.removeLayer('intel-nws-fill')
    if (map.getSource('intel-nws')) map.removeSource('intel-nws')
  }

  const addVolcanoes = (geoJson) => {
    ensureEmojiIcons(map)
    if (map.getSource('intel-volcanoes')) {
      map.getSource('intel-volcanoes').setData(geoJson)
      return
    }
    map.addSource('intel-volcanoes', { type: 'geojson', data: geoJson })
    map.addLayer(emojiIconLayer('intel-volcanoes-layer', 'intel-volcanoes', EMOJI_ICON_IDS.volcano, { size: 1.0 }))
  }

  const removeVolcanoes = () => {
    if (map.getLayer('intel-volcanoes-layer')) map.removeLayer('intel-volcanoes-layer')
    if (map.getSource('intel-volcanoes')) map.removeSource('intel-volcanoes')
  }

  const addNhc = (geoJson) => {
    ensureEmojiIcons(map)
    if (map.getSource('intel-nhc')) {
      map.getSource('intel-nhc').setData(geoJson)
      return
    }
    map.addSource('intel-nhc', { type: 'geojson', data: geoJson })
    map.addLayer(emojiIconLayer('intel-nhc-layer', 'intel-nhc', EMOJI_ICON_IDS.hurricane, { size: 1.05 }))
  }

  const removeNhc = () => {
    if (map.getLayer('intel-nhc-layer')) map.removeLayer('intel-nhc-layer')
    if (map.getSource('intel-nhc')) map.removeSource('intel-nhc')
  }

  const addRailway = () => {
    if (map.getSource('intel-railway')) return
    map.addSource('intel-railway', {
      type: 'raster',
      tiles: RAILWAY_TILES,
      tileSize: 256,
      attribution: '© OpenRailwayMap',
    })
    map.addLayer({ id: 'intel-railway-layer', type: 'raster', source: 'intel-railway' })
  }

  const removeRailway = () => {
    if (map.getLayer('intel-railway-layer')) map.removeLayer('intel-railway-layer')
    if (map.getSource('intel-railway')) map.removeSource('intel-railway')
  }

  const addNoaaRadar = () => {
    if (map.getSource('intel-noaa-radar')) return
    fetch(RAINVIEWER_API, { method: 'GET' })
      .then((r) => r.json())
      .then((data) => {
        if (map.getSource('intel-noaa-radar')) return
        if (typeof getRadarWanted === 'function' && !getRadarWanted()) return
        const host = (data.host || 'https://tilecache.rainviewer.com').replace(/\/$/, '')
        const past = data.radar?.past
        const path = Array.isArray(past) && past.length > 0 ? past[past.length - 1].path : '/v2/radar/0'
        const tileUrl = `${host}${path}/256/{z}/{x}/{y}/2/1_1.png`
        map.addSource('intel-noaa-radar', {
          type: 'raster',
          tiles: [tileUrl],
          tileSize: 256,
          // Prevent unsupported tile requests that render "Zoom Level Not Supported".
          maxzoom: 10,
          attribution: '© RainViewer',
        })
        if (!map.getLayer('intel-noaa-radar-layer')) {
          map.addLayer({
            id: 'intel-noaa-radar-layer',
            type: 'raster',
            source: 'intel-noaa-radar',
            maxzoom: 10.5,
            paint: { 'raster-opacity': 0.7 },
          })
        }
      })
      .catch(() => {})
  }

  const removeNoaaRadar = () => {
    if (map.getLayer('intel-noaa-radar-layer')) map.removeLayer('intel-noaa-radar-layer')
    if (map.getSource('intel-noaa-radar')) map.removeSource('intel-noaa-radar')
  }

  const removeSentinel2BurnScars = () => {
    if (map.getLayer('intel-sentinel2-layer')) map.removeLayer('intel-sentinel2-layer')
    if (map.getSource('intel-sentinel2')) map.removeSource('intel-sentinel2')
  }

  const addSentinel2BurnScars = (_instanceId, timeIso) => {
    removeSentinel2BurnScars()
    const url = sentinelDailyWmsUrl(timeIso)
    map.addSource('intel-sentinel2', {
      type: 'raster',
      tiles: [url],
      tileSize: 256,
      maxzoom: 9,
    })
    map.addLayer({
      id: 'intel-sentinel2-layer',
      type: 'raster',
      source: 'intel-sentinel2',
      maxzoom: 9.5,
      paint: { 'raster-opacity': 0.8 },
    })
  }

  const updateSentinel2Time = (_instanceId, timeIso) => {
    const url = sentinelDailyWmsUrl(timeIso)
    if (!map.getSource('intel-sentinel2')) return
    removeSentinel2BurnScars()
    map.addSource('intel-sentinel2', { type: 'raster', tiles: [url], tileSize: 256, maxzoom: 9 })
    map.addLayer({
      id: 'intel-sentinel2-layer',
      type: 'raster',
      source: 'intel-sentinel2',
      maxzoom: 9.5,
      paint: { 'raster-opacity': 0.8 },
    })
  }

  const addComms = (geoJson) => {
    const fc = geoJson || { type: 'FeatureCollection', features: [] }
    const withLabel = {
      ...fc,
      features: (fc.features || []).map((f) => ({
        ...f,
        properties: {
          ...f.properties,
          label: f.properties?.label || f.properties?.operator || f.properties?.towerId || 'Tower',
        },
      })),
    }
    if (map.getSource('intel-comms')) {
      map.getSource('intel-comms').setData(withLabel)
      return
    }
    map.addSource('intel-comms', { type: 'geojson', data: withLabel })
    map.addLayer({
      id: 'intel-comms-layer',
      type: 'circle',
      source: 'intel-comms',
      paint: {
        'circle-radius': 8,
        'circle-color': '#06b6d4',
        'circle-opacity': 0.9,
        'circle-stroke-width': 2,
        'circle-stroke-color': '#fff',
      },
    })
    map.addLayer({
      id: 'intel-comms-labels',
      type: 'symbol',
      source: 'intel-comms',
      layout: {
        'text-field': ['coalesce', ['get', 'label'], ['get', 'operator'], 'Tower'],
        'text-size': 10,
        'text-anchor': 'top',
        'text-offset': [0, 0.6],
      },
      paint: { 'text-color': '#e6edf3', 'text-halo-color': '#0d1117', 'text-halo-width': 2 },
    })
  }

  const removeComms = () => {
    if (map.getLayer('intel-comms-labels')) map.removeLayer('intel-comms-labels')
    if (map.getLayer('intel-comms-layer')) map.removeLayer('intel-comms-layer')
    if (map.getSource('intel-comms')) map.removeSource('intel-comms')
  }

  const addFccTowers = (geoJson) => {
    ensureEmojiIcons(map)
    const fc = geoJson || { type: 'FeatureCollection', features: [] }
    if (map.getSource('intel-fcc-towers')) {
      map.getSource('intel-fcc-towers').setData(fc)
      return
    }
    map.addSource('intel-fcc-towers', { type: 'geojson', data: fc })
    // FCC / towers marker: 📡 (radio/antenna) — chosen over 🗼 for clarity at small sizes
    map.addLayer(emojiIconLayer('intel-fcc-towers-layer', 'intel-fcc-towers', EMOJI_ICON_IDS.fccTower, { size: 0.8 }))
    map.addLayer({
      id: 'intel-fcc-towers-labels',
      type: 'symbol',
      source: 'intel-fcc-towers',
      layout: {
        'text-field': ['coalesce', ['get', 'registrationNumber'], ['get', 'asrNumber'], 'FCC'],
        'text-size': 9,
        'text-anchor': 'top',
        'text-offset': [0, 0.9],
      },
      paint: { 'text-color': '#e6edf3', 'text-halo-color': '#0d1117', 'text-halo-width': 1 },
    })
  }

  const removeFccTowers = () => {
    if (map.getLayer('intel-fcc-towers-labels')) map.removeLayer('intel-fcc-towers-labels')
    if (map.getLayer('intel-fcc-towers-layer')) map.removeLayer('intel-fcc-towers-layer')
    if (map.getSource('intel-fcc-towers')) map.removeSource('intel-fcc-towers')
  }

  const addDatacenters = (geoJson) => {
    if (map.getSource('intel-datacenters')) {
      map.getSource('intel-datacenters').setData(geoJson)
      return
    }
    map.addSource('intel-datacenters', { type: 'geojson', data: geoJson })
    map.addLayer({
      id: 'intel-datacenters-layer',
      type: 'circle',
      source: 'intel-datacenters',
      paint: {
        'circle-radius': 6,
        'circle-color': '#8b5cf6',
        'circle-opacity': 0.9,
        'circle-stroke-width': 1,
        'circle-stroke-color': '#fff',
      },
    })
  }

  const removeDatacenters = () => {
    if (map.getLayer('intel-datacenters-layer')) map.removeLayer('intel-datacenters-layer')
    if (map.getSource('intel-datacenters')) map.removeSource('intel-datacenters')
  }

  const addOdintRegions = (geoJson) => {
    if (map.getSource('intel-odint')) {
      map.getSource('intel-odint').setData(geoJson)
      return
    }
    map.addSource('intel-odint', { type: 'geojson', data: geoJson })
    map.addLayer({
      id: 'intel-odint-layer',
      type: 'circle',
      source: 'intel-odint',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 6, 5, 12, 8, 18, 10, 22],
        'circle-color': '#06b6d4',
        'circle-opacity': 0.9,
        'circle-stroke-width': 1.5,
        'circle-stroke-color': '#fff',
      },
    })
    map.addLayer({
      id: 'intel-odint-labels',
      type: 'symbol',
      source: 'intel-odint',
      layout: { 'text-field': ['get', 'name'], 'text-size': 11, 'text-offset': [0, 1.2] },
      paint: { 'text-color': '#e6edf3' },
    })
  }

  const removeOdintRegions = () => {
    if (map.getLayer('intel-odint-labels')) map.removeLayer('intel-odint-labels')
    if (map.getLayer('intel-odint-layer')) map.removeLayer('intel-odint-layer')
    if (map.getSource('intel-odint')) map.removeSource('intel-odint')
  }

  const addSurveillanceCapabilities = (geoJson) => {
    if (map.getSource('intel-surveillance-capabilities')) {
      map.getSource('intel-surveillance-capabilities').setData(geoJson)
      return
    }
    map.addSource('intel-surveillance-capabilities', { type: 'geojson', data: geoJson })
    map.addLayer({
      id: 'intel-surveillance-capabilities-layer',
      type: 'circle',
      source: 'intel-surveillance-capabilities',
      paint: {
        'circle-radius': 5,
        'circle-color': '#f59e0b',
        'circle-opacity': 0.85,
      },
    })
  }

  const removeSurveillanceCapabilities = () => {
    if (map.getLayer('intel-surveillance-capabilities-layer')) map.removeLayer('intel-surveillance-capabilities-layer')
    if (map.getSource('intel-surveillance-capabilities')) map.removeSource('intel-surveillance-capabilities')
  }

  /** DeFlock-style cyan ALPR markers (FoggedLens/deflockhopper_maps cameras-us).
   * Clusters stay as cyan circles; photo icon only on unclustered (individual) cameras. */
  const addFlockCameras = (geoJson) => {
    flockCameraFeatures = Array.isArray(geoJson?.features) ? geoJson.features : []
    const hideCircleFallback = () => {
      if (map.getLayer('intel-flock-cameras-icon') && map.getLayer('intel-flock-cameras-layer')) {
        map.setLayoutProperty('intel-flock-cameras-layer', 'visibility', 'none')
      }
    }

    const ensureIconLayer = () => {
      if (!map.getSource('intel-flock-cameras')) return false
      if (!map.hasImage(FLOCK_ICON_ID)) return false
      if (!map.getLayer('intel-flock-cameras-icon')) {
        map.addLayer({
          id: 'intel-flock-cameras-icon',
          type: 'symbol',
          source: 'intel-flock-cameras',
          filter: ['!', ['has', 'point_count']],
          layout: {
            'icon-image': FLOCK_ICON_ID,
            'icon-size': ['interpolate', ['linear'], ['zoom'], 12, 0.65, 16, 1.15],
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
            'icon-anchor': 'center',
          },
        })
      }
      hideCircleFallback()
      return true
    }

    const mountLayers = () => {
      if (map.getSource('intel-flock-cameras')) {
        map.getSource('intel-flock-cameras').setData(geoJson)
        ensureIconLayer()
        buildFlockCones(map)
        return
      }
      map.addSource('intel-flock-cameras', {
        type: 'geojson',
        data: geoJson,
        cluster: true,
        clusterRadius: 50,
        clusterMaxZoom: 12,
      })
      // Density clusters — DeFlock cyan (#4DA6FF); never use photo icons here
      map.addLayer({
        id: 'intel-flock-cameras-clusters',
        type: 'circle',
        source: 'intel-flock-cameras',
        filter: ['has', 'point_count'],
        paint: {
          'circle-color': '#4DA6FF',
          'circle-opacity': 0.75,
          'circle-radius': ['step', ['get', 'point_count'], 14, 25, 18, 100, 24, 500, 30],
          'circle-stroke-width': 1.5,
          'circle-stroke-color': '#93CBFF',
        },
      })
      map.addLayer({
        id: 'intel-flock-cameras-cluster-count',
        type: 'symbol',
        source: 'intel-flock-cameras',
        filter: ['has', 'point_count'],
        layout: {
          'text-field': ['get', 'point_count_abbreviated'],
          'text-size': 11,
          'text-allow-overlap': true,
        },
        paint: { 'text-color': '#0b1220' },
      })
      // Fallback cyan dots only until the photo sprite finishes loading
      map.addLayer({
        id: 'intel-flock-cameras-layer',
        type: 'circle',
        source: 'intel-flock-cameras',
        filter: ['!', ['has', 'point_count']],
        paint: {
          'circle-color': '#4DA6FF',
          'circle-radius': 5,
          'circle-opacity': 0.9,
          'circle-stroke-width': 2,
          'circle-stroke-color': '#93CBFF',
        },
      })
      ensureIconLayer()
    }

    mountLayers()
    buildFlockCones(map)
    if (map.hasImage(FLOCK_ICON_ID)) {
      ensureIconLayer()
      return
    }
    ensureMapImage(map, FLOCK_ICON_ID, FLOCK_MARKER_URL).then((ok) => {
      if (!ok || !map.getStyle?.()) return
      ensureIconLayer()
    })
    // Re-attach after style swaps / missing-image events (common on Firefox + basemap remount).
    const onMissing = (e) => {
      if (e?.id !== FLOCK_ICON_ID) return
      ensureMapImage(map, FLOCK_ICON_ID, FLOCK_MARKER_URL).then((ok) => {
        if (ok) ensureIconLayer()
      })
    }
    map.off('styleimagemissing', onMissing)
    map.on('styleimagemissing', onMissing)
  }

  const removeFlockCameras = () => {
    ;[
      'intel-flock-cones-line',
      'intel-flock-cones-fill',
      'intel-flock-cameras-icon',
      'intel-flock-cameras-layer',
      'intel-flock-cameras-glow',
      'intel-flock-cameras-cluster-count',
      'intel-flock-cameras-clusters',
    ].forEach((id) => {
      if (map.getLayer(id)) map.removeLayer(id)
    })
    if (map.getSource('intel-flock-cones')) map.removeSource('intel-flock-cones')
    if (map.getSource('intel-flock-cameras')) map.removeSource('intel-flock-cameras')
  }

  /** Windy live webcam markers (viewport-fetched; no clustering — counts stay small). */
  const addLiveWebcams = (geoJson) => {
    if (map.getSource('intel-live-webcams')) {
      map.getSource('intel-live-webcams').setData(geoJson)
      return
    }
    map.addSource('intel-live-webcams', {
      type: 'geojson',
      data: geoJson,
    })
    map.addLayer({
      id: 'intel-live-webcams-layer',
      type: 'circle',
      source: 'intel-live-webcams',
      paint: {
        'circle-color': '#22d3ee',
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 5, 14, 9],
        'circle-opacity': 0.9,
        'circle-stroke-width': 1.5,
        'circle-stroke-color': '#ecfeff',
      },
    })
  }

  const removeLiveWebcams = () => {
    if (map.getLayer('intel-live-webcams-layer')) map.removeLayer('intel-live-webcams-layer')
    if (map.getSource('intel-live-webcams')) map.removeSource('intel-live-webcams')
  }

  const addUtilityOutages = (geoJson) => {
    if (map.getSource('intel-outages')) {
      map.getSource('intel-outages').setData(geoJson)
      return
    }
    map.addSource('intel-outages', { type: 'geojson', data: geoJson })
    map.addLayer({
      id: 'intel-outages-layer',
      type: 'circle',
      source: 'intel-outages',
      paint: { 'circle-radius': 6, 'circle-color': '#ef4444', 'circle-opacity': 0.9 },
    })
  }

  const removeUtilityOutages = () => {
    if (map.getLayer('intel-outages-layer')) map.removeLayer('intel-outages-layer')
    if (map.getSource('intel-outages')) map.removeSource('intel-outages')
  }

  const addAoiSaved = (fc) => {
    if (map.getSource('intel-aoi-saved')) {
      map.getSource('intel-aoi-saved').setData(fc)
      return
    }
    map.addSource('intel-aoi-saved', { type: 'geojson', data: fc })
    map.addLayer({
      id: 'intel-aoi-saved-layer',
      type: 'fill',
      source: 'intel-aoi-saved',
      paint: { 'fill-color': '#22c55e', 'fill-opacity': 0.25 },
    })
    map.addLayer({
      id: 'intel-aoi-saved-outline',
      type: 'line',
      source: 'intel-aoi-saved',
      paint: { 'line-color': '#22c55e', 'line-width': 2 },
    })
  }

  const removeAoiSaved = () => {
    if (map.getLayer('intel-aoi-saved-outline')) map.removeLayer('intel-aoi-saved-outline')
    if (map.getLayer('intel-aoi-saved-layer')) map.removeLayer('intel-aoi-saved-layer')
    if (map.getSource('intel-aoi-saved')) map.removeSource('intel-aoi-saved')
  }

  const addOverpassTemp = (geoJson) => {
    if (map.getSource('overpass-temp')) {
      map.getSource('overpass-temp').setData(geoJson)
      return
    }
    map.addSource('overpass-temp', { type: 'geojson', data: geoJson })
    map.addLayer({
      id: 'overpass-temp-fill',
      type: 'fill',
      source: 'overpass-temp',
      filter: ['==', ['geometry-type'], 'Polygon'],
      paint: { 'fill-color': '#06b6d4', 'fill-opacity': 0.3 },
    })
    map.addLayer({
      id: 'overpass-temp-line',
      type: 'line',
      source: 'overpass-temp',
      filter: ['in', ['geometry-type'], ['literal', ['LineString', 'Polygon']]],
      paint: { 'line-color': '#06b6d4', 'line-width': 2 },
    })
    map.addLayer({
      id: 'overpass-temp-points',
      type: 'circle',
      source: 'overpass-temp',
      filter: ['==', ['geometry-type'], 'Point'],
      paint: { 'circle-radius': 8, 'circle-color': '#06b6d4', 'circle-opacity': 0.8 },
    })
  }

  const removeOverpassTemp = () => {
    if (map.getLayer('overpass-temp-points')) map.removeLayer('overpass-temp-points')
    if (map.getLayer('overpass-temp-line')) map.removeLayer('overpass-temp-line')
    if (map.getLayer('overpass-temp-fill')) map.removeLayer('overpass-temp-fill')
    if (map.getSource('overpass-temp')) map.removeSource('overpass-temp')
  }

  const addMappedNews = (geoJson) => {
    ensureEmojiIcons(map)
    if (map.getSource('mapped-news')) {
      map.getSource('mapped-news').setData(geoJson)
      return
    }
    map.addSource('mapped-news', { type: 'geojson', data: geoJson })
    map.addLayer(emojiIconLayer('mapped-news-layer', 'mapped-news', EMOJI_ICON_IDS.news, { size: 0.9 }))
    map.addLayer({
      id: 'mapped-news-labels',
      type: 'symbol',
      source: 'mapped-news',
      layout: {
        'text-field': ['get', 'label'],
        'text-size': 11,
        'text-anchor': 'top',
        'text-offset': [0, 1.1],
      },
      paint: { 'text-color': '#e6edf3', 'text-halo-color': '#0d1117', 'text-halo-width': 2 },
    })
  }

  const removeMappedNews = () => {
    if (map.getLayer('mapped-news-labels')) map.removeLayer('mapped-news-labels')
    if (map.getLayer('mapped-news-layer')) map.removeLayer('mapped-news-layer')
    if (map.getSource('mapped-news')) map.removeSource('mapped-news')
  }

  const addMappedOsint = (geoJson) => {
    ensureEmojiIcons(map)
    if (map.getSource('mapped-osint')) {
      map.getSource('mapped-osint').setData(geoJson)
      return
    }
    map.addSource('mapped-osint', { type: 'geojson', data: geoJson })
    map.addLayer(emojiIconLayer('mapped-osint-layer', 'mapped-osint', EMOJI_ICON_IDS.osint, { size: 0.9 }))
    map.addLayer({
      id: 'mapped-osint-labels',
      type: 'symbol',
      source: 'mapped-osint',
      layout: {
        'text-field': ['get', 'label'],
        'text-size': 11,
        'text-anchor': 'top',
        'text-offset': [0, 1.1],
      },
      paint: { 'text-color': '#fef3c7', 'text-halo-color': '#0d1117', 'text-halo-width': 2 },
    })
  }

  const removeMappedOsint = () => {
    if (map.getLayer('mapped-osint-labels')) map.removeLayer('mapped-osint-labels')
    if (map.getLayer('mapped-osint-layer')) map.removeLayer('mapped-osint-layer')
    if (map.getSource('mapped-osint')) map.removeSource('mapped-osint')
  }

  const addMappedConflictEvents = (geoJson) => {
    if (map.getSource('mapped-conflict-events')) {
      map.getSource('mapped-conflict-events').setData(geoJson)
      return
    }
    map.addSource('mapped-conflict-events', { type: 'geojson', data: geoJson })
    map.addLayer({
      id: 'mapped-conflict-events-layer',
      type: 'circle',
      source: 'mapped-conflict-events',
      paint: {
        'circle-radius': 10,
        'circle-color': '#b91c1c',
        'circle-stroke-width': 2,
        'circle-stroke-color': '#fcd34d',
      },
    })
    map.addLayer({
      id: 'mapped-conflict-events-labels',
      type: 'symbol',
      source: 'mapped-conflict-events',
      layout: {
        'text-field': ['coalesce', ['get', 'label'], ['get', 'title'], 'Event'],
        'text-size': 11,
        'text-anchor': 'top',
        'text-offset': [0, 0.8],
      },
      paint: { 'text-color': '#fef3c7', 'text-halo-color': '#0d1117', 'text-halo-width': 2 },
    })
  }

  const removeMappedConflictEvents = () => {
    if (map.getLayer('mapped-conflict-events-labels')) map.removeLayer('mapped-conflict-events-labels')
    if (map.getLayer('mapped-conflict-events-layer')) map.removeLayer('mapped-conflict-events-layer')
    if (map.getSource('mapped-conflict-events')) map.removeSource('mapped-conflict-events')
  }

  const addSearchResults = (geoJson) => {
    const fc = geoJson && geoJson.features?.length ? geoJson : { type: 'FeatureCollection', features: [] }
    if (map.getSource('search-results')) {
      map.getSource('search-results').setData(fc)
      return
    }
    map.addSource('search-results', { type: 'geojson', data: fc })
    map.addLayer({
      id: 'search-results-layer',
      type: 'circle',
      source: 'search-results',
      paint: {
        'circle-radius': 10,
        'circle-color': '#22c55e',
        'circle-stroke-width': 2,
        'circle-stroke-color': '#fff',
      },
    })
    map.addLayer({
      id: 'search-results-labels',
      type: 'symbol',
      source: 'search-results',
      layout: {
        'text-field': ['get', 'title'],
        'text-size': 11,
        'text-anchor': 'top',
        'text-offset': [0, 0.8],
      },
      paint: { 'text-color': '#e6edf3', 'text-halo-color': '#0d1117', 'text-halo-width': 2 },
    })
  }

  const removeSearchResults = () => {
    if (map.getLayer('search-results-labels')) map.removeLayer('search-results-labels')
    if (map.getLayer('search-results-layer')) map.removeLayer('search-results-layer')
    if (map.getSource('search-results')) map.removeSource('search-results')
  }

  const addTerminator = (geoJson) => {
    if (map.getSource('intel-terminator')) {
      map.getSource('intel-terminator').setData(geoJson)
      return
    }
    map.addSource('intel-terminator', { type: 'geojson', data: geoJson })
    map.addLayer({
      id: 'intel-terminator-fill',
      type: 'fill',
      source: 'intel-terminator',
      paint: { 'fill-color': '#000000', 'fill-opacity': 0.25 },
    })
    map.addLayer({
      id: 'intel-terminator-line',
      type: 'line',
      source: 'intel-terminator',
      paint: { 'line-color': '#f59e0b', 'line-width': 1.5 },
    })
  }

  const removeTerminator = () => {
    if (map.getLayer('intel-terminator-line')) map.removeLayer('intel-terminator-line')
    if (map.getLayer('intel-terminator-fill')) map.removeLayer('intel-terminator-fill')
    if (map.getSource('intel-terminator')) map.removeSource('intel-terminator')
  }

  const addMilAircraft = (geoJson) => {
    try {
      if (!map || typeof map.getSource !== 'function') return
      ensureMovementIcons(map)
      if (map.getSource('intel-mil-aircraft')) {
        map.getSource('intel-mil-aircraft').setData(geoJson)
        return
      }
      map.addSource('intel-mil-aircraft', { type: 'geojson', data: geoJson })
      map.addLayer({
        id: 'intel-mil-aircraft-layer',
        type: 'symbol',
        source: 'intel-mil-aircraft',
        layout: aircraftIconLayout(),
      })
      map.addLayer({
        id: 'intel-mil-aircraft-labels',
        type: 'symbol',
        source: 'intel-mil-aircraft',
        layout: {
          'text-field': ['get', 'title'],
          'text-size': 10,
          'text-anchor': 'top',
          'text-offset': [0, 1.0],
        },
        paint: { 'text-color': '#fbbf24', 'text-halo-color': '#0d1117', 'text-halo-width': 2 },
      })
    } catch (_) {
      // Map may have been destroyed (e.g. tab switched) before async fetch completed
    }
  }

  const addMilShips = () => {
    try {
      if (!map || typeof map.getSource !== 'function') return
      ensureMovementIcons(map)
      installRouteLayers(map, 'intel-movement-route')
      if (map.getSource('intel-mil-ships')) return
      map.addSource('intel-mil-ships', {
        type: 'vector',
        url: SHIP_TILES,
        attribution: 'Open Waters AIS',
      })
      map.addLayer({
        id: 'intel-mil-ships-layer',
        type: 'symbol',
        source: 'intel-mil-ships',
        'source-layer': 'vessels',
        layout: shipIconLayout(),
      })
    } catch { /* map gone */ }
  }

  const removeMilShips = () => {
    if (!map || typeof map.getSource !== 'function') return
    if (map.getLayer('intel-mil-ships-layer')) map.removeLayer('intel-mil-ships-layer')
    if (map.getSource('intel-mil-ships')) map.removeSource('intel-mil-ships')
    setRouteData(map, 'intel-movement-route', [])
  }

  const removeMilAircraft = () => {
    if (!map || typeof map.getSource !== 'function') return
    if (map.getLayer('intel-mil-aircraft-labels')) map.removeLayer('intel-mil-aircraft-labels')
    if (map.getLayer('intel-mil-aircraft-layer')) map.removeLayer('intel-mil-aircraft-layer')
    if (map.getSource('intel-mil-aircraft')) map.removeSource('intel-mil-aircraft')
  }

  const addFrontline = (geoJson) => {
    if (map.getSource('intel-frontline')) {
      map.getSource('intel-frontline').setData(geoJson)
      return
    }
    map.addSource('intel-frontline', { type: 'geojson', data: geoJson })
    map.addLayer({
      id: 'intel-frontline-fill',
      type: 'fill',
      source: 'intel-frontline',
      // No geometry-type filter: the DeepState feed is MultiPolygon.
      paint: {
        'fill-color': ['coalesce', ['get', 'fill'], '#ef4444'],
        'fill-opacity': 0.35,
      },
    })
    map.addLayer({
      id: 'intel-frontline-line',
      type: 'line',
      source: 'intel-frontline',
      paint: {
        'line-color': ['coalesce', ['get', 'stroke'], '#ef4444'],
        'line-width': 2.5,
      },
    })
  }

  const removeFrontline = () => {
    if (map.getLayer('intel-frontline-line')) map.removeLayer('intel-frontline-line')
    if (map.getLayer('intel-frontline-fill')) map.removeLayer('intel-frontline-fill')
    if (map.getSource('intel-frontline')) map.removeSource('intel-frontline')
  }

  const addIodaOutages = (geoJson) => {
    if (map.getSource('intel-ioda')) {
      map.getSource('intel-ioda').setData(geoJson)
      return
    }
    map.addSource('intel-ioda', { type: 'geojson', data: geoJson })
    map.addLayer({
      id: 'intel-ioda-layer',
      type: 'circle',
      source: 'intel-ioda',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['coalesce', ['to-number', ['get', 'level']], 0], 0, 6, 100, 18],
        'circle-color': '#f43f5e',
        'circle-opacity': 0.8,
        'circle-stroke-width': 2,
        'circle-stroke-color': '#fff',
      },
    })
    map.addLayer({
      id: 'intel-ioda-labels',
      type: 'symbol',
      source: 'intel-ioda',
      layout: {
        'text-field': ['get', 'title'],
        'text-size': 10,
        'text-anchor': 'top',
        'text-offset': [0, 1],
      },
      paint: { 'text-color': '#fda4af', 'text-halo-color': '#0d1117', 'text-halo-width': 2 },
    })
  }

  const removeIodaOutages = () => {
    if (map.getLayer('intel-ioda-labels')) map.removeLayer('intel-ioda-labels')
    if (map.getLayer('intel-ioda-layer')) map.removeLayer('intel-ioda-layer')
    if (map.getSource('intel-ioda')) map.removeSource('intel-ioda')
  }

  const addCrimeStates = (geoJson) => {
    if (map.getSource('intel-crime-states')) {
      map.getSource('intel-crime-states').setData(geoJson)
      return
    }
    map.addSource('intel-crime-states', { type: 'geojson', data: geoJson })
    map.addLayer({
      id: 'intel-crime-states-fill',
      type: 'fill',
      source: 'intel-crime-states',
      paint: {
        'fill-color': CRIME_RATE_COLOR_EXPRESSION,
        'fill-opacity': 0.62,
      },
    })
    map.addLayer({
      id: 'intel-crime-states-outline',
      type: 'line',
      source: 'intel-crime-states',
      paint: {
        'line-color': '#0b1220',
        'line-width': 0.8,
        'line-opacity': 0.85,
      },
    })
  }

  const removeCrimeStates = () => {
    if (map.getLayer('intel-crime-states-outline')) map.removeLayer('intel-crime-states-outline')
    if (map.getLayer('intel-crime-states-fill')) map.removeLayer('intel-crime-states-fill')
    if (map.getSource('intel-crime-states')) map.removeSource('intel-crime-states')
  }

  return {
    addRailway,
    removeRailway,
    addPower,
    removePower,
    addFirms,
    removeFirms,
    addGdacs,
    removeGdacs,
    addUsgs,
    removeUsgs,
    addEmsc,
    removeEmsc,
    addNwsAlerts,
    removeNwsAlerts,
    addVolcanoes,
    removeVolcanoes,
    addNhc,
    removeNhc,
    addNoaaRadar,
    removeNoaaRadar,
    addSentinel2BurnScars,
    removeSentinel2BurnScars,
    updateSentinel2Time,
    addComms,
    removeComms,
    addFccTowers,
    removeFccTowers,
    addDatacenters,
    removeDatacenters,
    addOdintRegions,
    removeOdintRegions,
    addSurveillanceCapabilities,
    removeSurveillanceCapabilities,
    addFlockCameras,
    removeFlockCameras,
    addLiveWebcams,
    removeLiveWebcams,
    addUtilityOutages,
    removeUtilityOutages,
    addAoiSaved,
    removeAoiSaved,
    addOverpassTemp,
    removeOverpassTemp,
    addMappedNews,
    removeMappedNews,
    addMappedOsint,
    removeMappedOsint,
    addMappedConflictEvents,
    removeMappedConflictEvents,
    addSearchResults,
    removeSearchResults,
    addTerminator,
    removeTerminator,
    addMilAircraft,
    removeMilAircraft,
    addMilShips,
    removeMilShips,
    addFrontline,
    removeFrontline,
    addIodaOutages,
    removeIodaOutages,
    addCrimeStates,
    removeCrimeStates,
  }
}

function sentinelTimeToIso(sentinelTime) {
  const d = new Date()
  if (sentinelTime === '24h') d.setDate(d.getDate() - 1)
  else if (sentinelTime === '1w') d.setDate(d.getDate() - 7)
  else if (sentinelTime === '1m') d.setMonth(d.getMonth() - 1)
  return d.toISOString().slice(0, 10)
}

const API_BASE = getApiBase()

function readPendingPinMedia(detail) {
  let pending = null
  try {
    const raw = sessionStorage.getItem('supermap.pending-pin')
    if (raw) pending = JSON.parse(raw)
  } catch {
    pending = null
  }
  sessionStorage.removeItem('supermap.pending-pin')
  const storedTitle = sessionStorage.getItem('supermap.pending-pin-title')
  if (storedTitle) sessionStorage.removeItem('supermap.pending-pin-title')
  const fromDetail = detail && typeof detail === 'object' ? detail : {}
  return {
    title: fromDetail.title || pending?.title || storedTitle || '',
    url: fromDetail.url || pending?.url || '',
    image: fromDetail.image || pending?.image || '',
    summary: fromDetail.summary || pending?.summary || '',
    mediaKind: fromDetail.mediaKind || pending?.mediaKind || pending?.kind || '',
  }
}

function accountPlaceFeature(item) {
  const lat = Number(item?.location?.lat)
  const lon = Number(item?.location?.lon)
  const geometry = item?.payload?.geometry
  const pointOk = Number.isFinite(lat) && Number.isFinite(lon)
  if (!geometry && !pointOk) return null
  const summary = item.payload?.summary || item.summary || ''
  return {
    type: 'Feature',
    id: item.id,
    properties: {
      title: item.title || 'Pinned place',
      icon: item.payload?.icon || '📍',
      source: item.payload?.listName || 'General',
      notes: summary,
      summary,
      url: item.payload?.url || '',
      image: item.payload?.image || '',
      mediaKind: item.payload?.mediaKind || '',
      category: item.payload?.category || '',
      sidc: item.payload?.sidc || '',
      label: item.payload?.label || '',
      accountPin: true,
    },
    geometry: geometry || { type: 'Point', coordinates: [lon, lat] },
  }
}

function mergeAccountPlaces(localFc, vault) {
  const places = (vault || []).filter((item) => item?.type === 'place').map(accountPlaceFeature).filter(Boolean)
  const accountIds = new Set(places.map((feature) => feature.id))
  const kept = (localFc?.features || []).filter((feature) => !accountIds.has(feature.id) && !feature?.properties?.accountPin)
  return { type: 'FeatureCollection', features: [...kept, ...places] }
}

export default function MapView({
  basemapId,
  overlayBasemapId = null,
  layerToggles,
  isMapLoading,
  onLoadingChange,
  overpassResults,
  onOverpassResultsClear,
  sentinelTime = '24h',
  flyToTarget,
  onFlyToComplete,
  onSearchDataUpdate,
  layerFilterKeyword = '',
  searchResultsGeoJson = null,
  activeView = 'osint-map',
  eventCountry = null,
  eventFilterByView = false,
  weatherCoords = null,
  mapCenter = null,
  onMapCenterChange = null,
  overlayOpacity = 0.6,
  chromePrefs = {},
  onChromeChange = null,
  onToggleLayers = null,
  onOpenOverpass = null,
  onOverpassResults = null,
  onEnableDraw = null,
}) {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const shipPopupToken = useRef(0)
  const drawRef = useRef(null)
  const drawHandlerRef = useRef(null)
  const exploreDrawRef = useRef(null)
  const exploreAdditionalToolsRef = useRef(null)
  const legendControlRef = useRef(null)
  const globeMinimapRef = useRef(null)
  const mapReadyRef = useRef(false)
  const layerTogglesRef = useRef(layerToggles)
  const sentinelTimeRef = useRef(sentinelTime)
  const activeViewRef = useRef(activeView)
  const eventFilterByViewRef = useRef(eventFilterByView)
  const moveendPendingRef = useRef(null)
  const onMapCenterChangeRef = useRef(onMapCenterChange)
  onMapCenterChangeRef.current = onMapCenterChange
  const tapPinModeRef = useRef(false)
  const lastCenterRef = useRef([0, 20])
  const lastZoomRef = useRef(2)
  const [mapBoundsKey, setMapBoundsKey] = useState(0)
  const [pointIcon, setPointIcon] = useState('📍')
  layerTogglesRef.current = layerToggles
  sentinelTimeRef.current = sentinelTime
  activeViewRef.current = activeView
  eventFilterByViewRef.current = eventFilterByView

  const [powerZoomWarning, setPowerZoomWarning] = useState(false)
  const [webcamZoomHint, setWebcamZoomHint] = useState(false)
  const [webcamEmptyHint, setWebcamEmptyHint] = useState(false)
  const [webcamStatusMsg, setWebcamStatusMsg] = useState('')
  /** Full-res live webcam lightbox: { title, place, image, source, openUrl, bust }. */
  const [webcamLightbox, setWebcamLightbox] = useState(null)
  const [webcamStageFullscreen, setWebcamStageFullscreen] = useState(false)
  const webcamStageRef = useRef(null)

  const exitWebcamStageFullscreen = useCallback(async () => {
    const doc = document
    const fsEl = doc.fullscreenElement || doc.webkitFullscreenElement
    try {
      if (fsEl) {
        const exit = doc.exitFullscreen || doc.webkitExitFullscreen
        if (exit) await exit.call(doc)
      }
    } catch (_) {
      /* ignore */
    }
    setWebcamStageFullscreen(false)
  }, [])

  // Strategic layers: one snapshot-backed source each, five toggles.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return undefined
    const toggles = layerToggles || {}
    let cancelled = false

    const add = (id, collection, specs) => {
      try {
        const sourceId = `intel-${id}`
        if (map.getSource(sourceId)) {
          map.getSource(sourceId).setData(collection)
          return
        }
        map.addSource(sourceId, { type: 'geojson', data: collection })
        for (const spec of specs) map.addLayer({ ...spec, source: sourceId })
      } catch (err) {
        console.warn('[MapView] strategic layer:', id, err.message)
      }
    }

    const remove = (id) => {
      try {
        for (const layer of map.getStyle()?.layers || []) {
          if (layer.id.startsWith(`intel-${id}-`)) map.removeLayer(layer.id)
        }
        if (map.getSource(`intel-${id}`)) map.removeSource(`intel-${id}`)
      } catch (err) {
        void err
      }
    }

    const layers = [
      {
        toggle: 'warspottingLosses',
        id: 'warspotting',
        load: fetchStrategicWarspotting,
        specs: [{
          id: 'intel-warspotting-layer',
          type: 'circle',
          filter: ['==', ['geometry-type'], 'Point'],
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 2.5, 8, 5],
            'circle-color': [
              'match', ['get', 'status'],
              'destroyed', '#ef4444',
              'damaged', '#f97316',
              'abandoned', '#9ca3af',
              'captured', '#3dd68c',
              '#ef4444',
            ],
            'circle-stroke-color': '#0b1220',
            'circle-stroke-width': 1,
            'circle-opacity': 0.85,
          },
        }],
      },
      {
        toggle: 'ucdpEvents',
        id: 'ucdp',
        load: fetchStrategicUcdp,
        specs: [{
          id: 'intel-ucdp-layer',
          type: 'circle',
          filter: ['==', ['geometry-type'], 'Point'],
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['get', 'deaths'], 0, 3, 10, 4, 50, 7, 200, 12],
            'circle-color': [
              'interpolate', ['linear'], ['get', 'deaths'],
              0, '#fbbf24', 10, '#f97316', 50, '#ef4444', 200, '#b91c1c',
            ],
            'circle-opacity': 0.7,
            'circle-stroke-color': '#0b1220',
            'circle-stroke-width': 0.8,
          },
        }],
      },
      {
        toggle: 'satelliteTracks',
        id: 'satellites',
        load: fetchStrategicSatellites,
        specs: [
          {
            id: 'intel-satellites-track',
            type: 'line',
            filter: ['!=', ['get', 'track'], null],
            paint: { 'line-color': '#58a6ff', 'line-width': 1.1, 'line-opacity': 0.55, 'line-dasharray': [2, 2] },
          },
          {
            id: 'intel-satellites-layer',
            type: 'circle',
            filter: ['==', ['geometry-type'], 'Point'],
            paint: {
              'circle-radius': 3,
              'circle-color': ['match', ['get', 'group'], 'military', '#f97316', 'stations', '#3dd68c', '#58a6ff'],
              'circle-stroke-color': '#0b1220',
              'circle-stroke-width': 1,
            },
          },
        ],
      },
      {
        toggle: 'radiationSafecast',
        id: 'radiation',
        load: fetchStrategicRadiation,
        specs: [{
          id: 'intel-radiation-layer',
          type: 'circle',
          filter: ['==', ['geometry-type'], 'Point'],
          paint: {
            'circle-radius': 2.6,
            'circle-color': [
              'interpolate', ['linear'], ['get', 'value'],
              0, '#3dd68c', 100, '#fbbf24', 500, '#f97316', 2000, '#ef4444',
            ],
            'circle-opacity': 0.75,
          },
        }],
      },
      {
        toggle: 'weatherBalloons',
        id: 'balloons',
        load: fetchStrategicBalloons,
        specs: [{
          id: 'intel-balloons-layer',
          type: 'circle',
          filter: ['==', ['geometry-type'], 'Point'],
          paint: {
            'circle-radius': 3,
            'circle-color': '#c084fc',
            'circle-stroke-color': '#0b1220',
            'circle-stroke-width': 1,
          },
        }],
      },
    ]

    for (const layer of layers) {
      if (!toggles[layer.toggle]) {
        remove(layer.id)
        continue
      }
      layer.load()
        .then((collection) => {
          if (cancelled || !collection) return
          add(layer.id, collection, layer.specs)
        })
        .catch(() => undefined)
    }

    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- layers follow their toggles only
  }, [layerToggles])

  const closeWebcamLightbox = useCallback(() => {
    exitWebcamStageFullscreen()
    setWebcamLightbox(null)
  }, [exitWebcamStageFullscreen])

  const toggleWebcamStageFullscreen = useCallback(async () => {
    const stage = webcamStageRef.current
    if (!stage) return
    const doc = document
    const fsEl = doc.fullscreenElement || doc.webkitFullscreenElement
    try {
      if (fsEl === stage) {
        await exitWebcamStageFullscreen()
        return
      }
      if (fsEl) {
        const exit = doc.exitFullscreen || doc.webkitExitFullscreen
        if (exit) await exit.call(doc)
      }
      const req = stage.requestFullscreen || stage.webkitRequestFullscreen
      if (typeof req === 'function') {
        await req.call(stage)
        setWebcamStageFullscreen(true)
      } else {
        setWebcamStageFullscreen((v) => !v)
      }
    } catch (_) {
      // Fallback CSS fullscreen when Fullscreen API is blocked / unavailable.
      setWebcamStageFullscreen((v) => !v)
    }
  }, [exitWebcamStageFullscreen])

  useEffect(() => {
    const syncFs = () => {
      const stage = webcamStageRef.current
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement
      // Sync native Fullscreen API; CSS-only fallback is toggled in catch paths.
      if (fsEl) {
        setWebcamStageFullscreen(fsEl === stage)
        return
      }
      const hasApi = stage && (stage.requestFullscreen || stage.webkitRequestFullscreen)
      if (hasApi) setWebcamStageFullscreen(false)
    }
    document.addEventListener('fullscreenchange', syncFs)
    document.addEventListener('webkitfullscreenchange', syncFs)
    return () => {
      document.removeEventListener('fullscreenchange', syncFs)
      document.removeEventListener('webkitfullscreenchange', syncFs)
    }
  }, [])

  useEffect(() => {
    if (!webcamLightbox) setWebcamStageFullscreen(false)
  }, [webcamLightbox])

  const [mapInstance, setMapInstance] = useState(null)
  const [draftPin, setDraftPin] = useState(null)
  const draftMarkerRef = useRef(null)
  const [pinEditorOpen, setPinEditorOpen] = useState(false)
  const [pinEditorPin, setPinEditorPin] = useState(null)
  const [pinEditorIsNew, setPinEditorIsNew] = useState(false)
  const { vault, pinLists, saveMapPin, deleteSavedItem, createPinList, authReady, user, showToast } = useSuperMapAccount()
  const searchDataByLayerRef = useRef({})
  const onSearchDataUpdateRef = useRef(onSearchDataUpdate)
  onSearchDataUpdateRef.current = onSearchDataUpdate

  const buildSearchEntries = useCallback(() => {
    const entries = []
    Object.entries(searchDataByLayerRef.current).forEach(([layer, fc]) => {
      ;(fc.features || []).forEach((f, i) => {
        const c = f.geometry?.coordinates
        const lng = c?.[0]
        const lat = c?.[1]
        if (lng == null || lat == null) return
        const title =
          f.properties?.name ||
          f.properties?.title ||
          f.properties?.place ||
          f.properties?.eventname ||
          `${layer} ${i + 1}`
        entries.push({
          type: 'point',
          id: `${layer}-${i}`,
          title: String(title).slice(0, 80),
          searchText: String(title),
          lng,
          lat,
          layer,
          properties: f.properties,
        })
      })
    })
    return entries
  }, [])

  const pushSearchLayerRef = useRef(() => {})
  pushSearchLayerRef.current = (layer, geoJson) => {
    searchDataByLayerRef.current[layer] = geoJson || { type: 'FeatureCollection', features: [] }
    onSearchDataUpdateRef.current?.(buildSearchEntries())
  }

  const upsertSavedPointsLayer = useCallback((fc) => {
    const map = mapRef.current
    if (!map || !mapReadyRef.current) return
    const stamped = stampPinIcons(map, fc)
    const withIds = {
      type: 'FeatureCollection',
      features: (stamped.features || []).map((feature) => ({
        ...feature,
        properties: {
          ...(feature.properties || {}),
          pinId: feature.id ?? feature.properties?.pinId ?? '',
        },
      })),
    }
    if (map.getLayer('intel-saved-points-base')) map.removeLayer('intel-saved-points-base')
    if (!map.getSource('intel-saved-points')) {
      map.addSource('intel-saved-points', { type: 'geojson', data: withIds })
    } else {
      map.getSource('intel-saved-points').setData(withIds)
    }
    if (!map.getLayer('intel-saved-points-halo')) {
      map.addLayer({
        id: 'intel-saved-points-halo',
        type: 'circle',
        source: 'intel-saved-points',
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-radius': 14,
          'circle-color': '#e6edf3',
          'circle-opacity': 0.16,
        },
      })
    }
    const ensurePinLabel = () => {
      if (map.getLayer('intel-saved-points-label') || !map.getSource('intel-saved-points')) return
      map.addLayer({
        id: 'intel-saved-points-label',
        type: 'symbol',
        source: 'intel-saved-points',
        minzoom: 12,
        filter: ['==', ['geometry-type'], 'Point'],
        layout: {
          'text-field': ['coalesce', ['get', 'title'], ''],
          'text-font': ['Open Sans Regular'],
          'text-size': 12,
          'text-max-width': 12,
          'text-offset': [0, 1.6],
          'text-anchor': 'top',
        },
        paint: {
          'text-color': '#e6edf3',
          'text-halo-color': '#0d1117',
          'text-halo-width': 1.4,
        },
      })
    }
    if (map.getLayer('intel-saved-points-layer')) {
      try {
        map.setLayoutProperty('intel-saved-points-layer', 'icon-image', ['get', 'iconImage'])
        map.setLayoutProperty('intel-saved-points-layer', 'icon-size', 0.72)
        map.setLayoutProperty('intel-saved-points-layer', 'text-field', '')
      } catch (_) { /* older text layers still receive the icon image */ }
      ensurePinLabel()
      return
    }
    map.addLayer({
      id: 'intel-saved-points-layer',
      type: 'symbol',
      source: 'intel-saved-points',
      filter: ['==', ['geometry-type'], 'Point'],
      layout: {
        'icon-image': ['get', 'iconImage'],
        'icon-size': 0.72,
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    })
    ensurePinLabel()
    map.addLayer({
      id: 'intel-saved-points-line',
      type: 'line',
      source: 'intel-saved-points',
      filter: ['==', ['geometry-type'], 'LineString'],
      paint: {
        'line-color': '#3dd68c',
        'line-width': 2,
      },
    })
    map.addLayer({
      id: 'intel-saved-points-fill',
      type: 'fill',
      source: 'intel-saved-points',
      filter: ['==', ['geometry-type'], 'Polygon'],
      paint: {
        'fill-color': '#3dd68c',
        'fill-opacity': 0.25,
        'fill-outline-color': '#3dd68c',
      },
    })
  }, [])

  const refreshSavedPointsLayer = useCallback(() => {
    upsertSavedPointsLayer(getSavedPoints())
  }, [upsertSavedPointsLayer])

  useEffect(() => {
    if (!authReady) return
    const next = mergeAccountPlaces(getSavedPoints(), vault)
    setSavedPoints(next)
    upsertSavedPointsLayer(next)
  }, [authReady, vault, upsertSavedPointsLayer])

  const addSavedPointAtCenter = useCallback(async (options = {}) => {
    const map = mapRef.current
    if (!map) return
    const center = map.getCenter()
    const name = String(options?.title || '').trim()
    const listName = String(options?.listName || 'General').trim() || 'General'
    const icon = options?.icon || pointIcon || '📍'
    const current = getSavedPoints()
    const feature = {
      type: 'Feature',
      id: `pt-${Date.now()}`,
      properties: {
        title: name || 'Saved point',
        icon,
        source: listName || 'Saved Points',
      },
      geometry: { type: 'Point', coordinates: [center.lng, center.lat] },
    }
    const next = { type: 'FeatureCollection', features: [...(current.features || []), feature] }
    setSavedPoints(next)
    upsertSavedPointsLayer(next)
    await saveMapPin({
      id: feature.id,
      title: feature.properties.title,
      icon,
      listName,
      notes: '',
      lat: center.lat,
      lon: center.lng,
    })
  }, [pointIcon, upsertSavedPointsLayer, saveMapPin])

  const clearSavedPoints = useCallback(async () => {
    const next = mergeAccountPlaces({ type: 'FeatureCollection', features: [] }, vault)
    setSavedPoints(next)
    upsertSavedPointsLayer(next)
  }, [upsertSavedPointsLayer, vault])

  const handlePinEditorSave = useCallback(async (pinId, updates) => {
    const current = getSavedPoints()
    const features = (current.features || []).map((f) => {
      if (f.id !== pinId) return f
      return {
        ...f,
        properties: {
          ...f.properties,
          title: updates.title ?? f.properties?.title,
          icon: updates.icon ?? f.properties?.icon,
          source: updates.listName ?? f.properties?.source,
          notes: updates.notes !== undefined ? updates.notes : f.properties?.notes,
          category: updates.category ?? f.properties?.category,
          sidc: updates.sidc ?? f.properties?.sidc,
        },
      }
    })
    const saved = features.find((feature) => feature.id === pinId)
    const [lon, lat] = saved?.geometry?.coordinates || []
    const next = { type: 'FeatureCollection', features }
    setSavedPoints(next)
    upsertSavedPointsLayer(next)
    const savedProps = saved?.properties || {}
    const result = await saveMapPin({
      id: pinId,
      title: updates.title || savedProps.title || 'Pinned place',
      icon: updates.icon || savedProps.icon || '📍',
      listName: updates.listName || savedProps.source || 'General',
      notes: updates.notes || savedProps.notes || '',
      summary: updates.notes || savedProps.summary || savedProps.notes || '',
      url: savedProps.url || '',
      image: savedProps.image || '',
      mediaKind: savedProps.mediaKind || '',
      category: updates.category ?? savedProps.category ?? '',
      sidc: updates.sidc ?? savedProps.sidc ?? '',
      lat,
      lon,
    })
    if (updates.shareCommunity && user && Number.isFinite(lat) && Number.isFinite(lon)) {
      const shared = await createCommunityPin({
        ownerUid: user.uid,
        ownerName: user.displayName || 'Anonymous',
        ownerEmoji: user.emoji || '📍',
        title: updates.title || savedProps.title || 'Pinned place',
        summary: updates.notes || savedProps.summary || '',
        kind: savedProps.mediaKind || 'pin',
        icon: updates.icon || savedProps.icon || '📍',
        category: updates.category ?? savedProps.category ?? '',
        sidc: updates.sidc ?? savedProps.sidc ?? '',
        url: savedProps.url || '',
        image: savedProps.image || '',
        geometry: { type: 'Point', coordinates: [lon, lat] },
      })
      if (shared?.ok === false) showToast?.({ tone: 'danger', message: shared.error || 'Could not share that pin.' })
      else showToast?.({ tone: 'success', message: 'Shared on the community map.' })
    }
    return result
  }, [upsertSavedPointsLayer, saveMapPin, showToast, user])

  const handlePinEditorDelete = useCallback(async (pinId) => {
    const removed = await deleteSavedItem(pinId)
    if (removed?.ok === false) return { ok: false }
    const current = getSavedPoints()
    const features = (current.features || []).filter((f) => f.id !== pinId)
    const next = { type: 'FeatureCollection', features }
    setSavedPoints(next)
    upsertSavedPointsLayer(next)
    return { ok: true }
  }, [upsertSavedPointsLayer, deleteSavedItem])

  const deletePinRef = useRef(handlePinEditorDelete)
  deletePinRef.current = handlePinEditorDelete
  const openDraftRef = useRef(setDraftPin)
  openDraftRef.current = setDraftPin
  const awaitingDraftRef = useRef(false)
  awaitingDraftRef.current = Boolean(draftPin?.awaiting)

  const doFetch = useCallback(
    (map, togglesIn, onLoading) => {
      if (!map || !map.getStyle) return
      // Geolocate uses Overpass presets only; Explore should still load layer toggles.
      if (activeViewRef.current === 'geolocate-map') return
      // Dedicated Flock / Live Webcams maps: cameras only (ignore leftover OSINT toggles).
      // Other maps never load flock — that lives only on flock-map.
      // Live webcams are fetched by viewport effect (not doFetch).
      const toggles =
        activeViewRef.current === 'flock-map'
          ? { ...DEFAULT_LAYER_TOGGLES, flockCameras: true }
          : activeViewRef.current === 'live-webcams'
            ? { ...DEFAULT_LAYER_TOGGLES }
            : { ...togglesIn, flockCameras: false }
      const getRadarWanted = () => layerTogglesRef.current?.noaaRadar === true
      const helpers = addOrUpdateLayer(map, toggles, onLoading, getRadarWanted)
      const bbox = () => {
        const b = map.getBounds()
        return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]
      }

      if (toggles.openRailwayMap) helpers.addRailway()
      else helpers.removeRailway()

      if (toggles.powerGrid) {
        const zoom = map.getZoom()
        if (zoom >= MIN_POWER_ZOOM) {
          setPowerZoomWarning(false)
          onLoading?.(true)
          fetchOverpassPower(bbox())
            .then((geoJson) => {
              helpers.addPower(geoJson)
              pushSearchLayerRef.current('power', geoJson)
            })
            .catch(() => {
              helpers.addPower({ type: 'FeatureCollection', features: [] })
              pushSearchLayerRef.current('power', { type: 'FeatureCollection', features: [] })
            })
            .finally(() => onLoading?.(false))
        } else {
          helpers.removePower()
          setPowerZoomWarning(true)
        }
      } else {
        helpers.removePower()
        setPowerZoomWarning(false)
      }

      if (toggles.liveWildfires) {
        onLoading?.(true)
        fetchNasaFirmsArea(bbox())
          .then((geoJson) => {
            helpers.addFirms(geoJson)
            pushSearchLayerRef.current('firms', geoJson)
          })
          .catch(() => {
            helpers.addFirms({ type: 'FeatureCollection', features: [] })
            pushSearchLayerRef.current('firms', { type: 'FeatureCollection', features: [] })
          })
          .finally(() => onLoading?.(false))
      } else helpers.removeFirms()

      if (toggles.gdacs) {
        onLoading?.(true)
        fetchGdacsEvents(bbox())
          .then((geoJson) => {
            helpers.addGdacs(geoJson)
            pushSearchLayerRef.current('gdacs', geoJson)
          })
          .catch(() => {
            helpers.addGdacs({ type: 'FeatureCollection', features: [] })
            pushSearchLayerRef.current('gdacs', { type: 'FeatureCollection', features: [] })
          })
          .finally(() => onLoading?.(false))
      } else helpers.removeGdacs()

      if (toggles.usgsEarthquakes) {
        onLoading?.(true)
        fetchUsgsEarthquakes(bbox())
          .then((geoJson) => {
            helpers.addUsgs(geoJson)
            pushSearchLayerRef.current('usgs', geoJson)
          })
          .catch(() => {
            helpers.addUsgs({ type: 'FeatureCollection', features: [] })
            pushSearchLayerRef.current('usgs', { type: 'FeatureCollection', features: [] })
          })
          .finally(() => onLoading?.(false))
      } else helpers.removeUsgs()

      if (toggles.emscEarthquakes) {
        onLoading?.(true)
        fetchEmscEarthquakes(bbox())
          .then((geoJson) => {
            helpers.addEmsc(geoJson)
            pushSearchLayerRef.current('emsc', geoJson)
          })
          .catch(() => {
            helpers.addEmsc({ type: 'FeatureCollection', features: [] })
            pushSearchLayerRef.current('emsc', { type: 'FeatureCollection', features: [] })
          })
          .finally(() => onLoading?.(false))
      } else helpers.removeEmsc()

      if (toggles.nwsAlerts) {
        onLoading?.(true)
        fetchNwsAlerts(bbox())
          .then((geoJson) => {
            helpers.addNwsAlerts(geoJson)
            pushSearchLayerRef.current('nws', geoJson)
          })
          .catch(() => {
            helpers.addNwsAlerts({ type: 'FeatureCollection', features: [] })
            pushSearchLayerRef.current('nws', { type: 'FeatureCollection', features: [] })
          })
          .finally(() => onLoading?.(false))
      } else helpers.removeNwsAlerts()

      if (toggles.usgsVolcanoes) {
        onLoading?.(true)
        fetchUsgsVolcanoes(bbox())
          .then((geoJson) => {
            helpers.addVolcanoes(geoJson)
            pushSearchLayerRef.current('volcanoes', geoJson)
          })
          .catch(() => {
            helpers.addVolcanoes({ type: 'FeatureCollection', features: [] })
            pushSearchLayerRef.current('volcanoes', { type: 'FeatureCollection', features: [] })
          })
          .finally(() => onLoading?.(false))
      } else helpers.removeVolcanoes()

      if (toggles.nhcTropical) {
        onLoading?.(true)
        fetchNhcTropical(bbox())
          .then((geoJson) => {
            helpers.addNhc(geoJson)
            pushSearchLayerRef.current('nhc', geoJson)
          })
          .catch(() => {
            helpers.addNhc({ type: 'FeatureCollection', features: [] })
            pushSearchLayerRef.current('nhc', { type: 'FeatureCollection', features: [] })
          })
          .finally(() => onLoading?.(false))
      } else helpers.removeNhc()

      if (toggles.noaaRadar) helpers.addNoaaRadar()
      else helpers.removeNoaaRadar()

      if (toggles.sentinel2BurnScars) {
        const timeIso = sentinelTimeToIso(sentinelTimeRef.current || '24h')
        helpers.addSentinel2BurnScars(null, timeIso)
      } else helpers.removeSentinel2BurnScars()

      if (toggles.commsInfrastructure) {
        onLoading?.(true)
        fetchOverpassCellTowers(bbox())
          .then((geoJson) => {
            helpers.addComms(geoJson)
            pushSearchLayerRef.current('comms', geoJson)
          })
          .catch(() => {
            helpers.addComms({ type: 'FeatureCollection', features: [] })
            pushSearchLayerRef.current('comms', { type: 'FeatureCollection', features: [] })
          })
          .finally(() => onLoading?.(false))
      } else helpers.removeComms()

      if (toggles.utilityOutages) {
        onLoading?.(true)
        fetchUtilityOutages()
          .then((geoJson) => {
            helpers.addUtilityOutages(geoJson)
            pushSearchLayerRef.current('outages', geoJson)
          })
          .catch(() => {
            helpers.addUtilityOutages({ type: 'FeatureCollection', features: [] })
            pushSearchLayerRef.current('outages', { type: 'FeatureCollection', features: [] })
          })
          .finally(() => onLoading?.(false))
      } else helpers.removeUtilityOutages()

      if (toggles.dayNightTerminator) {
        helpers.addTerminator(buildTerminatorGeoJSON())
      } else helpers.removeTerminator()

      if (toggles.milAircraft) {
        onLoading?.(true)
        fetchMilitaryAircraft()
          .then((geoJson) => {
            helpers.addMilAircraft(geoJson)
            pushSearchLayerRef.current('milAircraft', geoJson)
          })
          .catch(() => {
            helpers.addMilAircraft({ type: 'FeatureCollection', features: [] })
          })
          .finally(() => onLoading?.(false))
      } else helpers.removeMilAircraft()

      if (toggles.milShips) helpers.addMilShips()
      else helpers.removeMilShips()

      if (toggles.ukraineFrontline) {
        onLoading?.(true)
        fetchUkraineFrontline()
          .then((geoJson) => {
            helpers.addFrontline(geoJson)
          })
          .catch(() => {
            helpers.addFrontline({ type: 'FeatureCollection', features: [] })
          })
          .finally(() => onLoading?.(false))
      } else helpers.removeFrontline()

      if (toggles.iodaOutages) {
        onLoading?.(true)
        fetchInternetOutages()
          .then((geoJson) => {
            helpers.addIodaOutages(geoJson)
            pushSearchLayerRef.current('ioda', geoJson)
          })
          .catch(() => {
            helpers.addIodaOutages({ type: 'FeatureCollection', features: [] })
          })
          .finally(() => onLoading?.(false))
      } else helpers.removeIodaOutages()

      if (toggles.fccTowers) {
        onLoading?.(true)
        fetchFccTowers(bbox())
          .then((geoJson) => {
            if (geoJson.features?.length === 0) return fetchOverpassCellTowers(bbox())
            return geoJson
          })
          .then((geoJson) => {
            helpers.addFccTowers(geoJson)
            pushSearchLayerRef.current('fcc', geoJson)
          })
          .catch(() => {
            return fetchOverpassCellTowers(bbox()).then((g) => {
              helpers.addFccTowers(g)
              pushSearchLayerRef.current('fcc', g)
            })
          })
          .catch(() => {
            helpers.addFccTowers({ type: 'FeatureCollection', features: [] })
            pushSearchLayerRef.current('fcc', { type: 'FeatureCollection', features: [] })
          })
          .finally(() => onLoading?.(false))
      } else helpers.removeFccTowers()

      if (toggles.dataCenters) {
        onLoading?.(true)
        fetchDatacenters(bbox())
          .then((geoJson) => {
            helpers.addDatacenters(geoJson)
          })
          .catch(() => {
            helpers.addDatacenters({ type: 'FeatureCollection', features: [] })
          })
          .finally(() => onLoading?.(false))
      } else helpers.removeDatacenters()

      if (toggles.odintRegions) {
        fetchOdintRegions().then((geoJson) => helpers.addOdintRegions(geoJson)).catch(() => helpers.addOdintRegions({ type: 'FeatureCollection', features: [] }))
      } else helpers.removeOdintRegions()

      if (toggles.surveillanceCapabilities) {
        onLoading?.(true)
        fetchSurveillanceCapabilities(bbox())
          .then((geoJson) => helpers.addSurveillanceCapabilities(geoJson))
          .catch(() => helpers.addSurveillanceCapabilities({ type: 'FeatureCollection', features: [] }))
          .finally(() => onLoading?.(false))
      } else helpers.removeSurveillanceCapabilities()

      if (toggles.flockCameras) {
        onLoading?.(true)
        fetchFlockCameras()
          .then((geoJson) => {
            if (!mapRef.current || !mapReadyRef.current) return
            helpers.addFlockCameras(geoJson)
          })
          .catch(() => {
            if (!mapRef.current || !mapReadyRef.current) return
            helpers.addFlockCameras({ type: 'FeatureCollection', features: [] })
          })
          .finally(() => onLoading?.(false))
      } else helpers.removeFlockCameras()

      if (toggles.crimeStateRates) {
        onLoading?.(true)
        buildCrimeStateChoropleth('violentRate')
          .then((geoJson) => {
            helpers.addCrimeStates(geoJson)
          })
          .catch(() => {
            helpers.addCrimeStates({ type: 'FeatureCollection', features: [] })
          })
          .finally(() => onLoading?.(false))
      } else {
        helpers.removeCrimeStates()
      }

      if (toggles.aoiDraw) {
        const aoi = getAoiFeatures()
        helpers.addAoiSaved(aoi)
        if (!drawRef.current) {
          const draw = new MapboxDraw({
            displayControlsDefault: false,
            controls: { polygon: true, trash: true, line_string: true, point: false },
            styles: MAPLIBRE_DRAW_STYLES,
          })
          map.addControl(draw)
          drawRef.current = draw
          const saved = getAoiFeatures()
          if (saved.features?.length) draw.set(saved)

          const onDrawChange = () => {
            const data = draw.getAll()
            setAoiFeatures(data)
            if (map.getSource('intel-aoi-saved')) map.getSource('intel-aoi-saved').setData(data)
          }
          map.on('draw.create', onDrawChange)
          map.on('draw.update', onDrawChange)
          map.on('draw.delete', onDrawChange)
          drawHandlerRef.current = onDrawChange
        }
      } else {
        if (drawRef.current) {
          const h = drawHandlerRef.current
          if (h) {
            map.off('draw.create', h)
            map.off('draw.update', h)
            map.off('draw.delete', h)
            drawHandlerRef.current = null
          }
          map.removeControl(drawRef.current)
          drawRef.current = null
        }
        helpers.removeAoiSaved()
      }
    },
    []
  )

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const basemap = BASEMAPS.find((b) => b.id === basemapId)
    if (!basemap || basemap.type === 'placeholder') return

    const style =
      basemap.type === 'raster'
        ? buildRasterStyle(basemap)
        : basemap.type === 'hybrid'
          ? buildHybridStyle(basemap)
          : OSM_STYLE

    const center = lastCenterRef.current
    const zoom = lastZoomRef.current
    const map = new maplibregl.Map({
      container,
      style,
      center: Array.isArray(center) && center.length >= 2 ? center : [0, 20],
      zoom: typeof zoom === 'number' && zoom >= 0 ? zoom : 2,
      pixelRatio: capMapPixelRatio(1.5),
      transformRequest: (url, resourceType) => {
        // OSM tiles use resourceType 'Tile' (not only 'Source'). Prefer a friendly UA.
        if (
          url &&
          (url.includes('openstreetmap.org') || url.includes('tile.openstreetmap')) &&
          (resourceType === 'Tile' || resourceType === 'Source' || resourceType === 'Unknown')
        ) {
          return {
            url,
            headers: {
              Accept: 'image/png,image/*;q=0.8,*/*;q=0.5',
            },
          }
        }
      },
    })

    mapRef.current = map
    mapReadyRef.current = false

    const locationRequested = localStorage.getItem(STORAGE_KEYS.LOCATION_REQUESTED) === 'true'
    const popup = new maplibregl.Popup({
      closeButton: true,
      closeOnClick: false,
      focusAfterOpen: false,
      className: 'maplibre-popup-dark',
      maxWidth: '260px',
      offset: 18,
    })
    const frontlineTip = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      className: 'maplibre-popup-dark',
      offset: 12,
    })

    const existingClickableLayers = () => {
      const layers = CLICKABLE_POINT_LAYERS.filter((id) => !!map.getLayer(id))
      // A view cone is a shape, not a point, so it joins the clickable set here
      // rather than in the point list: clicking one opens its camera.
      ;['intel-flock-cones-fill', 'intel-flock-cones-line']
        .filter((id) => !!map.getLayer(id))
        .forEach((id) => layers.push(id))
      if (map.getLayer('intel-crime-states-fill')) layers.unshift('intel-crime-states-fill')
      return layers
    }

    const handleMapClick = (e) => {
      if (awaitingDraftRef.current) {
        const lng = Number(e?.lngLat?.lng)
        const lat = Number(e?.lngLat?.lat)
        if (Number.isFinite(lng) && Number.isFinite(lat)) {
          openDraftRef.current((current) => current ? { ...current, lat, lon: lng, awaiting: false } : current)
          map.getCanvas().style.cursor = ''
        }
        return
      }
      if (tapPinModeRef.current) {
        const lng = Number(e?.lngLat?.lng)
        const lat = Number(e?.lngLat?.lat)
        if (Number.isFinite(lng) && Number.isFinite(lat)) {
          const media = readPendingPinMedia()
          const current = getSavedPoints()
          const feature = {
            type: 'Feature',
            id: `pt-${Date.now()}`,
            properties: {
              title: media.title || 'Saved point',
              icon: pointIcon || '📍',
              source: 'General',
              notes: media.summary || '',
              summary: media.summary || '',
              url: media.url || '',
              image: media.image || '',
              mediaKind: media.mediaKind || '',
            },
            geometry: { type: 'Point', coordinates: [lng, lat] },
          }
          const next = { type: 'FeatureCollection', features: [...(current.features || []), feature] }
          setSavedPoints(next)
          upsertSavedPointsLayer(next)
          setPinEditorPin({
            id: feature.id,
            title: feature.properties.title,
            icon: feature.properties.icon,
            list_name: feature.properties.source,
            lat: lat,
            lon: lng,
          })
          setPinEditorIsNew(true)
          setPinEditorOpen(true)
        }
        return
      }
      const layers = existingClickableLayers()
      const features = layers.length ? map.queryRenderedFeatures(e.point, { layers }) : []
      const feat = features[0]
      if (!feat) {
        const frontLayers = ['intel-frontline-fill', 'intel-frontline-line'].filter((id) => map.getLayer(id))
        const region = frontLayers.length ? map.queryRenderedFeatures(e.point, { layers: frontLayers })[0] : null
        if (region) popup.setLngLat(e.lngLat).setHTML(frontlinePopupHtml(region.properties)).addTo(map)
        return
      }
      if (feat.layer?.id === 'intel-crime-states-fill') {
        const props = feat.properties || {}
        const lngLat = e.lngLat
        const html = `<div class="map-popup-content">
          <div class="map-popup-title">${escHtml(props.name || props.abbr || 'State')}</div>
          <div><strong>Violent rate</strong>: ${escHtml(props.violentRate ?? '—')} /100k</div>
          <div><strong>Property rate</strong>: ${escHtml(props.propertyRate ?? '—')} /100k</div>
          <div><strong>Homicide rate</strong>: ${escHtml(props.homicideRate ?? '—')} /100k</div>
          <div><strong>YoY violent</strong>: ${escHtml(props.violentChange ?? '—')}%</div>
          <div><strong>Population</strong>: ${escHtml(props.population ?? '—')}</div>
          <div class="map-popup-source">PlainCrime + FBI UCR · ${escHtml(props.year || '')}</div>
        </div>`
        popup.setLngLat(lngLat).setHTML(html).addTo(map)
        return
      }
      if (feat.layer?.id === 'intel-flock-cameras-layer' || feat.layer?.id === 'intel-flock-cameras-icon' || feat.layer?.id === 'intel-flock-cones-fill' || feat.layer?.id === 'intel-flock-cones-line') {
        const props = feat.properties || {}
        const title = escHtml(props.brand || props.operator || 'ALPR camera')
        const rows = [
          props.operator ? `<div><strong>Operator</strong>: ${escHtml(props.operator)}</div>` : '',
          props.brand ? `<div><strong>Brand</strong>: ${escHtml(props.brand)}</div>` : '',
          props.surveillanceZone ? `<div><strong>Zone</strong>: ${escHtml(props.surveillanceZone)}</div>` : '',
          props.mountType ? `<div><strong>Mount</strong>: ${escHtml(props.mountType)}</div>` : '',
          props.direction !== '' && props.direction != null
            ? `<div><strong>Direction</strong>: ${escHtml(props.directionCardinal || props.direction)}°</div>` : '',
          props.coneHalfAngleDeg
            ? `<div><strong>View cone</strong>: ±${escHtml(props.coneHalfAngleDeg)}° over about ${escHtml(props.coneRangeM)} m (estimated)</div>`
            : '',
        ].filter(Boolean).join('')
        const html = `<div class="map-popup-content">
          <div class="map-popup-title">${title}</div>
          ${rows}
          <div class="map-popup-source">DeFlock / FlockHopper · OSM · FoggedLens/deflockhopper_maps</div>
        </div>`
        // The popup stands on the camera: a marker's geometry is its point, and
        // a cone's first ring point is the camera it fans out from.
        const geometry = feat.geometry || {}
        const coords = geometry.type === 'Polygon'
          ? (geometry.coordinates?.[0]?.[0] || [e.lngLat.lng, e.lngLat.lat])
          : (geometry.coordinates?.slice?.() || [e.lngLat.lng, e.lngLat.lat])
        popup.setLngLat(coords).setHTML(html).addTo(map)
        return
      }
      if (feat.layer?.id === 'intel-live-webcams-layer') {
        const props = feat.properties || {}
        const esc = (s) => String(s ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
        const titleRaw = props.title || 'Webcam'
        const title = esc(titleRaw)
        const placeParts = [props.city, props.region, props.country].filter(Boolean)
        const place = placeParts.map(esc).join(', ')
        const imageUrl = props.image || ''
        const img = imageUrl
          ? `<button type="button" class="map-popup-webcam-thumb-btn" aria-label="Open full-resolution webcam still">
              <img class="map-popup-webcam-thumb" src="${esc(imageUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" />
              <span class="map-popup-webcam-expand">Expand</span>
            </button>`
          : ''
        const openUrl = props.url || props.playerEmbed || ''
        const sourceLabel = props.source || 'Live Webcam'
        const linkLabel = sourceLabel === 'Windy' ? 'Open on Windy' : 'Open camera'
        const link = openUrl
          ? `<a href="${esc(openUrl)}" target="_blank" rel="noopener noreferrer" class="map-popup-read-more">${esc(linkLabel)}</a>`
          : ''
        const html = `<div class="map-popup-content">
          <div class="map-popup-title">${title}</div>
          ${place ? `<div>${place}</div>` : ''}
          ${img}
          ${link}
          <div class="map-popup-source">${esc(sourceLabel)}</div>
        </div>`
        const coords = feat.geometry?.coordinates?.slice?.() || [e.lngLat.lng, e.lngLat.lat]
        popup.setLngLat(coords).setHTML(html).addTo(map)
        // Clicking the preview opens the full-resolution lightbox (markers/popup UX otherwise unchanged).
        const el = popup.getElement?.()
        const thumbBtn = el?.querySelector?.('.map-popup-webcam-thumb-btn')
        if (thumbBtn && imageUrl) {
          thumbBtn.addEventListener('click', (ev) => {
            ev.preventDefault()
            ev.stopPropagation()
            setWebcamLightbox({
              title: titleRaw,
              place: placeParts.join(', '),
              image: imageUrl,
              source: sourceLabel,
              openUrl,
              bust: Date.now(),
            })
          })
        }
        return
      }
      const coords = feat.geometry?.type === 'Point' ? feat.geometry.coordinates.slice() : null
      if (!coords) return
      if (feat.layer.id === 'intel-saved-points-layer' || feat.layer.id === 'intel-saved-points-halo' || feat.layer.id === 'intel-saved-points-label') {
        const pid = feat.properties?.pinId || feat.id
        const fc = getSavedPoints()
        const f = (fc.features || []).find((featItem) => String(featItem.id) === String(pid)) || feat
        const props = f.properties || {}
        const escPin = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
        const image = props.image ? `<img src="${escPin(props.image)}" alt="" referrerpolicy="no-referrer" style="width:100%;max-height:150px;object-fit:cover;border-radius:8px" />` : ''
        const summary = props.summary || props.notes || ''
        const original = props.url ? `<a href="${escPin(props.url)}" target="_blank" rel="noopener noreferrer" class="map-popup-read-more">Open original</a>` : ''
        const verify = props.image ? `<a href="/forensics?url=${encodeURIComponent(props.image)}" class="map-popup-read-more">Verify media</a>` : ''
        popup.setLngLat(coords).setHTML(`
          <div class="map-popup-content">
            ${image}
            <div class="map-popup-title">${escPin(props.title || 'Pinned place')}</div>
            ${props.category ? `<div>${escPin(props.category)}</div>` : ''}
            ${summary ? `<div>${escPin(summary)}</div>` : ''}
            ${original}
            ${verify}
            <button type="button" class="saved-pin-edit">Edit pin</button>
            <button type="button" class="saved-pin-remove">Remove pin</button>
          </div>
        `).addTo(map)
        popup.getElement()?.querySelector('.saved-pin-remove')?.addEventListener('click', async () => {
          const result = await deletePinRef.current?.(f.id || pid)
          if (result?.ok !== false) popup.remove()
        })
        popup.getElement()?.querySelector('.saved-pin-edit')?.addEventListener('click', () => {
          const [lon, lat] = f.geometry?.coordinates || coords
          openDraftRef.current({
            id: f.id,
            title: props.title || '',
            label: props.label || props.title || '',
            summary: props.summary || props.notes || '',
            url: props.url || '',
            image: props.image || '',
            mediaKind: props.mediaKind || '',
            category: props.category || 'news',
            sidc: props.sidc || '',
            icon: props.icon || '📍',
            listName: props.source || 'General',
            lat,
            lon,
            awaiting: false,
          })
          popup.remove()
          map.flyTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), 12) })
        })
        return
      }
      const props = feat.properties || {}
      if (feat.layer.id === 'intel-mil-aircraft-layer' || feat.layer.id === 'intel-mil-aircraft-labels') {
        popup.setLngLat(coords).setHTML(aircraftPopupHtml(props)).addTo(map)
        const token = shipPopupToken.current + 1
        shipPopupToken.current = token
        fetchAircraftPhoto(props.hex).then((photo) => {
          if (token !== shipPopupToken.current || !popup.isOpen() || !photo) return
          mountMovementPhoto(popup, { ...photo, alt: props.title || props.flight || 'Aircraft' })
        }).catch(() => {})
        installRouteLayers(map, 'intel-movement-route')
        setRouteData(map, 'intel-movement-route', [])
        Promise.all([
          fetchAircraftTrace(props.hex),
          fetchAircraftRoute(props.flight || props.r, coords[0], coords[1]),
        ]).then(([traveled, current]) => {
          if (token !== shipPopupToken.current || !popup.isOpen()) return
          setRouteData(map, 'intel-movement-route', [traveled, current])
        }).catch(() => {})
        popup.once('close', () => {
          if (token !== shipPopupToken.current) return
          setRouteData(map, 'intel-movement-route', [])
        })
        return
      }
      if (feat.layer.id === 'intel-mil-ships-layer') {
        popup.setLngLat(coords).setHTML(shipPopupHtml(props)).addTo(map)
        const mmsi = props.mmsi
        const token = shipPopupToken.current + 1
        shipPopupToken.current = token
        installRouteLayers(map, 'intel-movement-route')
        setRouteData(map, 'intel-movement-route', [])
        const detailPromise = fetchShipDetail(mmsi)
        const photoPromise = fetchShipPhoto(props.name)
        const showPhoto = () => {
          photoPromise.then((photo) => {
            if (token !== shipPopupToken.current || !popup.isOpen() || !photo) return
            mountMovementPhoto(popup, { ...photo, alt: props.name || 'Ship' })
          }).catch(() => {})
        }
        detailPromise.then((detail) => {
          if (token !== shipPopupToken.current || !detail || !popup.isOpen()) return
          popup.setHTML(shipPopupHtml(props, shipDetailRows(detail)))
          showPhoto()
        }).catch(() => {})
        showPhoto()
        Promise.all([fetchShipTrack(mmsi), detailPromise.catch(() => null)]).then(async ([track, detail]) => {
          if (token !== shipPopupToken.current || !popup.isOpen()) return
          const current = await fetchShipRoute(detail, coords[0], coords[1])
          if (token !== shipPopupToken.current || !popup.isOpen()) return
          setRouteData(map, 'intel-movement-route', [shipTrackFeature(track), current])
        }).catch(() => {})
        popup.once('close', () => {
          if (token !== shipPopupToken.current) return
          setRouteData(map, 'intel-movement-route', [])
        })
        return
      }
      let html
      if (feat.layer.id === 'search-results-layer' || feat.layer.id === 'mapped-news-layer' || feat.layer.id === 'mapped-osint-layer' || feat.layer.id === 'mapped-conflict-events-layer') {
        // A feed's title and link are the attacker-influenced strings here, so
        // both are escaped and the href is held to http/https/mailto.
        const title = escHtml(props.title || 'Untitled')
        const href = attrSafeUrl(props.link)
        const link = href ? `<a href="${href}" target="_blank" rel="noopener noreferrer" class="map-popup-read-more">Read More</a>` : ''
        html = `<div class="map-popup-content"><div class="map-popup-title">${title}</div><div class="map-popup-source">${escHtml(props.source || '')}</div>${link}</div>`
      } else {
        const entries = Object.entries(props).filter(([, v]) => v != null && String(v).trim() !== '')
        html = entries.length
          ? `<div class="map-popup-content">${entries.map(([k, v]) => `<div><strong>${escHtml(k)}</strong>: ${escHtml(v)}</div>`).join('')}</div>`
          : '<div class="map-popup-content">No properties</div>'
      }
      popup.setLngLat(coords).setHTML(html).addTo(map)
    }

    let lastMoveQuery = 0
    const handleMapMousemove = (e) => {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
      if (now - lastMoveQuery < MOUSEMOVE_THROTTLE_MS) return
      lastMoveQuery = now
      const layers = existingClickableLayers()
      const features = layers.length ? map.queryRenderedFeatures(e.point, { layers }) : []
      const frontLayers = ['intel-frontline-fill', 'intel-frontline-line'].filter((id) => map.getLayer(id))
      const region = !features.length && frontLayers.length
        ? map.queryRenderedFeatures(e.point, { layers: frontLayers })[0]
        : null
      map.getCanvas().style.cursor = features.length || region ? 'pointer' : (awaitingDraftRef.current ? 'crosshair' : '')
      if (region) frontlineTip.setLngLat(e.lngLat).setHTML(frontlinePopupHtml(region.properties)).addTo(map)
      else frontlineTip.remove()
    }

    map.on('load', () => {
      map.resize()
      requestAnimationFrame(() => {
        map.resize()
      })
      mapReadyRef.current = true
      setMapInstance(map)
      map.addControl(new maplibregl.ScaleControl({ maxWidth: 120 }), 'bottom-left')
      const b = map.getBounds()
      window.__supermapOverpassBbox = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]
      doFetch(map, layerTogglesRef.current || {}, onLoadingChange)
      refreshSavedPointsLayer()
      map.on('click', handleMapClick)
      map.on('click', 'intel-flock-cameras-clusters', (e) => {
        const features = map.queryRenderedFeatures(e.point, { layers: ['intel-flock-cameras-clusters'] })
        const clusterId = features[0]?.properties?.cluster_id
        const source = map.getSource('intel-flock-cameras')
        if (clusterId == null || !source?.getClusterExpansionZoom) return
        source.getClusterExpansionZoom(clusterId, (err, zoom) => {
          if (err) return
          map.easeTo({ center: features[0].geometry.coordinates, zoom })
        })
      })
      map.on('mousemove', handleMapMousemove)
      const c0 = map.getCenter()
      if (onMapCenterChangeRef.current) onMapCenterChangeRef.current({ lat: c0.lat, lon: c0.lng })
      if (!locationRequested) {
        localStorage.setItem(STORAGE_KEYS.LOCATION_REQUESTED, 'true')
        if (navigator.geolocation) {
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              map.flyTo({
                center: [pos.coords.longitude, pos.coords.latitude],
                zoom: 10,
                duration: 1500,
              })
            },
            () => {
              map.flyTo({ center: [0, 20], zoom: 2 })
            }
          )
        }
      }
    })

    const onMoveend = () => {
      try {
        const c = map.getCenter()
        lastCenterRef.current = [c.lng, c.lat]
        lastZoomRef.current = map.getZoom()
        if (onMapCenterChangeRef.current) {
          onMapCenterChangeRef.current({ lat: c.lat, lon: c.lng })
        }
      } catch (_) {}
      if (activeViewRef.current === 'conflict-map' && eventFilterByViewRef.current) {
        setMapBoundsKey((k) => k + 1)
      }
      window.__supermapOverpassBbox = (() => {
        const b = map.getBounds()
        return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]
      })()
      // The flock map is not fetched again on a pan, so its view cones follow the
      // viewport here: they are rebuilt from the cameras already loaded.
      if (activeViewRef.current === 'flock-map') buildFlockCones(map)
      const toggles = layerTogglesRef.current || {}
      const needsRefresh =
        toggles.liveWildfires ||
        toggles.gdacs ||
        toggles.usgsEarthquakes ||
        toggles.emscEarthquakes ||
        toggles.nwsAlerts ||
        toggles.usgsVolcanoes ||
        toggles.nhcTropical ||
        toggles.milAircraft ||
        toggles.iodaOutages ||
        toggles.commsInfrastructure ||
        toggles.fccTowers ||
        toggles.dataCenters ||
        toggles.surveillanceCapabilities ||
        (toggles.powerGrid && map.getZoom() >= MIN_POWER_ZOOM)
      if (needsRefresh) {
        if (moveendPendingRef.current) clearTimeout(moveendPendingRef.current)
        moveendPendingRef.current = setTimeout(() => {
          moveendPendingRef.current = null
          const live = mapRef.current
          if (!live) return
          doFetch(live, layerTogglesRef.current || {}, onLoadingChange)
        }, FETCH_DEBOUNCE_MS)
      }
    }

    map.on('moveend', onMoveend)
    const onTapPinToggle = (ev) => {
      tapPinModeRef.current = !!ev?.detail?.enabled
      map.getCanvas().style.cursor = tapPinModeRef.current ? 'crosshair' : ''
    }
    window.addEventListener('supermap-toggle-tap-pin', onTapPinToggle)

    const dropPinAt = (lng, lat, detail) => {
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return
      const media = readPendingPinMedia(typeof detail === 'string' ? { title: detail } : detail)
      const current = getSavedPoints()
      const feature = {
        type: 'Feature',
        id: `pt-${Date.now()}`,
        properties: {
          title: media.title || 'Saved point',
          icon: pointIcon || '📍',
          source: 'General',
          notes: media.summary || '',
          summary: media.summary || '',
          url: media.url || '',
          image: media.image || '',
          mediaKind: media.mediaKind || '',
        },
        geometry: { type: 'Point', coordinates: [lng, lat] },
      }
      const next = { type: 'FeatureCollection', features: [...(current.features || []), feature] }
      setSavedPoints(next)
      upsertSavedPointsLayer(next)
      setPinEditorPin({
        id: feature.id,
        title: feature.properties.title,
        icon: feature.properties.icon,
        list_name: feature.properties.source,
        lat,
        lon: lng,
      })
      setPinEditorIsNew(true)
      setPinEditorOpen(true)
    }

    const onDropPin = (ev) => {
      const lng = Number(ev?.detail?.lng)
      const lat = Number(ev?.detail?.lat)
      dropPinAt(lng, lat, ev?.detail)
    }
    window.addEventListener('supermap-drop-pin', onDropPin)

    const openLocatedDraft = (detail) => {
      if (!detail) return
      const lat = detail.lat == null || detail.lat === '' ? null : Number(detail.lat)
      const lon = detail.lon == null || detail.lon === '' ? null : Number(detail.lon)
      const hasPoint = Number.isFinite(lat) && Number.isFinite(lon)
      const locating = Boolean(detail.locating)
      openDraftRef.current({
        ...detail,
        lat: hasPoint ? lat : null,
        lon: hasPoint ? lon : null,
        category: detail.category || (detail.kind === 'x' || detail.mediaKind === 'x' ? 'x' : 'news'),
        awaiting: !hasPoint && !locating,
        locating,
      })
      map.getCanvas().style.cursor = !hasPoint && !locating ? 'crosshair' : ''
      if (hasPoint) {
        const zoom = Number(detail.zoom)
        const go = () => map.flyTo({ center: [lon, lat], zoom: Number.isFinite(zoom) ? zoom : 12 })
        if (map.isStyleLoaded()) go()
        else map.once('load', go)
      }
    }
    const onLocatedDraft = (event) => {
      sessionStorage.removeItem('supermap.draft-map-pin')
      openLocatedDraft(event.detail)
    }
    window.addEventListener('supermap:draft-map-pin', onLocatedDraft)
    try {
      const stored = sessionStorage.getItem('supermap.draft-map-pin')
      if (stored) {
        sessionStorage.removeItem('supermap.draft-map-pin')
        openLocatedDraft(JSON.parse(stored))
      }
    } catch { /* ignore a bad draft */ }

    const containerEl = containerRef.current
    const resizeObserver =
      containerEl && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => mapRef.current?.resize?.())
        : null
    if (resizeObserver && containerEl) resizeObserver.observe(containerEl)

    return () => {
      if (moveendPendingRef.current) {
        clearTimeout(moveendPendingRef.current)
        moveendPendingRef.current = null
      }
      if (resizeObserver && containerEl) resizeObserver.unobserve(containerEl)
      map.off('click', handleMapClick)
      map.off('mousemove', handleMapMousemove)
      popup.remove()
      frontlineTip.remove()
      if (exploreAdditionalToolsRef.current) {
        try { map.removeControl(exploreAdditionalToolsRef.current) } catch (_) {}
        exploreAdditionalToolsRef.current = null
      }
      if (exploreDrawRef.current) {
        try { map.removeControl(exploreDrawRef.current) } catch (_) {}
        exploreDrawRef.current = null
      }
      if (legendControlRef.current) {
        try { map.removeControl(legendControlRef.current) } catch (_) {}
        legendControlRef.current = null
      }
      if (drawRef.current) {
        const h = drawHandlerRef.current
        if (h) {
          map.off('draw.create', h)
          map.off('draw.update', h)
          map.off('draw.delete', h)
        }
        map.removeControl(drawRef.current)
        drawRef.current = null
      }
      clearDraftMarker(draftMarkerRef)
      if (map.getLayer('intel-saved-points-label')) map.removeLayer('intel-saved-points-label')
      if (map.getLayer('intel-saved-points-layer')) map.removeLayer('intel-saved-points-layer')
      if (map.getLayer('intel-saved-points-line')) map.removeLayer('intel-saved-points-line')
      if (map.getLayer('intel-saved-points-fill')) map.removeLayer('intel-saved-points-fill')
      if (map.getLayer('intel-saved-points-base')) map.removeLayer('intel-saved-points-base')
      if (map.getSource('intel-saved-points')) map.removeSource('intel-saved-points')
      map.off('moveend', onMoveend)
      window.removeEventListener('supermap-toggle-tap-pin', onTapPinToggle)
      window.removeEventListener('supermap-drop-pin', onDropPin)
      window.removeEventListener('supermap:draft-map-pin', onLocatedDraft)
      map.remove()
      mapRef.current = null
      mapReadyRef.current = false
      setMapInstance(null)
    }
  }, [basemapId, doFetch, onLoadingChange, refreshSavedPointsLayer, pointIcon, upsertSavedPointsLayer])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReadyRef.current || !map.getStyle?.()) return
    if (map.getLayer('overlay-raster-layer')) {
      map.removeLayer('overlay-raster-layer')
    }
    if (map.getSource('overlay-raster')) {
      map.removeSource('overlay-raster')
    }
    if (overlayBasemapId) {
      const overlay = BASEMAPS.find((b) => b.id === overlayBasemapId)
      if (overlay && overlay.type === 'raster') {
        map.addSource('overlay-raster', {
          type: 'raster',
          tiles: overlay.tiles,
          tileSize: overlay.tileSize || 256,
        })
        map.addLayer({
          id: 'overlay-raster-layer',
          type: 'raster',
          source: 'overlay-raster',
          minzoom: 0,
          maxzoom: 22,
          paint: { 'raster-opacity': Number(overlayOpacity) },
        })
      }
    }
  }, [overlayBasemapId, mapInstance])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !map.getLayer?.('overlay-raster-layer')) return
    map.setPaintProperty('overlay-raster-layer', 'raster-opacity', Number(overlayOpacity))
  }, [overlayOpacity, mapInstance])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReadyRef.current) return

    let styleTimer = null
    const run = () => {
      if (!map.isStyleLoaded() || !mapReadyRef.current) return
      doFetch(map, layerToggles || {}, onLoadingChange)
    }
    const onStyleData = () => {
      if (styleTimer) clearTimeout(styleTimer)
      styleTimer = setTimeout(run, FETCH_DEBOUNCE_MS)
    }

    if (map.isStyleLoaded()) run()

    map.on('styledata', onStyleData)
    return () => {
      if (styleTimer) clearTimeout(styleTimer)
      map.off('styledata', onStyleData)
    }
  }, [layerToggles, doFetch, onLoadingChange, activeView])

  // Ensure Flock cameras load when entering the dedicated view (activeView drives the layer).
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReadyRef.current || activeView !== 'flock-map') return
    if (!map.isStyleLoaded()) return
    doFetch(map, { ...DEFAULT_LAYER_TOGGLES, flockCameras: true }, onLoadingChange)
  }, [activeView, mapInstance, doFetch, onLoadingChange])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReadyRef.current || activeView !== 'explore-map') {
      if (map && activeView !== 'explore-map') {
        if (globeMinimapRef.current) {
          try { map.removeControl(globeMinimapRef.current) } catch (_) {}
          globeMinimapRef.current = null
        }
        if (exploreAdditionalToolsRef.current) {
          try { map.removeControl(exploreAdditionalToolsRef.current) } catch (_) {}
          exploreAdditionalToolsRef.current = null
        }
        if (exploreDrawRef.current) {
          try { map.removeControl(exploreDrawRef.current) } catch (_) {}
          exploreDrawRef.current = null
        }
        if (legendControlRef.current) {
          try { map.removeControl(legendControlRef.current) } catch (_) {}
          legendControlRef.current = null
        }
      }
      return
    }
    let cancelled = false
    let draw
    let syncDrawToSaved
    let setDrawCursor
    try {
      draw = new MapboxDraw({
        displayControlsDefault: false,
        // Hide default white toolbar — draw via AOI / radial Draw tools instead
        controls: { point: false, line_string: false, polygon: false, trash: false },
        styles: MAPLIBRE_DRAW_STYLES,
      })
      map.addControl(draw, 'top-left')
      exploreDrawRef.current = draw
      const saved = getSavedPoints()
      const linesAndPolygons = (saved.features || []).filter(
        (f) => f.geometry && ['LineString', 'Polygon'].includes(f.geometry.type)
      )
      if (linesAndPolygons.length) draw.set({ type: 'FeatureCollection', features: linesAndPolygons })
      syncDrawToSaved = () => {
        const data = draw.getAll()
        const drawnFeatures = (data.features || []).map((f) => ({
          ...f,
          id: f.id || `draw-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
          properties: { ...(f.properties || {}), title: f.properties?.title || 'Shape', source: f.properties?.source || 'General' },
        }))
        const current = getSavedPoints()
        const pointsOnly = (current.features || []).filter((f) => f.geometry && f.geometry.type === 'Point')
        const next = { type: 'FeatureCollection', features: [...pointsOnly, ...drawnFeatures] }
        setSavedPoints(next)
        upsertSavedPointsLayer(next)
      }
      setDrawCursor = () => {
        const mode = draw.getMode()
        map.getCanvas().style.cursor = ['draw_point', 'draw_line_string', 'draw_polygon'].includes(mode) ? 'crosshair' : ''
      }
      map.on('draw.create', syncDrawToSaved)
      map.on('draw.update', syncDrawToSaved)
      map.on('draw.delete', syncDrawToSaved)
      map.on('draw.modechange', setDrawCursor)
      map.on('draw.selectionchange', setDrawCursor)
      setDrawCursor()
      const c = map.getCenter()
      if (onMapCenterChangeRef.current) onMapCenterChangeRef.current({ lat: c.lat, lon: c.lng })
      if (globeMinimapRef.current) {
        try { map.removeControl(globeMinimapRef.current) } catch (_) {}
        globeMinimapRef.current = null
      }
      // Skip globe minimap on narrow/mobile viewports — plugin paints a blank square
      const preferGlobe = typeof window === 'undefined' || !window.matchMedia('(max-width: 900px)').matches
      if (preferGlobe) {
        let globeMinimap = null
        try {
          globeMinimap = new GlobeMinimap({
            globeSize: 82,
            landColor: '#2d333b',
            waterColor: '#0d1117',
            markerColor: '#3dd68c',
          })
          if (typeof globeMinimap.onRemove !== 'function') {
            globeMinimap.onRemove = function () {
              try {
                const el = this._container
                if (el && el.parentNode) el.parentNode.removeChild(el)
              } catch (_) {}
            }
          }
          // Fix invalid width/height (plugin omits "px")
          const origOnAdd = globeMinimap.onAdd?.bind(globeMinimap)
          if (origOnAdd) {
            globeMinimap.onAdd = function (m) {
              const el = origOnAdd(m)
              try {
                if (this._container) {
                  this._container.style.width = '82px'
                  this._container.style.height = '82px'
                }
              } catch (_) {}
              return el
            }
          }
          map.addControl(globeMinimap, 'bottom-left')
          globeMinimapRef.current = globeMinimap
        } catch (_) {}
      }
    } catch (_) {
      return
    }
    return () => {
      cancelled = true
      if (syncDrawToSaved && setDrawCursor && map) {
        map.off('draw.create', syncDrawToSaved)
        map.off('draw.update', syncDrawToSaved)
        map.off('draw.delete', syncDrawToSaved)
        map.off('draw.modechange', setDrawCursor)
        map.off('draw.selectionchange', setDrawCursor)
      }
      if (globeMinimapRef.current && map) {
        try { map.removeControl(globeMinimapRef.current) } catch (_) {}
        globeMinimapRef.current = null
      }
      if (exploreAdditionalToolsRef.current) {
        try { map.removeControl(exploreAdditionalToolsRef.current) } catch (_) {}
        exploreAdditionalToolsRef.current = null
      }
      if (exploreDrawRef.current) {
        try { map.removeControl(exploreDrawRef.current) } catch (_) {}
        exploreDrawRef.current = null
      }
      if (legendControlRef.current) {
        try { map.removeControl(legendControlRef.current) } catch (_) {}
        legendControlRef.current = null
      }
    }
  }, [activeView, mapInstance, upsertSavedPointsLayer])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReadyRef.current || activeView !== 'geolocate-map') return
    try {
      const b = map.getBounds()
      window.__supermapOverpassBbox = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]
    } catch (_) {}
  }, [activeView, mapInstance])

  // Frame the continental US when opening the dedicated Flock Cameras map.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReadyRef.current || activeView !== 'flock-map') return
    try {
      map.flyTo({ center: [-98.35, 39.5], zoom: 4, duration: 1000 })
    } catch (_) {}
  }, [activeView, mapInstance])

  // Frame continental US (below webcam zoom threshold) when opening Live Webcams.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReadyRef.current || activeView !== 'live-webcams') return
    try {
      map.flyTo({ center: [-98.35, 39.5], zoom: 4.5, duration: 800 })
    } catch (_) {}
  }, [activeView, mapInstance])

  // Live Webcams: lazy multi-source fetch by viewport once zoom ≥ MIN_WEBCAM_ZOOM.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReadyRef.current) return

    if (activeView !== 'live-webcams') {
      setWebcamZoomHint(false)
      setWebcamEmptyHint(false)
      setWebcamStatusMsg('')
      try {
        const helpers = addOrUpdateLayer(map, {}, onLoadingChange)
        helpers.removeLiveWebcams()
      } catch (_) {}
      return
    }

    let cancelled = false
    let debounceTimer = null
    let abortCtrl = null

    const emptyFc = () => ({ type: 'FeatureCollection', features: [] })

    const runFetch = () => {
      if (cancelled || !map.getStyle?.()) return
      const zoom = map.getZoom()
      if (zoom < MIN_WEBCAM_ZOOM) {
        setWebcamZoomHint(true)
        setWebcamEmptyHint(false)
        setWebcamStatusMsg('')
        try {
          const helpers = addOrUpdateLayer(map, {}, onLoadingChange)
          helpers.addLiveWebcams(emptyFc())
        } catch (_) {}
        return
      }
      setWebcamZoomHint(false)
      const b = map.getBounds()
      const bbox = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]
      if (abortCtrl) abortCtrl.abort()
      abortCtrl = new AbortController()
      onLoadingChange?.(true)
      fetchWindyWebcams(bbox, { signal: abortCtrl.signal, limit: 50 })
        .then((geoJson) => {
          if (cancelled || !mapRef.current || !mapReadyRef.current) return
          if (activeViewRef.current !== 'live-webcams') return
          const helpers = addOrUpdateLayer(map, {}, onLoadingChange)
          const fc = geoJson || emptyFc()
          helpers.addLiveWebcams(fc)
          const count = Array.isArray(fc.features) ? fc.features.length : 0
          if (count === 0) {
            setWebcamEmptyHint(true)
            setWebcamStatusMsg(
              geoJson?.error
                ? 'Could not load webcams for this view'
                : 'No webcams in this view — pan to CA / NYC traffic corridors or zoom out slightly',
            )
          } else {
            setWebcamEmptyHint(false)
            setWebcamStatusMsg('')
          }
        })
        .catch((err) => {
          if (err?.name === 'AbortError' || cancelled) return
          try {
            const helpers = addOrUpdateLayer(map, {}, onLoadingChange)
            helpers.addLiveWebcams(emptyFc())
          } catch (_) {}
          setWebcamEmptyHint(true)
          setWebcamStatusMsg('Could not load webcams for this view')
        })
        .finally(() => {
          if (!cancelled) onLoadingChange?.(false)
        })
    }

    const schedule = () => {
      if (debounceTimer) clearTimeout(debounceTimer)
      debounceTimer = setTimeout(runFetch, WEBCAM_FETCH_DEBOUNCE_MS)
    }

    runFetch()
    map.on('moveend', schedule)
    map.on('zoomend', schedule)
    map.on('styledata', schedule)

    return () => {
      cancelled = true
      if (debounceTimer) clearTimeout(debounceTimer)
      if (abortCtrl) abortCtrl.abort()
      map.off('moveend', schedule)
      map.off('zoomend', schedule)
      map.off('styledata', schedule)
    }
  }, [activeView, mapInstance, onLoadingChange])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !map.getStyle) return

    const zoom = map.getZoom()
    if (layerToggles.powerGrid && zoom < MIN_POWER_ZOOM) {
      setPowerZoomWarning(true)
    } else {
      setPowerZoomWarning(false)
    }

    const onZoom = () => {
      const z = map.getZoom()
      if (layerTogglesRef.current?.powerGrid && z < MIN_POWER_ZOOM) {
        setPowerZoomWarning(true)
      } else {
        setPowerZoomWarning(false)
      }
    }
    map.on('zoom', onZoom)
    return () => map.off('zoom', onZoom)
  }, [layerToggles?.powerGrid])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !map.getStyle?.()) return

    const helpers = addOrUpdateLayer(map, layerToggles || {}, onLoadingChange)
    if (overpassResults) {
      helpers.addOverpassTemp(overpassResults)
    } else {
      helpers.removeOverpassTemp()
    }
  }, [overpassResults])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReadyRef.current || !map.getStyle()?.layers?.length) return
    const helpers = addOrUpdateLayer(map, layerToggles || {}, onLoadingChange)
    if (searchResultsGeoJson?.features?.length) {
      helpers.addSearchResults(searchResultsGeoJson)
    } else {
      helpers.removeSearchResults()
    }
  }, [searchResultsGeoJson])

  useEffect(() => {
    const map = mapInstance
    if (!map) return undefined
    if (!draftPin || draftPin.awaiting || !Number.isFinite(Number(draftPin.lat)) || !Number.isFinite(Number(draftPin.lon))) {
      clearDraftMarker(draftMarkerRef)
      return undefined
    }
    syncDraftMarker(map, draftMarkerRef, {
      lng: draftPin.lon,
      lat: draftPin.lat,
      sidc: draftPin.sidc || categorySidc(draftPin.category),
      onDrag: (lng, lat) => setDraftPin((current) => (current ? { ...current, lon: lng, lat, awaiting: false } : current)),
    })
    return undefined
  }, [draftPin, mapInstance])

  const saveDraftPin = useCallback(async () => {
    if (!draftPin || !Number.isFinite(Number(draftPin.lat)) || !Number.isFinite(Number(draftPin.lon))) return
    const point = draftMarkerRef.current?.getLngLat()
    const lat = point?.lat ?? Number(draftPin.lat)
    const lon = point?.lng ?? Number(draftPin.lon)
    const id = draftPin.id || `pt-${Date.now()}`
    const title = draftPin.label || draftPin.title || 'Pinned place'
    const sidc = draftPin.sidc || categorySidc(draftPin.category)
    const icon = draftPin.icon || '📍'
    const listName = draftPin.listName || 'General'
    const feature = {
      type: 'Feature',
      id,
      properties: {
        title,
        icon,
        source: listName,
        notes: draftPin.summary || '',
        summary: draftPin.summary || '',
        url: draftPin.url || '',
        image: draftPin.image || '',
        mediaKind: draftPin.mediaKind || draftPin.kind || '',
        category: draftPin.category || '',
        sidc,
        label: draftPin.label || '',
      },
      geometry: { type: 'Point', coordinates: [lon, lat] },
    }
    const result = await saveMapPin({
      id,
      title,
      icon,
      listName,
      notes: draftPin.summary || '',
      summary: draftPin.summary || '',
      url: draftPin.url || '',
      image: draftPin.image || '',
      mediaKind: draftPin.mediaKind || draftPin.kind || '',
      category: draftPin.category || '',
      sidc,
      lat,
      lon,
      label: draftPin.label || '',
    })
    if (result?.ok === false) return
    const current = getSavedPoints()
    const next = { type: 'FeatureCollection', features: [...(current.features || []).filter((row) => row.id !== id), feature] }
    setSavedPoints(next)
    upsertSavedPointsLayer(next)
    clearDraftMarker(draftMarkerRef)
    setDraftPin(null)
  }, [draftPin, saveMapPin, upsertSavedPointsLayer])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReadyRef.current || !flyToTarget) return
    const { lng, lat, zoom = 12, properties } = flyToTarget
    if (typeof lng !== 'number' || typeof lat !== 'number') return
    map.flyTo({ center: [lng, lat], zoom, duration: 1500 })
    const onMoveend = () => {
      onFlyToComplete?.()
    }
    map.once('moveend', onMoveend)
    if (properties && Object.keys(properties).length > 0) {
      const html = `<div class="map-popup-content">${Object.entries(properties)
        .map(([k, v]) => `<div><strong>${escHtml(k)}</strong>: ${escHtml(v)}</div>`)
        .join('')}</div>`
      const popup = new maplibregl.Popup({ closeButton: true, className: 'maplibre-popup-dark' })
        .setLngLat([lng, lat])
        .setHTML(html)
        .addTo(map)
      setTimeout(() => popup.remove(), 8000)
    }
  }, [flyToTarget, mapInstance, onFlyToComplete])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReadyRef.current || !layerToggles.sentinel2BurnScars) return
    const helpers = addOrUpdateLayer(map, layerToggles || {}, onLoadingChange)
    const timeIso = sentinelTimeToIso(sentinelTime)
    helpers.updateSentinel2Time(null, timeIso)
  }, [sentinelTime, layerToggles?.sentinel2BurnScars])

  const newsOsintCacheRef = useRef({ news: null, osint: null })
  const [newsEpoch, setNewsEpoch] = useState(0)

  // A refresh on the news desk has to reach the pins on the map: drop the
  // cached pair and let the layer effect fetch it again.
  useEffect(() => {
    const onRefreshed = () => {
      newsOsintCacheRef.current = { news: null, osint: null }
      setNewsEpoch((count) => count + 1)
    }
    window.addEventListener('supermap:news-refreshed', onRefreshed)
    return () => window.removeEventListener('supermap:news-refreshed', onRefreshed)
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReadyRef.current || !map.getStyle()?.layers?.length) return

    const keyword = (layerFilterKeyword || '').trim().toLowerCase()
    const filterItem = (item) => {
      if (!keyword) return true
      const t = (item.title || '').toLowerCase()
      const s = (item.source || '').toLowerCase()
      const c = (item.contentSnippet || '').toLowerCase()
      return t.includes(keyword) || s.includes(keyword) || c.includes(keyword)
    }

    const buildGeoJsonFromItems = (items) => {
      const features = items
        .filter((item) => Array.isArray(item.coordinates) && item.coordinates.length >= 2)
        .filter(filterItem)
        .map((item, i) => ({
          type: 'Feature',
          id: i,
          properties: {
            title: item.title || '',
            link: item.link || '',
            source: item.source || '',
            label: (item.source || 'Item') + ': ' + (item.title || '').slice(0, 30),
          },
          geometry: { type: 'Point', coordinates: item.coordinates },
        }))
      return { type: 'FeatureCollection', features }
    }

    const toNewsOsintGeoJson = (data) => {
      const pointFromFeature = (f) => {
        let coords = f.geometry?.coordinates
        if (!Array.isArray(coords) || coords.length < 2) {
          const lon = f.properties?.lon ?? f.properties?.longitude
          const lat = f.properties?.lat ?? f.properties?.latitude
          if (lon == null || lat == null) return null
          coords = [Number(lon), Number(lat)]
        }
        if (!Number.isFinite(coords[0]) || !Number.isFinite(coords[1])) return null
        return {
          ...f,
          geometry: { type: 'Point', coordinates: coords },
          properties: {
            ...f.properties,
            label: (f.properties?.source || '') + ': ' + (f.properties?.title || '').slice(0, 30),
          },
        }
      }
      if (data?.features && Array.isArray(data.features)) {
        return {
          type: 'FeatureCollection',
          features: data.features
            .filter((f) => filterItem({ title: f.properties?.title, source: f.properties?.source, contentSnippet: f.properties?.description }))
            .map(pointFromFeature)
            .filter(Boolean),
        }
      }
      return buildGeoJsonFromItems(Array.isArray(data) ? data : [])
    }

    const emptyFC = () => ({ type: 'FeatureCollection', features: [] })
    const helpers = addOrUpdateLayer(map, layerToggles || {}, onLoadingChange)

    if (activeView === 'conflict-map') {
      let url = `${API_BASE}/api/events?highConfidenceOnly=1&limit=200`
      if (eventCountry && eventCountry.trim()) url += `&country=${encodeURIComponent(eventCountry.trim())}`
      if (eventFilterByView && map.getBounds) {
        try {
          const b = map.getBounds()
          const w = b.getWest()
          const s = b.getSouth()
          const e = b.getEast()
          const n = b.getNorth()
          url += `&bbox=${w},${s},${e},${n}`
        } catch (_) {}
      }
      onLoadingChange?.(true)
      fetch(url)
        .then((r) => r.json())
        .then((geo) => {
          if (mapRef.current && mapReadyRef.current) {
            helpers.addMappedConflictEvents(geo && geo.features ? geo : emptyFC())
            helpers.addMappedNews(emptyFC())
            helpers.addMappedOsint(emptyFC())
          }
        })
        .catch(() => {
          if (mapRef.current && mapReadyRef.current) {
            helpers.addMappedConflictEvents(emptyFC())
            helpers.addMappedNews(emptyFC())
            helpers.addMappedOsint(emptyFC())
          }
        })
        .finally(() => onLoadingChange?.(false))
      return
    }

    if (activeView === 'crime-map') {
      helpers.addMappedNews(emptyFC())
      helpers.addMappedOsint(emptyFC())
      helpers.removeMappedConflictEvents()
      return
    }

    if (activeView === 'flock-map') {
      helpers.addMappedNews(emptyFC())
      helpers.addMappedOsint(emptyFC())
      helpers.removeMappedConflictEvents()
      return
    }

    if (activeView === 'live-webcams') {
      helpers.addMappedNews(emptyFC())
      helpers.addMappedOsint(emptyFC())
      helpers.removeMappedConflictEvents()
      return
    }

    const applyLayers = (newsData, osintData) => {
      try {
        helpers.addMappedNews(toNewsOsintGeoJson(newsData))
        helpers.addMappedOsint(toNewsOsintGeoJson(osintData))
        helpers.removeMappedConflictEvents()
      } catch (e) {
        console.warn('[MapView] applyLayers (news/osint) failed', e)
      }
    }

    if (newsOsintCacheRef.current.news !== null && newsOsintCacheRef.current.osint !== null) {
      applyLayers(newsOsintCacheRef.current.news, newsOsintCacheRef.current.osint)
      return
    }

    const apiRoot = API_BASE || ''
    const fetchNews = fetch(`${apiRoot}/api/news`)
      .then((r) => (r.ok ? r.json() : emptyFC()))
      .catch(emptyFC)
    const fetchOsint = fetch(`${apiRoot}/api/osint`)
      .then((r) => (r.ok ? r.json() : emptyFC()))
      .catch(emptyFC)

    Promise.all([fetchNews, fetchOsint]).then(([news, osint]) => {
      newsOsintCacheRef.current = { news: news || emptyFC(), osint: osint || emptyFC() }
      if (mapRef.current && mapReadyRef.current) {
        applyLayers(newsOsintCacheRef.current.news, newsOsintCacheRef.current.osint)
      }
    })
  }, [mapInstance, layerFilterKeyword, layerToggles, activeView, eventCountry, eventFilterByView, mapBoundsKey, newsEpoch])

  useEffect(() => {
    if (!mapInstance) return undefined
    if (!layerToggles?.milAircraft && !layerToggles?.milShips) return undefined
    const timer = setInterval(() => {
      const map = mapRef.current
      if (!map) return
      if (layerTogglesRef.current?.milAircraft) {
        fetchMilitaryAircraft().then((geo) => {
          const source = map.getSource?.('intel-mil-aircraft')
          if (source?.setData) source.setData(geo)
        }).catch(() => {})
      }
      if (layerTogglesRef.current?.milShips) refreshVectorTiles(map, 'intel-mil-ships')
    }, layerToggles?.milShips ? 15000 : 45000)
    return () => clearInterval(timer)
  }, [mapInstance, layerToggles?.milAircraft, layerToggles?.milShips])

  useEffect(() => {
    if (!mapRef.current || !mapReadyRef.current) return
    refreshSavedPointsLayer()
  }, [refreshSavedPointsLayer])

  useEffect(() => {
    if (!layerToggles?.dayNightTerminator) return
    const map = mapRef.current
    if (!map || !mapReadyRef.current) return
    const tick = () => {
      if (map.getSource('intel-terminator')) {
        map.getSource('intel-terminator').setData(buildTerminatorGeoJSON())
      }
    }
    const id = setInterval(tick, 60000)
    return () => clearInterval(id)
  }, [layerToggles?.dayNightTerminator])

  const basemap = BASEMAPS.find((b) => b.id === basemapId)
  if (basemap?.type === 'placeholder') {
    return (
      <div className="map-view map-view-placeholder">
        <div className="map-placeholder-message">
          <strong>{basemap.label}</strong>
          <span>{basemap.description}</span>
        </div>
      </div>
    )
  }

  return (
    <div className="map-view-wrapper" style={{ minHeight: 0, flex: 1, height: '100%' }}>
      <div
        ref={containerRef}
        className="map-view map-container"
        style={{ width: '100%', height: '100%', minHeight: 0 }}
      />
      <div className="map-crosshair" aria-hidden="true" />
      <MapControls map={mapInstance} activeView={activeView} chromePrefs={chromePrefs} />
      {draftPin ? (
        <DraftPinSheet
          draft={draftPin}
          destination="mine"
          onChange={(patch) => setDraftPin((current) => (current ? { ...current, ...patch } : current))}
          onSave={saveDraftPin}
          onCancel={() => {
            clearDraftMarker(draftMarkerRef)
            setDraftPin(null)
          }}
          onRemove={() => {
            clearDraftMarker(draftMarkerRef)
            setDraftPin(null)
          }}
        />
      ) : null}
      <MapToolsRadial
        map={mapInstance}
        activeView={activeView}
        chromePrefs={chromePrefs}
        onChromeChange={onChromeChange}
        onToggleLayers={onToggleLayers}
        onOpenOverpass={onOpenOverpass}
        onOverpassResults={onOverpassResults}
        onOverpassLoading={onLoadingChange}
        onEnableDraw={onEnableDraw}
      />
      {activeView === 'explore-map' && weatherCoords && chromePrefs.weather !== false && (
        <div className="explore-top-stack">
          <div className="weather-compact-wrap">
            <WeatherHUD
              compact
              lat={weatherCoords.lat}
              lon={weatherCoords.lon}
            />
          </div>
          {mapCenter && chromePrefs.coords !== false && (
            <div className="coordinates-display-wrap coordinates-display-wrap--under-weather">
              <CoordinatesDisplay lat={mapCenter.lat} lon={mapCenter.lon} />
            </div>
          )}
        </div>
      )}
      {mapCenter && activeView !== 'explore-map' && chromePrefs.coords !== false && (
        <div className="coordinates-display-wrap">
          <CoordinatesDisplay lat={mapCenter.lat} lon={mapCenter.lon} />
        </div>
      )}
      <DrawHUD
        drawRef={drawRef}
        visible={!!layerToggles.aoiDraw}
        onAddPoint={addSavedPointAtCenter}
        onClearPoints={clearSavedPoints}
        pointIcon={pointIcon}
        onPointIconChange={setPointIcon}
      />
      {powerZoomWarning && (
        <div className="map-zoom-warning">
          Zoom in to level 14+ to load infrastructure data
        </div>
      )}
      {webcamZoomHint && activeView === 'live-webcams' && (
        <div className="map-zoom-warning map-zoom-warning--webcams">
          Zoom in to load webcams (zoom {MIN_WEBCAM_ZOOM}+)
        </div>
      )}
      {!webcamZoomHint && webcamEmptyHint && activeView === 'live-webcams' && (
        <div className="map-zoom-warning map-zoom-warning--webcams map-zoom-warning--webcams-empty" role="status">
          {webcamStatusMsg || 'No webcams in this view'}
        </div>
      )}
      {isMapLoading && (
        <div className="map-loading-spinner" aria-label="Loading">
          <div className="spinner" />
        </div>
      )}
      <PinEditorDialog
        open={pinEditorOpen}
        onClose={() => {
          setPinEditorOpen(false)
          setPinEditorPin(null)
          if (sessionStorage.getItem('supermap.one-shot-pin') === '1' || sessionStorage.getItem('supermap.vault-place') === '1') {
            sessionStorage.removeItem('supermap.one-shot-pin')
            sessionStorage.removeItem('supermap.vault-place')
            sessionStorage.removeItem('supermap.pending-pin-title')
            window.dispatchEvent(new CustomEvent('supermap-toggle-tap-pin', { detail: { enabled: false } }))
          }
        }}
        pin={pinEditorPin}
        isNew={pinEditorIsNew}
        listNames={[
          'General',
          ...pinLists,
          ...(vault || []).filter((item) => item.type === 'place').map((item) => item.payload?.listName).filter(Boolean),
        ]}
        onSave={pinEditorPin ? (updates) => handlePinEditorSave(pinEditorPin.id, updates) : undefined}
        onDelete={pinEditorPin ? () => handlePinEditorDelete(pinEditorPin.id) : undefined}
        onCreateList={createPinList}
      />
      {webcamLightbox && (
        <div
          className="webcam-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={webcamLightbox.title || 'Webcam still'}
          tabIndex={-1}
          onClick={(ev) => {
            if (ev.target === ev.currentTarget) closeWebcamLightbox()
          }}
          onKeyDown={(ev) => {
            if (ev.key !== 'Escape') return
            // Esc exits browser fullscreen first; only then close the lightbox.
            if (document.fullscreenElement || document.webkitFullscreenElement) return
            if (webcamStageFullscreen) {
              setWebcamStageFullscreen(false)
              return
            }
            closeWebcamLightbox()
          }}
        >
          <div className="webcam-lightbox-panel">
            <header className="webcam-lightbox-header">
              <div>
                <h2>{webcamLightbox.title || 'Webcam'}</h2>
                {(webcamLightbox.place || webcamLightbox.source) && (
                  <p>
                    {[webcamLightbox.place, webcamLightbox.source].filter(Boolean).join(' · ')}
                  </p>
                )}
              </div>
              <div className="webcam-lightbox-actions">
                <button
                  type="button"
                  className="webcam-lightbox-btn"
                  onClick={() => {
                    setWebcamLightbox((prev) => (prev ? { ...prev, bust: Date.now() } : prev))
                  }}
                >
                  Refresh
                </button>
                <button
                  type="button"
                  className="webcam-lightbox-btn"
                  onClick={async () => {
                    const src = webcamLightbox.image
                    if (!src) return
                    const busted = `${src}${src.includes('?') ? '&' : '?'}_=${webcamLightbox.bust || Date.now()}`
                    const filename = `${String(webcamLightbox.title || 'webcam')
                      .replace(/[^\w.-]+/g, '_')
                      .slice(0, 64)}.jpg`
                    try {
                      const res = await fetch(busted, { mode: 'cors', referrerPolicy: 'no-referrer' })
                      if (!res.ok) throw new Error(`HTTP ${res.status}`)
                      const blob = await res.blob()
                      // A browser downloads; the wrapper opens the share sheet.
                      const saved = await saveFile(filename, blob)
                      if (!saved) throw new Error('Could not save the image.')
                    } catch (_) {
                      // Cross-origin stills often block fetch; open the still instead.
                      openExternal(busted)
                    }
                  }}
                >
                  Download
                </button>
                {/* A WKWebView has no page fullscreen; the wrapper leaves this out. */}
                {!isNativeApp() && (
                  <button
                    type="button"
                    className="webcam-lightbox-btn"
                    onClick={toggleWebcamStageFullscreen}
                    aria-pressed={webcamStageFullscreen}
                  >
                    {webcamStageFullscreen ? 'Exit full screen' : 'Full screen'}
                  </button>
                )}
                <button
                  type="button"
                  className="webcam-lightbox-btn webcam-lightbox-btn--close"
                  onClick={closeWebcamLightbox}
                >
                  Close
                </button>
              </div>
            </header>
            <div
              ref={webcamStageRef}
              className={`webcam-lightbox-stage${webcamStageFullscreen ? ' is-fullscreen' : ''}`}
            >
              {webcamLightbox.image ? (
                <img
                  key={webcamLightbox.bust}
                  src={`${webcamLightbox.image}${webcamLightbox.image.includes('?') ? '&' : '?'}_=${webcamLightbox.bust || Date.now()}`}
                  alt={webcamLightbox.title || 'Webcam still'}
                  referrerPolicy="no-referrer"
                />
              ) : (
                <p className="webcam-lightbox-empty">No still available for this camera.</p>
              )}
            </div>
            {webcamLightbox.openUrl && (
              <footer className="webcam-lightbox-footer">
                <a
                  href={webcamLightbox.openUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {webcamLightbox.source === 'Windy' ? 'Open on Windy' : 'Open camera page'}
                </a>
              </footer>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
