/**
 * Crime map layer helpers — US state choropleth joined to /api/crime/states
 */
import { getApiBase } from '../lib/homeBootstrap'

const API_BASE = getApiBase()

// us-atlas carries detailed state boundaries (the other public state map is a
// handful of straight lines per state, which made the choropleth look blocky).
const US_STATES_TOPO_URL = 'https://cdn.jsdelivr.net/npm/us-atlas@3/states-10m.json'
const US_STATES_GEOJSON_URL =
  'https://cdn.jsdelivr.net/gh/PublicaMundi/MappingAPI@master/data/geojson/us-states.json'

let statesGeoJsonCache = null

function topoToStates(topo) {
  const transform = topo?.transform || null
  const arcs = []
  for (const arc of topo?.arcs || []) {
    let x = 0
    let y = 0
    const points = []
    for (const pair of arc) {
      x += Number(pair?.[0]) || 0
      y += Number(pair?.[1]) || 0
      points.push(transform
        ? [x * transform.scale[0] + transform.translate[0], y * transform.scale[1] + transform.translate[1]]
        : [x, y])
    }
    arcs.push(points)
  }
  const arcPoints = (index) => (index >= 0 ? arcs[index] : (arcs[~index] || []).slice().reverse())
  const ringPoints = (ringArcs) => {
    const points = []
    for (const index of ringArcs || []) {
      for (const point of arcPoints(index) || []) {
        const last = points[points.length - 1]
        if (last && last[0] === point[0] && last[1] === point[1]) continue
        points.push(point)
      }
    }
    return points
  }
  const byName = new Map()
  for (const geometry of topo?.objects?.states?.geometries || []) {
    const name = String(geometry?.properties?.name || '').trim()
    if (!name) continue
    const polygons = geometry.type === 'Polygon' ? [geometry.arcs] : (geometry.arcs || [])
    for (const polygon of polygons) {
      const rings = (polygon || []).map(ringPoints).filter((ring) => ring.length >= 4)
      if (!rings.length) continue
      if (!byName.has(name)) byName.set(name, [])
      byName.get(name).push(rings)
    }
  }
  return {
    type: 'FeatureCollection',
    features: [...byName.entries()].map(([name, polygons]) => ({
      type: 'Feature',
      properties: { name },
      geometry: polygons.length === 1
        ? { type: 'Polygon', coordinates: polygons[0] }
        : { type: 'MultiPolygon', coordinates: polygons },
    })),
  }
}

export async function fetchUsStatesGeoJson() {
  if (statesGeoJsonCache) return statesGeoJsonCache
  try {
    const res = await fetch(US_STATES_TOPO_URL)
    if (!res.ok) throw new Error(`US states TopoJSON ${res.status}`)
    const geo = topoToStates(await res.json())
    if (!geo.features.length) throw new Error('US states TopoJSON had no states')
    statesGeoJsonCache = geo
    return statesGeoJsonCache
  } catch {
    const res = await fetch(US_STATES_GEOJSON_URL)
    if (!res.ok) throw new Error(`US states GeoJSON ${res.status}`)
    statesGeoJsonCache = await res.json()
    return statesGeoJsonCache
  }
}

export async function fetchCrimeStates(year) {
  const qs = year ? `?year=${encodeURIComponent(year)}` : ''
  const res = await fetch(`${API_BASE}/api/crime/states${qs}`)
  if (!res.ok) throw new Error(`Crime states ${res.status}`)
  return res.json()
}

/** Join state-summary rates onto US states polygons for choropleth fill. */
export async function buildCrimeStateChoropleth(metric = 'violentRate', year) {
  const [geo, payload] = await Promise.all([fetchUsStatesGeoJson(), fetchCrimeStates(year)])
  const rows = Array.isArray(payload?.data) ? payload.data : []
  const byName = new Map()
  const byAbbr = new Map()
  for (const row of rows) {
    if (row.name) byName.set(String(row.name).toLowerCase(), row)
    if (row.abbr) byAbbr.set(String(row.abbr).toUpperCase(), row)
  }

  const features = (geo.features || []).map((f) => {
    const props = f.properties || {}
    const name = props.name || props.NAME || props.STATE_NAME || ''
    const abbr = props.abbr || props.postal_ABBR || props.STUSPS || ''
    const row = byName.get(String(name).toLowerCase()) || byAbbr.get(String(abbr).toUpperCase()) || null
    const rate = row ? Number(row[metric]) : null
    return {
      ...f,
      properties: {
        ...props,
        name: row?.name || name,
        abbr: row?.abbr || abbr,
        violentRate: row?.violentRate ?? null,
        propertyRate: row?.propertyRate ?? null,
        homicideRate: row?.homicideRate ?? null,
        violentCrime: row?.violentCrime ?? null,
        propertyCrime: row?.propertyCrime ?? null,
        homicide: row?.homicide ?? null,
        violentChange: row?.violentChange ?? null,
        propertyChange: row?.propertyChange ?? null,
        population: row?.population ?? null,
        year: row?.year ?? null,
        rateValue: Number.isFinite(rate) ? rate : null,
        metric,
      },
    }
  })

  return {
    type: 'FeatureCollection',
    features,
    meta: payload?.meta,
  }
}

/** Color steps for violent crime rate per 100k (approximate FBI scale). */
export const CRIME_RATE_COLOR_EXPRESSION = [
  'interpolate',
  ['linear'],
  ['coalesce', ['get', 'rateValue'], 0],
  0, '#1a2e1a',
  150, '#3d7a3d',
  300, '#c9a227',
  450, '#d97706',
  600, '#dc2626',
  900, '#7f1d1d',
]
