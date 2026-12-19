/**
 * Hosts the native SwiftUI Crime Data page on the iPhone wrapper.
 *
 * The figures, lists and offender lookups come from the same /api/crime routes
 * the web page calls. The phone draws the charts and the map itself.
 */
import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { registerPlugin } from '@capacitor/core'
import axios from 'axios'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import { useThielBotClient } from '../lib/thielbotClient'
import { getApiBase } from '../lib/homeBootstrap'
import { isNativeApp } from '../lib/nativePlatform'
import { buildCrimeStateChoropleth } from '../services/crimeLayers'

const GoodPhone = registerPlugin('GoodPhone')
const API_BASE = getApiBase()

async function getJson(path, params) {
  const res = await axios.get(`${API_BASE}${path}`, { params, timeout: 15000 })
  return res.data
}

function plainState(row) {
  return {
    abbr: String(row?.abbr || ''),
    name: String(row?.name || row?.abbr || 'State'),
    population: Number(row?.population || 0),
    violentRate: Number(row?.violentRate ?? 0),
    homicideRate: Number(row?.homicideRate ?? 0),
    propertyRate: Number(row?.propertyRate ?? 0),
    violentChange: Number(row?.violentChange ?? 0),
    propertyChange: Number(row?.propertyChange ?? 0),
    year: Number(row?.year || 0),
  }
}

function plainCity(row) {
  return {
    slug: String(row?.slug || ''),
    city: String(row?.city || 'City'),
    state: String(row?.state || ''),
    population: Number(row?.population || 0),
    violentRate: Number(row?.violentRate ?? 0),
    murderRate: Number(row?.murderRate ?? 0),
    propertyRate: Number(row?.propertyRate ?? 0),
    violentChange: Number(row?.violentChange ?? 0),
    year: Number(row?.year || 0),
  }
}

function plainPerson(row) {
  return {
    id: String(row?.id || ''),
    name: String(row?.name || [row?.first_name, row?.last_name].filter(Boolean).join(' ') || 'Registered offender'),
    city: String(row?.city || ''),
    state: String(row?.state || ''),
    risk: String(row?.risk || ''),
    lat: Number(row?.lat ?? row?.latitude ?? NaN),
    lon: Number(row?.lon ?? row?.longitude ?? NaN),
  }
}

function plainPolygons(fc) {
  const out = []
  for (const feature of fc?.features || []) {
    const p = feature?.properties || {}
    const abbr = String(p.abbr || p.STUSPS || '').toUpperCase()
    const violentRate = Number(p.violentRate)
    if (!abbr || !Number.isFinite(violentRate)) continue
    const geom = feature?.geometry
    const polygons = geom?.type === 'Polygon'
      ? [geom.coordinates?.[0]]
      : geom?.type === 'MultiPolygon' ? (geom.coordinates || []).map((poly) => poly?.[0]) : []
    const rings = []
    for (const ring of polygons) {
      if (!Array.isArray(ring) || ring.length < 4) continue
      const step = Math.max(1, Math.ceil(ring.length / 140))
      const points = []
      for (let i = 0; i < ring.length && points.length < 140; i += step) {
        const lon = Number(ring[i]?.[0])
        const lat = Number(ring[i]?.[1])
        if (Number.isFinite(lon) && Number.isFinite(lat)) points.push([lon, lat])
      }
      if (points.length >= 3) rings.push(points)
    }
    if (rings.length) {
      out.push({
        abbr,
        violentRate,
        homicideRate: Number(p.homicideRate ?? 0),
        propertyRate: Number(p.propertyRate ?? 0),
        rings,
      })
    }
  }
  return out
}

function metroMarkers(rows) {
  const map = new Map()
  for (const row of Array.isArray(rows) ? rows : []) {
    const lat = Number(row?.lat ?? row?.latitude)
    const lon = Number(row?.lon ?? row?.longitude)
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue
    const metro = Array.isArray(row?.metros) && row.metros[0] ? String(row.metros[0]) : String(row?.state || 'us')
    const entry = map.get(metro) || { id: metro, count: 0, lat: 0, lon: 0 }
    entry.count += 1
    entry.lat += lat
    entry.lon += lon
    map.set(metro, entry)
  }
  return [...map.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 120)
    .map((row) => ({
      id: row.id,
      metro: row.id.replace(/-/g, ' ').replace(/\b[a-z]/g, (ch) => ch.toUpperCase()),
      count: row.count,
      lat: row.lat / row.count,
      lon: row.lon / row.count,
    }))
}

export default function MobileCrimeNative() {
  const navigate = useNavigate()
  const navigateRef = useRef(navigate)
  useEffect(() => {
    navigateRef.current = navigate
  }, [navigate])
  const account = useSuperMapAccount()
  const thielBotClient = useThielBotClient(account)
  const clientRef = useRef(thielBotClient)
  useEffect(() => {
    clientRef.current = thielBotClient
  }, [thielBotClient])
  const alive = useRef(true)
  const presented = useRef(false)
  const base = useRef({
    stats: null,
    metrics: [],
    trends: [],
    types: [],
    homicide: [],
    weaponYear: 0,
    weaponTotal: 0,
    dataYear: 0,
    arrests: [],
    hate: [],
    states: [],
    polygons: [],
    cities: [],
    stateCities: [],
    metroMarkers: [],
    persons: [],
    updated: '',
    state: 'loading',
    error: '',
  })

  const push = (patch, forcePresent = false) => {
    if (!alive.current) return
    base.current = { ...base.current, ...patch }
    if (!presented.current || forcePresent) {
      presented.current = true
      GoodPhone.presentCrime({ data: base.current }).catch(() => {})
    } else {
      GoodPhone.updateCrime({ data: base.current }).catch(() => {})
    }
  }

  async function loadBase() {
    push({ state: 'loading', error: '' })
    try {
      const [stats, trends, types, states, homicide, arrests, hate, markers] = await Promise.all([
        getJson('/api/crime/stats').catch(() => null),
        getJson('/api/crime/national-trends').catch(() => null),
        getJson('/api/crime/types').catch(() => null),
        getJson('/api/crime/states').catch(() => null),
        getJson('/api/crime/homicide').catch(() => null),
        getJson('/api/crime/arrests').catch(() => null),
        getJson('/api/crime/hate-crime').catch(() => null),
        getJson('/api/crime/sex-offenders/markers').catch(() => null),
      ])
      const nextStats = stats?.data || null
      const nextTrends = (Array.isArray(trends?.data) ? trends.data : []).map((row) => ({
        year: Number(row?.year || 0),
        violentRate: Number(row?.violentRate ?? 0),
        homicideRate: Number(row?.homicideRate ?? 0),
        propertyRate: Number(row?.propertyRate ?? 0),
      })).filter((row) => row.year)
      const nextTypes = (Array.isArray(types?.data) ? types.data : []).map((row, index) => {
        const historyRows = Array.isArray(row?.nationalHistory) ? row.nationalHistory : []
        const history = historyRows.map((point) => ({
          year: Number(point?.year || 0),
          rate: Number(point?.rate ?? 0),
          count: Number(point?.count ?? 0),
        })).filter((point) => point.year > 0)
        const last = history[history.length - 1] || {}
        return {
          id: String(row?.slug || row?.key || `type-${index}`),
          name: String(row?.name || 'Crime'),
          rate: Number(last.rate ?? 0),
          count: Number(last.count ?? 0),
          year: Number(last.year ?? 0),
          category: String(row?.category || ''),
          isTotal: Boolean(row?.isTotal),
          history,
        }
      }).filter((row) => row.name)
      const nextStates = (Array.isArray(states?.data) ? states.data : []).map(plainState).filter((row) => row.abbr)
      const nextHomicide = (Array.isArray(homicide?.data?.weaponBreakdown) ? homicide.data.weaponBreakdown : [])
        .map((row) => ({
          name: String(row?.weapon || 'Weapon'),
          count: Number(row?.count ?? 0),
          pct: Number(row?.pct ?? 0),
          subtotal: Boolean(row?.subtotal),
          group: String(row?.group || 'other'),
        }))
      const nextArrests = (Array.isArray(arrests?.data?.nationalEstimates) ? arrests.data.nationalEstimates : [])
        .map((row) => ({ offense: String(row?.offense || 'Offense'), total: Number(row?.total ?? 0) }))
      const nextHate = (Array.isArray(hate?.data) ? hate.data : [])
        .filter((row) => Number(row?.totalIncidents) > 0)
        .sort((a, b) => Number(b.totalIncidents) - Number(a.totalIncidents))
        .slice(0, 8)
        .map((row) => ({ state: String(row?.state || 'State'), total: Number(row?.totalIncidents ?? 0) }))
      const nextMarkers = metroMarkers(markers?.data)
      const n = nextStats?.national2024 || {}
      const metrics = nextStats ? [
        { label: 'Violent crime rate', value: `${Number(n.violentRate ?? 0).toFixed(1)} per 100k` },
        { label: 'Homicide rate', value: `${Number(n.homicideRate ?? 0).toFixed(2)} per 100k` },
        { label: 'Property crime rate', value: `${Number(n.propertyRate ?? 0).toFixed(1)} per 100k` },
        { label: 'Population', value: Number(n.population ?? 0).toLocaleString() },
        { label: 'Violent crimes', value: Number(n.violentCrime ?? 0).toLocaleString() },
        { label: 'Homicides', value: Number(n.homicide ?? 0).toLocaleString() },
      ] : []
      const ok = nextStates.length > 0 || nextStats
      push({
        stats: nextStats,
        metrics,
        trends: nextTrends,
        types: nextTypes,
        homicide: nextHomicide,
        weaponYear: Number(homicide?.data?.weaponYear || 0),
        weaponTotal: Number(homicide?.data?.weaponTotal || 0),
        dataYear: Number(n.year || 0),
        arrests: nextArrests,
        hate: nextHate,
        states: nextStates,
        metroMarkers: nextMarkers,
        updated: String(nextStats?.lastUpdated || ''),
        state: ok ? 'live' : 'failed',
        error: ok ? '' : 'Crime Data is not answering right now.',
      })
      // The state shapes come from a public boundary file, so they are read
      // after the figures are already on screen.
      buildCrimeStateChoropleth('violentRate')
        .then((shapes) => {
          if (alive.current) push({ polygons: plainPolygons(shapes) })
        })
        .catch(() => {})
    } catch {
      push({ state: 'failed', error: 'Crime Data is not answering right now.' })
    }
  }

  useEffect(() => {
    if (!isNativeApp()) return undefined
    alive.current = true
    let listener = null

    async function handleAction(event) {
      if (!alive.current || !event) return
      const type = event.type
      if (type === 'close') navigateRef.current('/dashboard')
      if (type === 'go' && event.path) navigateRef.current(String(event.path))
      if (type === 'refresh') loadBase()
      if (type === 'searchCities') {
        const q = String(event.q || '').trim()
        if (!q) {
          push({ cities: [] })
          return
        }
        try {
          const rows = await getJson('/api/crime/cities', { q, state: event.state || '', limit: 40 })
          push({ cities: (Array.isArray(rows?.data) ? rows.data : []).map(plainCity) })
        } catch {
          push({ cities: [], error: 'The city search did not answer.' })
        }
        return
      }
      if (type === 'stateCities') {
        const abbr = String(event.abbr || '').trim()
        if (!abbr) return
        try {
          const rows = await getJson('/api/crime/cities', { state: abbr, limit: 8 })
          push({ stateCities: (Array.isArray(rows?.data) ? rows.data : []).map(plainCity) })
        } catch {
          push({ stateCities: [] })
        }
        return
      }
      if (type === 'searchOffenders') {
        const q = String(event.q || '').trim()
        if (q.length < 2) {
          push({ persons: [] })
          return
        }
        try {
          const rows = await getJson('/api/crime/sex-offenders/search', { q, limit: 30 })
          push({ persons: (Array.isArray(rows?.data) ? rows.data : []).map(plainPerson) })
        } catch {
          push({ persons: [], error: 'The offender search did not answer.' })
        }
        return
      }
      if (type === 'nearbyOffenders') {
        const lat = Number(event.lat)
        const lon = Number(event.lon)
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return
        try {
          const rows = await getJson('/api/crime/sex-offenders/nearby', { lat, lon, radiusMiles: Number(event.radiusMiles) || 25 })
          push({ persons: (Array.isArray(rows?.data) ? rows.data : []).map(plainPerson) })
        } catch {
          push({ persons: [], error: 'The nearby lookup did not answer.' })
        }
        return
      }
      if (type === 'askThielBot') {
        const question = String(event.question || '').trim()
        if (!question) return
        GoodPhone.presentThielBot({
          apiBase: API_BASE,
          client: clientRef.current,
          initialQuestion: question,
        }).catch(() => {})
      }
    }

    GoodPhone.addListener('crimeAction', handleAction)
      .then((handle) => {
        if (!alive.current) handle.remove()
        else listener = handle
      })
      .catch(() => {})

    push(base.current, true)
    loadBase()

    return () => {
      alive.current = false
      if (listener) listener.remove()
      GoodPhone.dismissCrime().catch(() => {})
    }
  }, [])

  return null
}
