import { ensurePinEmoji, pinIconImageId } from '../lib/mapEmoji'
import {
  CONFLICT_SIDC,
  DROUGHT_SIDC,
  EARTHQUAKE_SIDC,
  ensureSidcIcon,
  FLOOD_SIDC,
  REPORT_SIDC,
  sidcIconId,
  TSUNAMI_SIDC,
  VOLCANO_SIDC,
  WILDFIRE_SIDC,
} from '../lib/milSymbols'
import {
  aircraftClusterIcon,
  aircraftClusterProperties,
  aircraftIconLayout,
  clusterCountLayout,
  detailIconSize,
  ensureMovementIcons,
  installRouteLayers,
  SHIP_TILES,
  shipIconLayout,
} from '../lib/movementIcons'

const QUAKE_ICON = sidcIconId(EARTHQUAKE_SIDC)
const VOLCANO_ICON = sidcIconId(VOLCANO_SIDC)
const WILDFIRE_ICON = sidcIconId(WILDFIRE_SIDC)
const DROUGHT_ICON = sidcIconId(DROUGHT_SIDC)
const FLOOD_ICON = sidcIconId(FLOOD_SIDC)
const TSUNAMI_ICON = sidcIconId(TSUNAMI_SIDC)
const CONFLICT_ICON = sidcIconId(CONFLICT_SIDC)
const REPORT_ICON = sidcIconId(REPORT_SIDC)
const CYCLONE_ICON = pinIconImageId('🌀')
const OTHER_ICON = pinIconImageId('⚠️')

const EMPTY = { type: 'FeatureCollection', features: [] }

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** The badge a hazard cluster wears: the symbol of the group holding most of its events. */
const HAZARD_BADGES = [
  ['n_drought', DROUGHT_ICON],
  ['n_fire', WILDFIRE_ICON],
  ['n_quake', QUAKE_ICON],
  ['n_flood', FLOOD_ICON],
  ['n_tsunami', TSUNAMI_ICON],
  ['n_volcano', VOLCANO_ICON],
  ['n_cyclone', CYCLONE_ICON],
]

function hazardBadge() {
  const cases = []
  HAZARD_BADGES.forEach(([key, icon], index) => {
    const rest = HAZARD_BADGES.slice(index + 1)
    if (!rest.length) return
    const wins = ['all', ...rest.map(([other]) => (
      ['>=', ['to-number', ['get', key]], ['to-number', ['get', other]]]
    ))]
    cases.push(wins, icon)
  })
  return ['case', ...cases, OTHER_ICON]
}

function addMarkedLayer(map, id, icon, clusterProperties) {
  if (map.getSource(id)) return
  const source = {
    type: 'geojson',
    data: EMPTY,
    cluster: true,
    clusterRadius: 52,
    clusterMaxZoom: 6,
  }
  if (clusterProperties && Object.keys(clusterProperties).length) source.clusterProperties = clusterProperties
  map.addSource(id, source)
  map.addLayer({
    id: `${id}-points`,
    type: 'symbol',
    source: id,
    filter: ['!', ['has', 'point_count']],
    layout: {
      'icon-image': icon,
      'icon-size': detailIconSize(),
      'icon-pitch-alignment': 'viewport',
      'icon-rotation-alignment': 'viewport',
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
    },
  })
  map.addLayer({
    id: `${id}-clusters`,
    type: 'symbol',
    source: id,
    filter: ['has', 'point_count'],
    layout: {
      ...clusterCountLayout(icon),
      'icon-pitch-alignment': 'viewport',
      'icon-rotation-alignment': 'viewport',
    },
    paint: { 'text-color': '#f8fafc', 'text-halo-color': '#0d1117', 'text-halo-width': 1.4 },
  })
}

export function installCommunitySituation(map) {
  ensureMovementIcons(map)
  ensureSidcIcon(map, CONFLICT_SIDC)
  ensureSidcIcon(map, REPORT_SIDC)
  ensureSidcIcon(map, EARTHQUAKE_SIDC)
  ensureSidcIcon(map, VOLCANO_SIDC)
  ensureSidcIcon(map, WILDFIRE_SIDC)
  ensureSidcIcon(map, DROUGHT_SIDC)
  ensureSidcIcon(map, FLOOD_SIDC)
  ensureSidcIcon(map, TSUNAMI_SIDC)
  ensurePinEmoji(map, '🌀')
  ensurePinEmoji(map, '⚠️')
  ensurePinEmoji(map, '📍')
  if (!map.getSource('community-hazard-areas')) {
    map.addSource('community-hazard-areas', { type: 'geojson', data: EMPTY })
    map.addLayer({
      id: 'community-hazard-areas-fill',
      type: 'fill',
      source: 'community-hazard-areas',
      paint: {
        'fill-color': ['match', ['get', 'alert'], 'red', '#ef4444', '#f97316'],
        'fill-opacity': 0.24,
      },
    })
    map.addLayer({
      id: 'community-hazard-areas-line',
      type: 'line',
      source: 'community-hazard-areas',
      paint: {
        'line-color': ['match', ['get', 'alert'], 'red', '#ef4444', '#f97316'],
        'line-opacity': 0.8,
        'line-width': 1.2,
      },
    })
  }
  addMarkedLayer(map, 'community-conflicts', CONFLICT_ICON, {})
  addMarkedLayer(map, 'community-reports', REPORT_ICON, {})
  if (!map.getSource('community-hazards')) {
    map.addSource('community-hazards', {
      type: 'geojson',
      data: EMPTY,
      cluster: true,
      clusterRadius: 52,
      clusterMaxZoom: 6,
      clusterProperties: {
        n_quake: ['+', ['case', ['==', ['get', 'hazardGroup'], 'earthquake'], 1, 0]],
        n_volcano: ['+', ['case', ['==', ['get', 'hazardGroup'], 'volcano'], 1, 0]],
        n_fire: ['+', ['case', ['==', ['get', 'hazardGroup'], 'wildfire'], 1, 0]],
        n_drought: ['+', ['case', ['==', ['get', 'hazardGroup'], 'drought'], 1, 0]],
        n_flood: ['+', ['case', ['==', ['get', 'hazardGroup'], 'flood'], 1, 0]],
        n_tsunami: ['+', ['case', ['==', ['get', 'hazardGroup'], 'tsunami'], 1, 0]],
        n_cyclone: ['+', ['case', ['==', ['get', 'hazardGroup'], 'cyclone'], 1, 0]],
      },
    })
    map.addLayer({
      id: 'community-hazards-points',
      type: 'symbol',
      source: 'community-hazards',
      filter: ['!', ['has', 'point_count']],
      layout: {
        'icon-image': ['get', 'iconImage'],
        'icon-size': detailIconSize(),
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    })
    map.addLayer({
      id: 'community-hazards-clusters',
      type: 'symbol',
      source: 'community-hazards',
      filter: ['has', 'point_count'],
      layout: clusterCountLayout(hazardBadge()),
      paint: { 'text-color': '#f8fafc', 'text-halo-color': '#0d1117', 'text-halo-width': 1.4 },
    })
  }
  installRouteLayers(map, 'community-movement-route')
  if (!map.getSource('community-aircraft')) {
    map.addSource('community-aircraft', {
      type: 'geojson',
      data: EMPTY,
      cluster: true,
      clusterRadius: 56,
      clusterMaxZoom: 6,
      clusterProperties: aircraftClusterProperties(),
    })
    map.addLayer({
      id: 'community-aircraft-icon',
      type: 'symbol',
      source: 'community-aircraft',
      filter: ['!', ['has', 'point_count']],
      layout: {
        ...aircraftIconLayout(),
        'text-field': ['step', ['zoom'], '', 8, ['get', 'title']],
        'text-font': ['Open Sans Regular'],
        'text-size': 12,
        'text-offset': [0, 1.35],
        'text-anchor': 'top',
      },
      paint: { 'text-color': '#fbbf24', 'text-halo-color': '#0d1117', 'text-halo-width': 1.4 },
    })
    map.addLayer({
      id: 'community-aircraft-clusters',
      type: 'symbol',
      source: 'community-aircraft',
      filter: ['has', 'point_count'],
      layout: clusterCountLayout(aircraftClusterIcon()),
      paint: { 'text-color': '#f8fafc', 'text-halo-color': '#0d1117', 'text-halo-width': 1.4 },
    })
  }
  if (!map.getSource('community-ships')) {
    map.addSource('community-ships', {
      type: 'vector',
      url: SHIP_TILES,
      attribution: 'Open Waters AIS',
    })
    map.addLayer({
      id: 'community-ships-icon',
      type: 'symbol',
      source: 'community-ships',
      'source-layer': 'vessels',
      layout: shipIconLayout(),
    })
  }
}

export function setGeoSource(map, id, collection) {
  const source = map?.getSource?.(id)
  if (source?.setData) source.setData(collection || EMPTY)
}

function capitalize(value) {
  const text = String(value ?? '').trim()
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : ''
}

/** A feed date as people read it: 20 Nov 2026 rather than 2026-11-20. */
function dayLabel(value) {
  const text = String(value ?? '').trim()
  if (!text) return ''
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text)
  const date = iso
    ? new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])))
    : new Date(text)
  if (Number.isNaN(date.getTime())) return text
  return date.toLocaleDateString('en-US', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

function killedLabel(value) {
  const count = Number(value)
  if (!Number.isFinite(count) || count <= 0) return ''
  if (count === 1) return '1 person killed'
  return `${count.toLocaleString('en-US')} people killed`
}

function linkHost(url) {
  try {
    return new URL(String(url)).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

function conflictSummary(props) {
  const place = props.place ? `In ${props.place}` : ''
  const when = dayLabel(props.date)
  const base = [place, when ? `on ${when}` : ''].filter(Boolean).join(' ')
  const killed = killedLabel(props.fatalities)
  if (!base) return killed ? `${capitalize(killed)}.` : ''
  return `${base}${killed ? `; ${killed}` : ''}.`
}

function reportSummary(props) {
  const when = dayLabel(props.date)
  const place = props.place ? ` in ${props.place}` : ''
  const actors = props.actor ? `, naming ${props.actor}` : ''
  if (!when) return `Reported${place}${actors}.`
  return `Reported on ${when}${place}${actors}.`
}

function hazardSummary(props) {
  const bits = []
  const when = String(props.date || '').trim()
  if (when) bits.push(`Active ${when}`)
  const alert = capitalize(props.alert)
  if (alert) bits.push(`${alert} alert`)
  return bits.length ? `${bits.join(' · ')}.` : ''
}

function popupFacts(rows) {
  const items = rows
    .filter(([, value]) => value)
    .map(([label, value]) => (
      `<div class="community-popup-fact"><span class="community-popup-fact-label">${esc(label)}</span>`
      + `<span class="community-popup-fact-value">${esc(value)}</span></div>`
    ))
  return items.length ? `<div class="community-popup-facts">${items.join('')}</div>` : ''
}

function sourceLinkLabel(props, url) {
  const kind = String(props.kind || '')
  if (kind === 'report') {
    const host = linkHost(url)
    return host ? `Read the report at ${host}` : 'Read the report'
  }
  if (kind === 'conflict') return 'ACLED data'
  return props.source ? `${props.source} report` : 'Open the source'
}

function popupSource(props) {
  const url = String(props.link || '')
  const link = url
    ? `<a class="community-popup-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(sourceLinkLabel(props, url))}</a>`
    : ''
  const source = props.source ? `<div class="map-popup-source">${esc(props.source)}</div>` : ''
  return `<div class="community-popup-links">${link}</div>${source}`
}


export function situationPopupHtml(props = {}) {
  const kind = String(props.kind || '')
  const headline = kind === 'conflict'
    ? (props.type || 'Armed clash')
    : (props.title || (kind === 'report' ? 'News report' : 'Hazard'))
  const summary = kind === 'conflict'
    ? conflictSummary(props)
    : kind === 'report' ? reportSummary(props) : hazardSummary(props)
  const facts = kind === 'conflict'
    ? popupFacts([['Actors', props.actor]])
    : kind === 'report'
      ? popupFacts([['Actors', props.actor], ['Coverage', props.notes]])
      : popupFacts([['Where', props.place], ['Impact', props.notes]])
  const note = kind === 'conflict' && props.notes
    ? `<p class="community-popup-note">${esc(props.notes)}</p>`
    : ''
  return `<div class="community-popup community-popup--${esc(kind || 'event')}">`
    + `<div class="community-popup-headline">${esc(headline)}</div>`
    + (summary ? `<p class="community-popup-summary">${esc(summary)}</p>` : '')
    + facts + note + popupSource(props)
    + '</div>'
}

export const CLUSTER_LAYERS = [
  'community-conflicts-clusters',
  'community-reports-clusters',
  'community-hazards-clusters',
  'community-aircraft-clusters',
  'community-pins-clusters',
]

export const SITUATION_POINT_LAYERS = [
  'community-conflicts-points',
  'community-reports-points',
  'community-hazards-points',
  'community-aircraft-icon',
  'community-ships-icon',
]

export const HAZARD_AREA_LAYERS = [
  'community-hazard-areas-fill',
  'community-hazard-areas-line',
]
