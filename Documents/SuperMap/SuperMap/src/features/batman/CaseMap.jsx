/**
 * The case on the earth: every item that has coordinates, and the links between
 * them. The case document stays the source of truth — the view (centre, zoom,
 * basemap) is written back into `caseDoc.map`, and a marker picks the item it
 * stands for, so the board, the map and the report are views of one object.
 *
 * Tiles are keyless (Esri canvas, OpenStreetMap), as the tactical minimap's are.
 * Without tiles the markers still stand in the right place relative to each
 * other, so a blocked basemap costs the background, never the case.
 */
import { useCallback, useEffect, useMemo, useRef } from 'react'
import maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { BASEMAPS } from '../../constants'
import { EDGE_TYPES, kindMeta } from './caseModel'

const DEFAULT_CENTER = [10, 20]
const DEFAULT_ZOOM = 1.6
const DEFAULT_BASEMAP = 'dark-matter'
const MAP_BASEMAPS = BASEMAPS.filter((entry) => entry.type === 'raster' || entry.type === 'hybrid')

function rasterSource(tiles, attribution) {
  return { type: 'raster', tiles, tileSize: 256, attribution: attribution || '', maxzoom: 22 }
}

/** The case's dark raster style, built from one BASEMAPS entry: no tile key. */
function styleFor(basemapId) {
  const basemap = MAP_BASEMAPS.find((entry) => entry.id === basemapId) || MAP_BASEMAPS[0]
  if (!basemap) {
    // Nothing to draw but the pins: a background in the island's own colour.
    return {
      version: 8,
      sources: { blank: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } } },
      layers: [{ id: 'blank', type: 'background', paint: { 'background-color': '#0e1116' } }],
    }
  }
  if (basemap.type === 'hybrid' && basemap.imagery) {
    return {
      version: 8,
      sources: {
        imagery: rasterSource(basemap.imagery, basemap.attribution),
        labels: rasterSource(basemap.labels || basemap.imagery, basemap.attribution),
      },
      layers: [
        { id: 'imagery', type: 'raster', source: 'imagery', minzoom: 0, maxzoom: 22 },
        { id: 'labels', type: 'raster', source: 'labels', minzoom: 0, maxzoom: 22 },
      ],
    }
  }
  return {
    version: 8,
    sources: { basemap: rasterSource(basemap.tiles, basemap.attribution) },
    layers: [{ id: 'basemap', type: 'raster', source: 'basemap', minzoom: 0, maxzoom: 22 }],
  }
}

function hasPoint(node) {
  return Number.isFinite(node?.lat) && Number.isFinite(node?.lon)
}

/** The links between two placed items, as lines, with their type and note. */
function linkFeatures(nodes, edges) {
  const byId = new Map((nodes || []).map((node) => [node.id, node]))
  const features = []
  for (const edge of edges || []) {
    const a = byId.get(edge.from)
    const b = byId.get(edge.to)
    if (!hasPoint(a) || !hasPoint(b)) continue
    features.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [[a.lon, a.lat], [b.lon, b.lat]] },
      properties: {
        id: edge.id,
        type: edge.type,
        confidence: Number.isFinite(edge.confidence) ? edge.confidence : 0,
        note: edge.note || '',
      },
    })
  }
  return { type: 'FeatureCollection', features }
}

const LINE_COLOR = [
  'match',
  ['get', 'type'],
  ...EDGE_TYPES.flatMap((type) => [type.id, type.color]),
  '#8b9bb4',
]

/** Add the link layers to whatever style is live; a redrawn style loses them. */
function addCaseLayers(map, data) {
  if (!map.getSource('case-links')) map.addSource('case-links', { type: 'geojson', data })
  if (!map.getLayer('case-links-solid')) {
    map.addLayer({
      id: 'case-links-solid',
      type: 'line',
      source: 'case-links',
      filter: ['>=', ['get', 'confidence'], 0.4],
      layout: { 'line-cap': 'round' },
      paint: {
        'line-color': LINE_COLOR,
        'line-width': ['case', ['>', ['get', 'confidence'], 0.75], 2.5, 1.5],
        'line-opacity': 0.85,
      },
    })
  }
  if (!map.getLayer('case-links-dashed')) {
    map.addLayer({
      id: 'case-links-dashed',
      type: 'line',
      source: 'case-links',
      filter: ['<', ['get', 'confidence'], 0.4],
      layout: { 'line-cap': 'butt' },
      paint: {
        'line-color': LINE_COLOR,
        'line-width': 1.5,
        'line-dasharray': [2, 2],
        'line-opacity': 0.85,
      },
    })
  }
}

export default function CaseMap({ caseDoc, selectedId, onSelect, onMove }) {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const markersRef = useRef([])
  const onMoveRef = useRef(onMove)
  const onSelectRef = useRef(onSelect)
  const nodes = useMemo(() => caseDoc?.nodes || [], [caseDoc?.nodes])
  const edges = useMemo(() => caseDoc?.edges || [], [caseDoc?.edges])
  const pins = useMemo(() => nodes.filter(hasPoint), [nodes])
  const links = useMemo(() => linkFeatures(nodes, edges), [nodes, edges])
  const basemapId = MAP_BASEMAPS.some((entry) => entry.id === caseDoc?.map?.basemapId)
    ? caseDoc.map.basemapId
    : DEFAULT_BASEMAP
  // The map is made once: the first view is the case's, and moves after it are
  // written back, never read back.
  const view = useRef({
    center: Array.isArray(caseDoc?.map?.center) && caseDoc.map.center.length === 2
      ? caseDoc.map.center
      : DEFAULT_CENTER,
    zoom: Number.isFinite(caseDoc?.map?.zoom) ? caseDoc.map.zoom : DEFAULT_ZOOM,
    basemap: basemapId,
  })
  const linksRef = useRef(links)

  useEffect(() => { onMoveRef.current = onMove }, [onMove])
  useEffect(() => { onSelectRef.current = onSelect }, [onSelect])
  useEffect(() => { linksRef.current = links }, [links])

  useEffect(() => {
    const container = containerRef.current
    if (!container || mapRef.current) return undefined
    const map = new maplibregl.Map({
      container,
      style: styleFor(view.current.basemap),
      center: view.current.center,
      zoom: view.current.zoom,
      attributionControl: { compact: true },
      transformRequest: (url, resourceType) => {
        // OpenStreetMap's tile policy asks for a real user agent; Esri does not.
        if (resourceType === 'Source' && url && url.includes('openstreetmap')) {
          return { url, headers: { 'User-Agent': 'SuperMap/1.0 (https://github.com/supermap)' } }
        }
        return { url }
      },
    })
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')
    const ready = () => addCaseLayers(map, linksRef.current)
    map.on('load', ready)
    // A new basemap replaces the whole style, so the links go back on it.
    map.on('style.load', ready)
    const save = () => {
      const center = map.getCenter()
      onMoveRef.current?.({ center: [center.lng, center.lat], zoom: map.getZoom() })
    }
    map.on('moveend', save)
    mapRef.current = map
    return () => {
      map.off('moveend', save)
      map.off('load', ready)
      map.off('style.load', ready)
      for (const marker of markersRef.current) marker.remove()
      markersRef.current = []
      map.remove()
      mapRef.current = null
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    if (view.current.basemap === basemapId) return
    view.current.basemap = basemapId
    map.setStyle(styleFor(basemapId))
  }, [basemapId])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const source = map.getSource('case-links')
    if (source) source.setData(links)
  }, [links])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    for (const marker of markersRef.current) marker.remove()
    markersRef.current = []
    for (const node of pins) {
      const meta = kindMeta(node.kind)
      const element = document.createElement('button')
      element.type = 'button'
      element.className = `batman-map-marker${node.id === selectedId ? ' is-selected' : ''}`
      element.style.setProperty('--pin', meta.color)
      element.title = `${meta.label}: ${node.title}`
      element.setAttribute('aria-label', node.title)
      const dot = document.createElement('span')
      dot.className = 'batman-map-dot'
      dot.setAttribute('aria-hidden', 'true')
      const label = document.createElement('span')
      label.className = 'batman-map-label'
      label.textContent = node.title
      element.append(dot, label)
      element.addEventListener('click', () => onSelectRef.current?.(node.id))
      markersRef.current.push(
        new maplibregl.Marker({ element, anchor: 'bottom' })
          .setLngLat([node.lon, node.lat])
          .addTo(map),
      )
    }
  }, [pins, selectedId])

  const fit = useCallback(() => {
    const map = mapRef.current
    if (!map || !pins.length) return
    if (pins.length === 1) {
      map.flyTo({ center: [pins[0].lon, pins[0].lat], zoom: 9 })
      return
    }
    const lons = pins.map((node) => node.lon)
    const lats = pins.map((node) => node.lat)
    map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], {
      padding: 64,
      maxZoom: 9,
      duration: 400,
    })
  }, [pins])

  return (
    <section className="batman-map-wrap">
      <div className="batman-map-tools">
        <span className="batman-hint">
          {pins.length
            ? `${pins.length} of ${nodes.length} item${nodes.length === 1 ? '' : 's'} placed · ${links.features.length} link${links.features.length === 1 ? '' : 's'} drawn`
            : 'No item has coordinates yet.'}
        </span>
        <button type="button" className="batman-btn batman-btn-ghost" onClick={fit} disabled={!pins.length}>
          Fit to the case
        </button>
        <label className="batman-map-basemap">
          Basemap
          <select
            value={basemapId}
            onChange={(event) => onMove?.({ basemapId: event.target.value })}
            aria-label="Basemap"
          >
            {MAP_BASEMAPS.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
          </select>
        </label>
      </div>
      <div ref={containerRef} className="batman-map" role="application" aria-label="Case map" />
      {pins.length === 0 ? (
        <p className="batman-map-hint">
          Set Latitude and Longitude in the inspector, or import an enrichment answer that carries them,
          and the item appears here. The view is kept with the case.
        </p>
      ) : null}
    </section>
  )
}
