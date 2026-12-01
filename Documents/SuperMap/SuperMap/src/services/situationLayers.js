import { fetchGdacsEvents, fetchUsgsVolcanoes } from './layerServices'
import { ensurePinEmoji } from '../lib/mapEmoji'
import {
  DROUGHT_SIDC,
  EARTHQUAKE_SIDC,
  ensureSidcIcon,
  FLOOD_SIDC,
  TSUNAMI_SIDC,
  VOLCANO_SIDC,
  WILDFIRE_SIDC,
} from '../lib/milSymbols'
import { loadSnapshot } from '../lib/snapshotClient'

const API_BASE = typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_URL
  ? import.meta.env.VITE_API_URL.replace(/\/$/, '')
  : ''

export const EMPTY_COLLECTION = { type: 'FeatureCollection', features: [] }

function apiUrl(path) {
  return `${API_BASE}${path}`
}

async function fetchJson(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

export async function fetchAcledEvents() {
  const data = await fetchJson(apiUrl('/api/conflicts/acled'))
  return data?.type === 'FeatureCollection' ? data : EMPTY_COLLECTION
}

export async function fetchGdeltReports() {
  const data = await fetchJson(apiUrl('/api/conflicts/gdelt'))
  return data?.type === 'FeatureCollection' ? data : EMPTY_COLLECTION
}

function gdacsLevel(properties = {}) {
  return String(properties.alertlevel || properties.episodealertlevel || properties.alertLevel || '').toLowerCase()
}

const HAZARD_GROUPS = {
  TC: 'cyclone',
  EQ: 'earthquake',
  FL: 'flood',
  WF: 'wildfire',
  VO: 'volcano',
  DR: 'drought',
  TS: 'tsunami',
}

/** The MIL-STD symbol each hazard group draws with, where the standard has one. */
export const HAZARD_SIDC = {
  earthquake: EARTHQUAKE_SIDC,
  wildfire: WILDFIRE_SIDC,
  drought: DROUGHT_SIDC,
  flood: FLOOD_SIDC,
  volcano: VOLCANO_SIDC,
  tsunami: TSUNAMI_SIDC,
}

/** Groups with no standard symbol still need a marker, and a pin is not a bare dot. */
const HAZARD_EMOJI = {
  cyclone: '🌀',
  other: '⚠️',
}

/** Only these two kinds of event publish an area as well as a centroid. */
const AREA_GROUPS = new Set(['drought', 'wildfire'])

function hazardIdentity(group, title, lon, lat) {
  return {
    hazardGroup: group,
    hazardId: `${group}:${title}:${Number(lon).toFixed(2)},${Number(lat).toFixed(2)}`,
  }
}

function quakeFeatures(collection) {
  return (collection?.features || []).map((feature) => {
    const props = feature.properties || {}
    const coords = feature.geometry?.coordinates
    if (!coords || coords.length < 2) return null
    const lon = Number(coords[0])
    const lat = Number(coords[1])
    const title = props.title || props.place || 'Earthquake'
    const when = props.time ? new Date(props.time).toISOString().slice(0, 16).replace('T', ' ') : ''
    return {
      type: 'Feature',
      properties: {
        kind: 'quake',
        source: 'USGS',
        title,
        type: props.mag != null ? `M${props.mag}` : 'Earthquake',
        place: props.place || '',
        date: when,
        link: props.url || 'https://earthquake.usgs.gov/',
        sidc: EARTHQUAKE_SIDC,
        icon: EARTHQUAKE_SIDC,
        ...hazardIdentity('earthquake', title, lon, lat),
      },
      geometry: { type: 'Point', coordinates: [lon, lat] },
    }
  }).filter(Boolean)
}

function isWildfire(props) {
  const type = String(props.eventtype || '').trim().toUpperCase()
  if (type === 'WF') return true
  const name = `${props.eventname || ''} ${props.name || ''}`.toLowerCase()
  return /forest fire|wild[\s-]?fire|bushfire|brush fire/.test(name)
}

const DISASTER_LABELS = {
  TC: 'Tropical cyclone',
  EQ: 'Earthquake',
  FL: 'Flood',
  WF: 'Wildfire',
  VO: 'Volcanic eruption',
  DR: 'Drought',
  TS: 'Tsunami',
}

function cleanSpace(value) {
  return String(value || '').replace(/\s+/g, ' ').trim()
}

function namedStorm(eventname) {
  const stem = String(eventname || '').trim().replace(/-\d{2,4}$/, '')
  if (!/^[A-Za-z]{3,}$/.test(stem)) return ''
  return stem.charAt(0) + stem.slice(1).toLowerCase()
}

function feedDate(value) {
  const text = String(value || '').trim()
  if (!text) return ''
  const normalized = /[zZ]|[+-]\d{2}:?\d{2}$/.test(text) ? text : `${text}Z`
  const date = new Date(normalized)
  if (Number.isNaN(date.getTime())) return cleanSpace(text.replace('T', ' '))
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

function disasterWhen(from, to) {
  const start = feedDate(from)
  const end = feedDate(to)
  if (start && end && start !== end) return `${start} – ${end}`
  return start || end
}

function windNote(severity) {
  const speed = Number(severity?.severity)
  const unit = String(severity?.severityunit || '')
  if (!Number.isFinite(speed) || speed < 30 || !/km/i.test(unit)) return ''
  const rounded = Math.round(speed)
  let kind = 'a tropical depression'
  if (rounded >= 252) kind = 'a category 5 hurricane'
  else if (rounded >= 209) kind = 'a category 4 hurricane'
  else if (rounded >= 178) kind = 'a category 3 hurricane'
  else if (rounded >= 154) kind = 'a category 2 hurricane'
  else if (rounded >= 119) kind = 'a category 1 hurricane'
  else if (rounded >= 63) kind = 'a tropical storm'
  return `Winds reached ${rounded} km/h, ${kind}.`
}

function severityNote(props) {
  if (String(props.eventtype || '').toUpperCase() === 'TC') return windNote(props.severitydata)
  const text = cleanSpace(props.severitydata?.severitytext)
  if (!text || /^magnitude\s*0\b/i.test(text)) return ''
  return /[.!?]$/.test(text) ? text : `${text}.`
}

function disasterTitle(props, label) {
  const code = String(props.eventtype || '').toUpperCase()
  const storm = namedStorm(props.eventname)
  if (code === 'TC' && storm) return `Tropical cyclone ${storm}`
  const name = cleanSpace(props.name)
  if (name && !/^[A-Z0-9-]{2,16}$/.test(name)) return name
  if (storm && label) return `${label} ${storm}`
  return name || label || 'Disaster'
}

function disasterLink(url) {
  if (!url) return 'https://www.gdacs.org/'
  if (typeof url === 'string') return url
  return url.report || url.details || 'https://www.gdacs.org/'
}

function disasterFeatures(collection) {
  return (collection?.features || []).map((feature) => {
    const props = feature.properties || {}
    const level = gdacsLevel(props)
    if (level !== 'orange' && level !== 'red') return null
    const coords = feature.geometry?.coordinates
    if (!coords || coords.length < 2) return null
    const wildfire = isWildfire(props)
    const code = String(props.eventtype || '').trim().toUpperCase()
    const label = DISASTER_LABELS[code] || ''
    const title = disasterTitle(props, label)
    const lon = Number(coords[0])
    const lat = Number(coords[1])
    const group = wildfire ? 'wildfire' : (HAZARD_GROUPS[code] || 'other')
    const sidc = HAZARD_SIDC[group] || ''
    return {
      type: 'Feature',
      properties: {
        kind: 'disaster',
        source: 'GDACS',
        title,
        type: title.toLowerCase().includes(label.toLowerCase()) ? '' : label,
        place: cleanSpace(props.country),
        date: disasterWhen(props.fromdate, props.todate),
        notes: severityNote(props),
        alert: level,
        link: disasterLink(props.url || props.link),
        // GDACS publishes the affected area beside the centroid for some events.
        areaUrl: typeof props.url === 'object' && props.url?.geometry ? props.url.geometry : '',
        sidc,
        icon: sidc || HAZARD_EMOJI[group] || HAZARD_EMOJI.other,
        ...hazardIdentity(group, title, lon, lat),
      },
      geometry: { type: 'Point', coordinates: [lon, lat] },
    }
  }).filter(Boolean)
}

function volcanoFeatures(collection) {
  return (collection?.features || []).map((feature) => {
    const props = feature.properties || {}
    const coords = feature.geometry?.coordinates
    if (!coords || coords.length < 2) return null
    const lon = Number(coords[0])
    const lat = Number(coords[1])
    const title = props.title || props.name || 'Volcano'
    return {
      type: 'Feature',
      properties: {
        kind: 'volcano',
        source: 'USGS',
        title,
        type: 'Volcano',
        place: props.name || '',
        date: '',
        notes: props.synopsis || '',
        link: props.link || 'https://volcanoes.usgs.gov/',
        sidc: VOLCANO_SIDC,
        icon: VOLCANO_SIDC,
        ...hazardIdentity('volcano', title, lon, lat),
      },
      geometry: { type: 'Point', coordinates: [lon, lat] },
    }
  }).filter(Boolean)
}

export async function fetchMajorHazards() {
  const snap = await loadSnapshot('major-hazards')
  if (snap?.type === 'FeatureCollection') return snap
  const [quakes, disasters, volcanoes] = await Promise.all([
    fetchJson('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/significant_month.geojson').catch(() => EMPTY_COLLECTION),
    fetchGdacsEvents(null).catch(() => EMPTY_COLLECTION),
    fetchUsgsVolcanoes(null).catch(() => EMPTY_COLLECTION),
  ])
  return {
    type: 'FeatureCollection',
    features: [
      ...quakeFeatures(quakes),
      ...disasterFeatures(disasters),
      ...volcanoFeatures(volcanoes),
    ],
  }
}

const hazardAreas = new Map()
const AREA_LIMIT = 40
const AREA_POOL = 4

function areaFeature(feature, hazard) {
  const geometry = feature?.geometry
  if (!geometry || (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon')) return null
  const props = feature.properties || {}
  if (props.Class && props.Class !== 'Poly_area') return null
  return {
    type: 'Feature',
    properties: {
      ...(hazard.properties || {}),
      area: true,
      areaMeasured: String(props.polygondate || ''),
    },
    geometry,
  }
}

async function readHazardArea(hazard) {
  const id = hazard.properties?.hazardId
  const url = hazard.properties?.areaUrl
  if (!id || !url) return []
  if (hazardAreas.has(id)) return hazardAreas.get(id)
  let features = []
  try {
    const data = await fetchJson(url)
    features = (data?.features || []).map((feature) => areaFeature(feature, hazard)).filter(Boolean)
  } catch {
    features = []
  }
  hazardAreas.set(id, features)
  return features
}

async function runPool(items, limit, fn) {
  const out = new Array(items.length)
  let next = 0
  async function worker() {
    while (next < items.length) {
      const index = next
      next += 1
      out[index] = await fn(items[index])
    }
  }
  const workers = Math.min(limit, items.length)
  await Promise.all(Array.from({ length: workers }, () => worker()))
  return out
}

/** The affected area GDACS draws beside a drought or wildfire centroid, where the event has one. */
export async function fetchHazardAreas(collection) {
  const targets = (collection?.features || [])
    .filter((feature) => (
      AREA_GROUPS.has(feature.properties?.hazardGroup) && feature.properties?.areaUrl
    ))
    .slice(0, AREA_LIMIT)
  if (!targets.length) return EMPTY_COLLECTION
  const batches = await runPool(targets, AREA_POOL, readHazardArea)
  return { type: 'FeatureCollection', features: batches.flat() }
}

export function stampHazardIcons(map, collection) {
  const features = (collection?.features || []).map((feature) => {
    const props = feature.properties || {}
    const sidc = props.sidc
    const iconImage = sidc ? ensureSidcIcon(map, sidc) : ensurePinEmoji(map, props.icon || HAZARD_EMOJI.other)
    return { ...feature, properties: { ...props, iconImage } }
  })
  return { type: 'FeatureCollection', features }
}

export function kmBetween(lon1, lat1, lon2, lat2) {
  const toRad = (deg) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(a)))
}

export function nearestCorroboration(lon, lat, conflicts, reports) {
  let best = null
  const consider = (features, line) => {
    ;(features || []).forEach((feature) => {
      const coords = feature?.geometry?.coordinates
      if (!coords || coords.length < 2) return
      const km = kmBetween(lon, lat, Number(coords[0]), Number(coords[1]))
      if (!Number.isFinite(km) || km > 25) return
      if (!best || km < best.km) best = { km, line, title: feature.properties?.title || '' }
    })
  }
  consider(conflicts, 'Corroborated by ACLED')
  consider(reports, 'Corroborated by a news report')
  return best
}
