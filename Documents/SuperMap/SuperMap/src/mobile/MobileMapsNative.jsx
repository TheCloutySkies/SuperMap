/**
 * Hosts the native SwiftUI Maps page on the iPhone wrapper.
 *
 * Community pins come from Firestore, Flock cameras from /api/cameras, live
 * webcams from /api/webcams, hazards from /api/earthquakes and place lookups
 * from /api/geocode. The phone draws the MapKit map and the Print sheet.
 */
import { useCallback, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { registerPlugin } from '@capacitor/core'
import axios from 'axios'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import { createCommunityPin, deleteCommunityPin, subscribeCommunityPins, updateCommunityPin } from '../features/accounts/communityPins'
import { getApiBase } from '../lib/homeBootstrap'
import { getAoiFeatures, setAoiFeatures } from '../constants'
import { fetchAcledEvents, fetchGdeltReports } from '../services/situationLayers'
import { fetchMilitaryAircraft } from '../services/newLayerFetchers'
import { isNativeApp } from '../lib/nativePlatform'
import { takeMapsMode } from '../lib/mapsModeRequest'
import { aircraftFamily, aircraftInfoRows, fetchAircraftPhoto, fetchAircraftRoute, fetchAircraftTrace } from '../lib/movementIcons'

const GoodPhone = registerPlugin('GoodPhone')
const API_BASE = getApiBase()

function plainPin(row, user) {
  const geometry = row?.geometry && typeof row.geometry === 'object' ? row.geometry : null
  const coords = Array.isArray(geometry?.coordinates) ? geometry.coordinates : []
  const lat = Number(row?.lat ?? coords[1])
  const lon = Number(row?.lon ?? coords[0])
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  return {
    id: String(row?.id || ''),
    title: String(row?.title || row?.label || 'Community pin'),
    summary: String(row?.summary || '').slice(0, 400),
    category: String(row?.category || ''),
    icon: String(row?.icon || '📍'),
    ownerName: String(row?.ownerName || ''),
    url: String(row?.url || ''),
    lat,
    lon,
    mine: Boolean(user?.uid && row?.ownerUid === user.uid) || user?.isAdmin === true,
  }
}

function plainFlockCamera(row, index) {
  const lat = Number(row?.lat)
  const lon = Number(row?.lon)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  const brand = String(row?.brand || '')
  const operator = String(row?.operator || '')
  const direction = Number(row?.direction)
  return {
    id: String(row?.id || row?.osmId || `flock-${index}`),
    name: brand || operator || 'ALPR camera',
    brand,
    operator,
    direction: Number.isFinite(direction) ? direction : NaN,
    directionCardinal: String(row?.directionCardinal || ''),
    surveillanceZone: String(row?.surveillanceZone || ''),
    mountType: String(row?.mountType || ''),
    osmId: String(row?.osmId || ''),
    osmType: String(row?.osmType || ''),
    lat,
    lon,
  }
}

function plainFlockCluster(row, index) {
  const lat = Number(row?.lat)
  const lon = Number(row?.lon)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  const count = Number(row?.count)
  return {
    id: String(row?.id || `cluster-${index}`),
    lat,
    lon,
    count: Number.isFinite(count) ? count : 0,
    brands: Array.isArray(row?.brands) ? row.brands.map(String).slice(0, 3) : [],
    operators: Array.isArray(row?.operators) ? row.operators.map(String).slice(0, 2) : [],
  }
}

function plainWebcam(feature, index) {
  const p = feature?.properties || {}
  const coords = Array.isArray(feature?.geometry?.coordinates) ? feature.geometry.coordinates : []
  const lat = Number(coords[1])
  const lon = Number(coords[0])
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  return {
    id: String(p.id || feature?.id || `webcam-${index}`),
    name: String(p.title || p.name || 'Webcam'),
    city: String(p.city || ''),
    region: String(p.region || ''),
    image: String(p.image || ''),
    url: String(p.url || p.playerEmbed || ''),
    source: String(p.source || ''),
    lat,
    lon,
  }
}

function plainHazard(feature, index) {
  const p = feature?.properties || {}
  const coords = Array.isArray(feature?.geometry?.coordinates) ? feature.geometry.coordinates : []
  const lon = Number(coords[0])
  const lat = Number(coords[1])
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  return {
    id: String(feature?.id || p.id || `hazard-${index}`),
    title: String(p.place || p.title || 'Earthquake'),
    magnitude: Number(p.mag ?? p.magnitude ?? 0),
    timeMs: Number(p.time ?? p.timestamp ?? 0),
    lat,
    lon,
  }
}

function plainAircraft(feature, index) {
  const p = feature?.properties || {}
  const coords = Array.isArray(feature?.geometry?.coordinates) ? feature.geometry.coordinates : []
  const lat = Number(coords[1])
  const lon = Number(coords[0])
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  const hex = String(p.hex || '').toLowerCase()
  const flight = String(p.flight || '').trim()
  const heading = p.heading == null || p.heading === '' ? NaN : Number(p.heading)
  const family = String(p.icon || '').replace(/^ac-/, '') || aircraftFamily(p.t, p.category)
  return {
    id: hex || `mil-${index}`,
    hex,
    flight,
    title: String(p.title || flight || p.r || hex || 'Military aircraft'),
    family,
    emergency: Boolean(p.alertMark),
    heading: Number.isFinite(heading) ? heading : null,
    lat,
    lon,
    // Every field the feed sent, in the same order the web popup lists it.
    fields: aircraftInfoRows(p),
    link: hex ? `https://adsb.lol/?icao=${hex}` : 'https://adsb.lol/',
  }
}

const LAYERS = ['aoi', 'hazards', 'conflicts', 'frontline', 'aircraft', 'x', 'news']

function decimate(points, max = 80) {
  const step = Math.max(1, Math.ceil(points.length / max))
  const out = []
  for (let i = 0; i < points.length; i += step) out.push(points[i])
  if (out.length) {
    const last = out[out.length - 1]
    const tail = points[points.length - 1]
    if (last[0] !== tail[0] || last[1] !== tail[1]) out.push(tail)
  }
  return out
}

function compactGeoJson(fc, key, fallbackTitle) {
  const out = []
  const features = Array.isArray(fc?.features) ? fc.features : []
  for (const [i, feature] of features.entries()) {
    const g = feature?.geometry
    const p = feature?.properties || {}
    if (!g) continue
    const title = String(p.label || p.title || p.name || p.place || p.event || fallbackTitle).slice(0, 160)
    const url = String(p.link || p.url || '')
    if (g.type === 'Point' && Array.isArray(g.coordinates)) {
      const lon = Number(g.coordinates[0])
      const lat = Number(g.coordinates[1])
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        out.push({ id: `${key}-${i}`, layer: key, title, url, lat, lon, kind: 'point', rings: [] })
      }
    } else if (g.type === 'LineString' || g.type === 'MultiLineString') {
      const lines = g.type === 'LineString' ? [g.coordinates] : (g.coordinates || [])
      for (const [li, line] of lines.entries()) {
        const pts = (line || []).map((c) => [Number(c?.[0]), Number(c?.[1])]).filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1]))
        if (pts.length >= 2) out.push({ id: `${key}-${i}-${li}`, layer: key, title, url, lat: 0, lon: 0, kind: 'line', rings: [decimate(pts)] })
      }
    } else if (g.type === 'Polygon' || g.type === 'MultiPolygon') {
      const polys = g.type === 'Polygon' ? [g.coordinates] : (g.coordinates || [])
      for (const [pi, poly] of polys.entries()) {
        const ring = (poly?.[0] || []).map((c) => [Number(c?.[0]), Number(c?.[1])]).filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1]))
        if (ring.length >= 3) out.push({ id: `${key}-${i}-${pi}`, layer: key, title, url, lat: 0, lon: 0, kind: 'area', rings: [decimate(ring)] })
      }
    }
    if (out.length >= 500) break
  }
  return out
}

export default function MobileMapsNative() {
  const navigate = useNavigate()
  const navigateRef = useRef(navigate)
  useEffect(() => {
    navigateRef.current = navigate
  }, [navigate])
  const account = useSuperMapAccount()
  const user = account.user
  const alive = useRef(true)
  const presented = useRef(false)
  const userRef = useRef(user)
  useEffect(() => {
    userRef.current = user
  }, [user])
  const state = useRef({
    pins: [],
    cameras: [],
    clusters: [],
    clustered: false,
    cameraTotal: 0,
    attribution: '',
    printRequest: 0,
    webcams: [],
    hazards: [],
    places: [],
    features: [],
    aircraft: [],
    aircraftPhoto: null,
    aircraftLines: [],
    aircraftBusy: false,
    layersOn: ['aoi', 'aircraft'],
    hazardsOn: false,
    mode: 'community',
    message: '',
    signedIn: false,
    focus: null,
  })
  const bbox = useRef(null)
  const viewZoom = useRef(8)
  const bboxTimer = useRef(null)
  const ticket = useRef(0)
  const layerCache = useRef({})
  const aircraftTicket = useRef(0)

  const loadLayer = useCallback(async (key) => {
    if (layerCache.current[key]) return layerCache.current[key]
    if (key === 'aoi') {
      const rows = compactGeoJson(getAoiFeatures(), 'aoi', 'Saved area')
      layerCache.current.aoi = rows
      return rows
    }
    if (key === 'hazards') {
      const res = await axios.get(`${API_BASE}/api/earthquakes`, { timeout: 15000 })
      const features = Array.isArray(res.data?.features) ? res.data.features : (Array.isArray(res.data?.data?.features) ? res.data.data.features : [])
      const fc = {
        features: features.map((f) => ({
          geometry: f.geometry,
          properties: { title: `M${Number(f.properties?.mag ?? 0).toFixed(1)} · ${String(f.properties?.place || 'Earthquake')}`, link: '' },
        })),
      }
      const rows = compactGeoJson(fc, key, 'Earthquake').slice(0, 200)
      layerCache.current[key] = rows
      return rows
    }
    if (key === 'conflicts') {
      const [acled, gdelt] = await Promise.all([fetchAcledEvents().catch(() => null), fetchGdeltReports().catch(() => null)])
      const rows = [...compactGeoJson(acled, key, 'Conflict'), ...compactGeoJson(gdelt, key, 'Report')].slice(0, 400)
      layerCache.current[key] = rows
      return rows
    }
    if (key === 'frontline') {
      const res = await axios.get(`${API_BASE}/api/frontline`, { timeout: 20000 })
      const rows = compactGeoJson(res.data?.map || res.data, key, 'Front line').slice(0, 120)
      layerCache.current[key] = rows
      return rows
    }
    if (key === 'aircraft') return []
    if (key === 'news') {
      const [news, osint] = await Promise.all([
        axios.get(`${API_BASE}/api/news`, { timeout: 15000 }).catch(() => null),
        axios.get(`${API_BASE}/api/osint`, { timeout: 15000 }).catch(() => null),
      ])
      const toFc = (payload) => ({
        features: (payload?.data?.features || []).map((f) => {
          const p = f.properties || {}
          if (!Array.isArray(f.geometry?.coordinates)) return null
          return {
            geometry: f.geometry,
            properties: {
              title: `${String(p.source || 'News').slice(0, 24)}: ${String(p.title || '').slice(0, 60)}`,
              link: p.link || '',
            },
          }
        }).filter(Boolean),
      })
      const rows = [...compactGeoJson(toFc(news), key, 'News'), ...compactGeoJson(toFc(osint), key, 'Report')].slice(0, 300)
      layerCache.current[key] = rows
      return rows
    }
    if (key === 'x') {
      const res = await axios.get(`${API_BASE}/api/osint-x`, { params: { limit: 100 }, timeout: 15000 }).catch(() => null)
      const rows = compactGeoJson({ features: (Array.isArray(res?.data) ? res.data : []).map((row) => {
        const coords = Array.isArray(row.coordinates)
          ? row.coordinates
          : (Number.isFinite(Number(row.lat)) && Number.isFinite(Number(row.lon)) ? [Number(row.lon), Number(row.lat)] : null)
        if (!coords) return null
        return {
          geometry: { type: 'Point', coordinates: coords },
          properties: {
            title: `${String(row.displayName || 'X').slice(0, 24)}: ${String(row.content || '').slice(0, 60)}`,
            link: row.url || '',
          },
        }
      }).filter(Boolean) }, key, 'X post').slice(0, 300)
      layerCache.current[key] = rows
      return rows
    }
    return []
  }, [])

  const loadAircraftLayer = useCallback(async () => {
    try {
      const fc = await fetchMilitaryAircraft()
      const features = Array.isArray(fc?.features) ? fc.features : []
      return features.map(plainAircraft).filter(Boolean).slice(0, 400)
    } catch {
      return []
    }
  }, [])

  const push = useCallback((patch, forcePresent = false) => {
    if (!alive.current) return
    state.current = { ...state.current, ...patch, signedIn: Boolean(userRef.current) }
    if (!presented.current || forcePresent) {
      presented.current = true
      GoodPhone.presentMaps({ data: state.current }).catch(() => {})
    } else {
      GoodPhone.updateMaps({ data: state.current }).catch(() => {})
    }
  }, [])

  const loadViewport = useCallback(async (box, mode, zoom) => {
    if (!box) return
    const myTicket = ++ticket.current
    const params = { minLat: box.minLat, maxLat: box.maxLat, minLon: box.minLon, maxLon: box.maxLon }
    // Render's free tier and the camera list both wake slowly; a cold start
    // must not leave the layer empty without another attempt.
    const attempts = mode === 'flock' ? 3 : 1
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (attempt > 0) {
        await new Promise((resolve) => setTimeout(resolve, attempt === 1 ? 4000 : 8000))
        if (!alive.current || myTicket !== ticket.current) return
      }
      try {
        if (mode === 'flock') {
          const z = Number.isFinite(Number(zoom)) ? Math.round(Number(zoom)) : viewZoom.current
          if (attempt === 0) push({ message: 'Loading Flock cameras…' })
          const res = await axios.get(`${API_BASE}/api/flock/cameras`, {
            params: { ...params, zoom: z, limit: 2000 },
            timeout: 45000,
          })
          if (!alive.current || myTicket !== ticket.current) return
          const data = res.data || {}
          const cameras = (Array.isArray(data.cameras) ? data.cameras : []).map(plainFlockCamera).filter(Boolean)
          const clusters = (Array.isArray(data.clusters) ? data.clusters : []).map(plainFlockCluster).filter(Boolean)
          const matched = Number(data.matched ?? 0)
          const empty = !cameras.length && !clusters.length
          push({
            cameras,
            clusters,
            clustered: Boolean(data.clustered),
            cameraTotal: Number.isFinite(matched) ? matched : 0,
            attribution: String(data.attribution || 'DeFlock / FlockHopper (OpenStreetMap contributors)'),
            message: empty ? 'No Flock cameras in this view. Pan or zoom in.' : '',
          })
          return
        }
        if (mode === 'webcams') {
          const res = await axios.get(`${API_BASE}/api/webcams`, { params: { ...params, limit: 60 }, timeout: 45000 })
          if (!alive.current || myTicket !== ticket.current) return
          const features = Array.isArray(res.data?.features) ? res.data.features : []
          const rows = features.map(plainWebcam).filter(Boolean).slice(0, 60)
          push({ webcams: rows, message: rows.length ? '' : 'No live webcams in this view. Zoom in or pan.' })
          return
        }
        return
      } catch {
        if (!alive.current || myTicket !== ticket.current) return
        if (attempt === attempts - 1) {
          push({ message: 'That layer is not answering right now. Move the map to try again.' })
        } else {
          push({ message: 'Flock is waking up. Trying again…' })
        }
      }
    }
  }, [push])

  const scheduleViewport = useCallback((box, mode, zoom) => {
    bbox.current = box
    if (Number.isFinite(Number(zoom))) viewZoom.current = Math.min(20, Math.max(0, Number(zoom)))
    if (bboxTimer.current) clearTimeout(bboxTimer.current)
    bboxTimer.current = setTimeout(() => loadViewport(box, mode, viewZoom.current), 350)
  }, [loadViewport])

  useEffect(() => {
    if (!isNativeApp()) return undefined
    alive.current = true
    let listener = null

    try {
      const raw = sessionStorage.getItem('supermap.native-map-focus')
      if (raw) {
        const focus = JSON.parse(raw)
        if (Number.isFinite(Number(focus?.lat)) && Number.isFinite(Number(focus?.lon))) {
          state.current.focus = {
            lat: Number(focus.lat),
            lon: Number(focus.lon),
            title: String(focus.title || ''),
          }
        }
        sessionStorage.removeItem('supermap.native-map-focus')
      }
    } catch { /* private mode */ }

    const stopPins = subscribeCommunityPins((rows) => {
      const myUser = userRef.current
      const pins = (Array.isArray(rows) ? rows : []).map((row) => plainPin(row, myUser)).filter(Boolean).slice(0, 400)
      push({ pins })
    })

    const applyMapsMode = (wanted) => {
      if (wanted === 'flock') {
        push({ mode: 'flock', message: '' })
        if (bbox.current) loadViewport(bbox.current, 'flock', viewZoom.current)
      } else if (wanted === 'print') {
        push({ mode: 'community', printRequest: Date.now(), message: '' })
        // One request, one sheet: the native map reads a change, so the stamp
        // goes back to zero and a later visit to Maps is only the map.
        setTimeout(() => push({ printRequest: 0 }), 2000)
      }
    }
    const onMapsMode = (event) => {
      applyMapsMode(takeMapsMode() || String(event?.detail || event?.mode || ''))
    }
    window.addEventListener('supermap:maps-mode', onMapsMode)

    async function handleAction(event) {
      if (!alive.current || !event) return
      const type = event.type
      if (type === 'close') {
        navigateRef.current('/dashboard')
        return
      }
      if (type === 'go' && event.path) {
        navigateRef.current(String(event.path))
        return
      }
      if (type === 'segment') {
        const mode = ['community', 'flock', 'webcams', 'print'].includes(event.mode) ? event.mode : 'community'
        push(mode === 'community' ? { mode, message: '' } : { mode, message: '', aircraftLines: [], aircraftPhoto: null, aircraftBusy: false })
        if ((mode === 'flock' || mode === 'webcams') && bbox.current) {
          loadViewport(bbox.current, mode, viewZoom.current)
        }
        return
      }
      if (type === 'viewport') {
        const minLat = Number(event.minLat)
        const maxLat = Number(event.maxLat)
        const minLon = Number(event.minLon)
        const maxLon = Number(event.maxLon)
        if ([minLat, maxLat, minLon, maxLon].every(Number.isFinite)) {
          scheduleViewport({ minLat, maxLat, minLon, maxLon }, state.current.mode, event.zoom)
        }
        return
      }
      if (type === 'flockViewport') {
        const box = event.box && typeof event.box === 'object' ? event.box : event
        const minLat = Number(box.minLat)
        const maxLat = Number(box.maxLat)
        const minLon = Number(box.minLon)
        const maxLon = Number(box.maxLon)
        if ([minLat, maxLat, minLon, maxLon].every(Number.isFinite)) {
          scheduleViewport({ minLat, maxLat, minLon, maxLon }, 'flock', event.zoom ?? box.zoom)
        }
        return
      }
      if (type === 'search') {
        const q = String(event.q || '').trim()
        if (q.length < 2) {
          push({ places: [] })
          return
        }
        try {
          const res = await axios.get(`${API_BASE}/api/geocode`, { params: { q, limit: 6 }, timeout: 10000 })
          const places = (Array.isArray(res.data) ? res.data : []).map((p, index) => ({
            id: `place-${index}`,
            name: String(p.display_name || p.name || 'Place'),
            lat: Number(p.lat),
            lon: Number(p.lon),
          })).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon))
          push({ places })
        } catch {
          push({ places: [], message: 'Place search is not answering right now.' })
        }
        return
      }
      if (type === 'layers') {
        const on = (Array.isArray(event.on) ? event.on : ['aoi']).map(String).filter((key) => LAYERS.includes(key))
        const withAircraft = on.includes('aircraft')
        try {
          const generic = on.filter((key) => key !== 'aircraft')
          const [settled, aircraft] = await Promise.all([
            Promise.all(generic.map((key) => loadLayer(key).catch(() => []))),
            withAircraft ? loadAircraftLayer() : Promise.resolve([]),
          ])
          push(withAircraft
            ? {
              features: settled.flat().slice(0, 900),
              layersOn: on,
              aircraft,
              aircraftLines: state.current.aircraftLines,
              message: aircraft.length ? '' : 'The military aircraft feed is not answering right now.',
            }
            : {
              features: settled.flat().slice(0, 900),
              layersOn: on,
              aircraft: [],
              aircraftLines: [],
              aircraftPhoto: null,
              aircraftBusy: false,
              message: '',
            })
        } catch {
          push({ layersOn: on, message: 'One of the layers is not answering right now.' })
        }
        return
      }
      if (type === 'saveAoi') {
        const ring = Array.isArray(event.ring) ? event.ring : []
        const points = ring.map((pair) => [Number(pair?.[0]), Number(pair?.[1])]).filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1]))
        if (points.length < 3) {
          push({ message: 'Tap at least three points on the map.' })
          return
        }
        const old = getAoiFeatures() || { type: 'FeatureCollection', features: [] }
        const feature = {
          type: 'Feature',
          id: `aoi-${Date.now()}`,
          properties: { title: 'Saved area', label: 'Saved area' },
          geometry: { type: 'Polygon', coordinates: [[...points, points[0]]] },
        }
        setAoiFeatures({ type: 'FeatureCollection', features: [...(old.features || []), feature] })
        layerCache.current.aoi = compactGeoJson(getAoiFeatures(), 'aoi', 'Saved area')
        const on = (state.current.layersOn || []).includes('aoi') ? state.current.layersOn : [...(state.current.layersOn || []), 'aoi']
        const settled = await Promise.all(on.filter((key) => LAYERS.includes(key)).map((key) => loadLayer(key).catch(() => [])))
        push({ features: settled.flat().slice(0, 900), layersOn: on, message: 'Area saved.' })
        return
      }
      if (type === 'clearAoi') {
        setAoiFeatures({ type: 'FeatureCollection', features: [] })
        layerCache.current.aoi = []
        const on = (state.current.layersOn || []).filter((key) => key !== 'aoi')
        push({
          features: state.current.features.filter((f) => f.layer !== 'aoi'),
          layersOn: on,
          message: 'Saved areas cleared.',
        })
        return
      }
      if (type === 'hazards') {
        const on = Boolean(event.on)
        push({ hazardsOn: on, message: '' })
        if (!on) {
          push({ hazards: [] })
          return
        }
        try {
          const res = await axios.get(`${API_BASE}/api/earthquakes`, { timeout: 15000 })
          const features = Array.isArray(res.data?.features) ? res.data.features : (Array.isArray(res.data?.data?.features) ? res.data.data.features : [])
          const hazards = features.map(plainHazard).filter(Boolean).slice(0, 80)
          push({ hazards, message: hazards.length ? '' : 'No earthquakes came back just now.' })
        } catch {
          push({ hazards: [], message: 'The earthquake layer is not answering right now.' })
        }
        return
      }
      if (type === 'addPin') {
        const me = userRef.current
        const lat = Number(event.lat)
        const lon = Number(event.lon)
        const title = String(event.title || '').trim()
        if (!me || !Number.isFinite(lat) || !Number.isFinite(lon) || !title) {
          push({ message: !me ? 'Sign in from Settings to add a pin.' : 'A pin needs a title and a place.' })
          return
        }
        const result = await createCommunityPin({
          ownerUid: me.uid,
          ownerName: me.displayName || 'Anonymous',
          ownerEmoji: me.emoji || '📍',
          title,
          summary: String(event.summary || '').trim().slice(0, 500),
          category: String(event.category || '').trim().slice(0, 24),
          kind: 'pin',
          icon: '📍',
          geometry: { type: 'Point', coordinates: [lon, lat] },
        })
        push({ message: result?.ok ? '' : (result?.error || 'Could not place that pin.') })
        return
      }
      if (type === 'updatePin') {
        const lat = Number(event.lat)
        const lon = Number(event.lon)
        const result = await updateCommunityPin(String(event.id || ''), {
          title: String(event.title || '').trim(),
          summary: String(event.summary || '').trim().slice(0, 500),
          category: String(event.category || '').trim().slice(0, 24),
          kind: 'pin',
          icon: '📍',
          geometry: { type: 'Point', coordinates: [lon, lat] },
        })
        push({ message: result?.ok ? '' : (result?.error || 'Could not save that pin.') })
        return
      }
      if (type === 'deletePin') {
        const result = await deleteCommunityPin(String(event.id || ''))
        push({ message: result?.ok ? '' : 'Could not remove that pin.' })
        return
      }
      if (type === 'aircraftSelect') {
        const hex = String(event.hex || '').trim().toLowerCase()
        const flight = String(event.flight || '').trim()
        const lat = Number(event.lat)
        const lon = Number(event.lon)
        const myTicket = ++aircraftTicket.current
        push({ aircraftBusy: true, aircraftPhoto: null, aircraftLines: [], message: '' })
        const [photo, trace, route] = await Promise.all([
          hex ? fetchAircraftPhoto(hex).catch(() => null) : Promise.resolve(null),
          hex ? fetchAircraftTrace(hex).catch(() => null) : Promise.resolve(null),
          flight && Number.isFinite(lon) && Number.isFinite(lat)
            ? fetchAircraftRoute(flight, lon, lat).catch(() => null)
            : Promise.resolve(null),
        ])
        if (!alive.current || myTicket !== aircraftTicket.current) return
        const lines = []
        const addLine = (feature, kind) => {
          const coords = Array.isArray(feature?.geometry?.coordinates) ? feature.geometry.coordinates : []
          const points = coords
            .map((c) => [Number(c[1]), Number(c[0])])
            .filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1]))
          if (points.length >= 2) lines.push({ id: `${kind}-${lines.length}`, kind, points })
        }
        addLine(trace, 'traveled')
        addLine(route, 'current')
        push({
          aircraftBusy: false,
          aircraftPhoto: photo && photo.src
            ? { src: String(photo.src), link: String(photo.link || photo.src), credit: String(photo.credit || '') }
            : null,
          aircraftLines: lines,
          message: lines.length ? '' : 'No track or filed route came back for that aircraft.',
        })
        return
      }
      if (type === 'aircraftClear') {
        aircraftTicket.current += 1
        push({ aircraftBusy: false, aircraftPhoto: null, aircraftLines: [] })
        return
      }
      if (type === 'refresh') {
        if (bbox.current && (state.current.mode === 'flock' || state.current.mode === 'webcams')) {
          loadViewport(bbox.current, state.current.mode, viewZoom.current)
        }
        push({ message: '' })
      }
    }

    GoodPhone.addListener('mapsAction', handleAction)
      .then((handle) => {
        if (!alive.current) handle.remove()
        else listener = handle
      })
      .catch(() => {})

    push({}, true)
    // A route from Siri or a shortcut asked before this map host was up. It
    // goes after the first push so the native map sees the change arrive.
    applyMapsMode(takeMapsMode())

    return () => {
      alive.current = false
      window.removeEventListener('supermap:maps-mode', onMapsMode)
      if (bboxTimer.current) clearTimeout(bboxTimer.current)
      if (listener) listener.remove()
      stopPins?.()
      GoodPhone.dismissMaps().catch(() => {})
    }
  }, [loadAircraftLayer, loadLayer, loadViewport, push, scheduleViewport])

  useEffect(() => {
    push({})
  }, [user, push])

  return null
}
