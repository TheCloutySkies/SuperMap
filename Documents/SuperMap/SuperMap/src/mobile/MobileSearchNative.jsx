/**
 * Hosts native Search on the iPhone wrapper.
 *
 * App sections are matched here; records and places come from the same
 * /api/search/omnibar, /api/search and /api/geocode routes the Omnibar uses.
 */
import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { registerPlugin } from '@capacitor/core'
import axios from 'axios'
import { getApiBase } from '../lib/homeBootstrap'
import { isNativeApp } from '../lib/nativePlatform'

const GoodPhone = registerPlugin('GoodPhone')
const API_BASE = getApiBase()

const SECTIONS = [
  { id: 'home', title: 'Home', subtitle: 'Dashboard', path: '/dashboard', keywords: 'home dashboard' },
  { id: 'maps', title: 'Maps', subtitle: 'Community, Flock, webcams, print', path: '/maps', keywords: 'maps community flock webcams print' },
  { id: 'news', title: 'News', subtitle: 'GPN, videos, X, broadcasts', path: '/news', keywords: 'news gpn videos x broadcasts' },
  { id: 'crime', title: 'Crime Data', subtitle: 'National, states, cities, map, offenders', path: '/crime', keywords: 'crime data states cities offenders' },
  { id: 'batman', title: 'Batman Mode', subtitle: 'Cases, records, reports', path: '/batman/investigate', keywords: 'batman cases records reports' },
  { id: 'thielbot', title: 'ThielBot', subtitle: 'Ask about the records', path: '/thielbot', keywords: 'thielbot ai ask chat' },
  { id: 'bulletin', title: 'Bulletin', subtitle: 'Boards and threads', path: '/bulletin', keywords: 'bulletin board threads' },
  { id: 'tools', title: 'Tools/Resources', subtitle: 'Tools and links', path: '/tools', keywords: 'tools resources links' },
  { id: 'handover', title: 'Handover', subtitle: 'Where the build stands', path: '/handover', keywords: 'handover notes' },
  { id: 'settings', title: 'Settings', subtitle: 'Account, vault, profile', path: '/settings', keywords: 'settings account vault profile privacy' },
]

function sectionMatches(q) {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean)
  if (!terms.length) return SECTIONS.slice(0, 6).map((row) => ({ ...row }))
  return SECTIONS.filter((row) => terms.some((term) => `${row.title} ${row.subtitle} ${row.keywords}`.toLowerCase().includes(term)))
    .map((row) => ({ ...row }))
}

function featureRows(fc) {
  const features = Array.isArray(fc?.features) ? fc.features : []
  return features.map((feature, index) => {
    const p = feature?.properties || {}
    return {
      id: String(p.id || p.url || feature.id || `record-${index}`),
      title: String(p.title || p.name || p.place || 'Record'),
      source: String(p.source || p.type || p.kind || 'GPN'),
      summary: String(p.summary || p.description || '').slice(0, 240),
      url: String(p.url || p.link || ''),
      kind: String(p.type || p.kind || 'record'),
    }
  }).filter((row) => row.title)
}

export default function MobileSearchNative() {
  const navigate = useNavigate()
  const navigateRef = useRef(navigate)
  useEffect(() => {
    navigateRef.current = navigate
  }, [navigate])
  const alive = useRef(true)
  const presented = useRef(false)
  const seq = useRef(0)
  const latest = useRef({ query: '', sections: sectionMatches(''), records: [], places: [], state: 'idle' })
  const timer = useRef(null)

  const push = (next, forcePresent = false) => {
    if (!alive.current) return
    latest.current = next
    if (!presented.current || forcePresent) {
      presented.current = true
      GoodPhone.presentSearch({ data: next }).catch(() => {})
    } else {
      GoodPhone.updateSearch({ data: next }).catch(() => {})
    }
  }

  async function runQuery(raw) {
    const query = String(raw || '').trim()
    const sections = sectionMatches(query)
    if (query.length < 2) {
      push({ query, sections, records: [], places: [], state: 'idle' })
      return
    }
    const ticket = ++seq.current
    push({ ...latest.current, query, sections, state: 'loading' })
    try {
      const [omni, search, geo] = await Promise.all([
        axios.get(`${API_BASE}/api/search/omnibar`, { params: { q: query, limit: 12 }, timeout: 10000 }).catch(() => null),
        axios.get(`${API_BASE}/api/search`, { params: { q: query }, timeout: 10000 }).catch(() => null),
        axios.get(`${API_BASE}/api/geocode`, { params: { q: query, limit: 6 }, timeout: 10000 }).catch(() => null),
      ])
      if (!alive.current || ticket !== seq.current) return
      const records = []
      const seen = new Set()
      const omniRows = Array.isArray(omni?.data?.results) ? omni.data.results : []
      for (const row of omniRows) {
        const title = String(row?.label || row?.title || '').trim()
        if (!title) continue
        const key = title.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        records.push({
          id: String(row?.id || row?.url || `omni-${records.length}`),
          title,
          source: String(row?.source || row?.kind || 'Omnibar'),
          summary: String(row?.subtitle || row?.sub || row?.description || '').slice(0, 240),
          url: String(row?.url || ''),
          kind: String(row?.kind || row?.type || row?.action || ''),
        })
      }
      for (const row of featureRows(search?.data)) {
        const key = row.title.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        records.push(row)
      }
      const places = (Array.isArray(geo?.data) ? geo.data : []).map((p, index) => ({
        id: `place-${index}`,
        name: String(p.display_name || p.name || 'Place'),
        lat: Number(p.lat),
        lon: Number(p.lon),
      })).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon))
      push({ query, sections, records: records.slice(0, 40), places, state: records.length || places.length ? 'ready' : 'empty' })
    } catch {
      if (alive.current && ticket === seq.current) {
        push({ query, sections, records: [], places: [], state: 'failed' })
      }
    }
  }

  useEffect(() => {
    if (!isNativeApp()) return undefined
    alive.current = true
    let listener = null

    const handleAction = (event) => {
      if (!alive.current || !event) return
      if (event.type === 'close') navigateRef.current('/dashboard')
      if (event.type === 'go' && event.path) navigateRef.current(String(event.path))
      if (event.type === 'query') {
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => runQuery(event.q), 220)
      }
      if (event.type === 'openPlace') {
        try {
          sessionStorage.setItem('supermap.native-map-focus', JSON.stringify({
            lat: Number(event.lat), lon: Number(event.lon), title: String(event.title || ''),
          }))
        } catch { /* private mode */ }
        navigateRef.current('/maps')
      }
    }

    GoodPhone.addListener('searchAction', handleAction)
      .then((handle) => {
        if (!alive.current) handle.remove()
        else listener = handle
      })
      .catch(() => {})

    push(latest.current, true)

    return () => {
      alive.current = false
      if (timer.current) clearTimeout(timer.current)
      if (listener) listener.remove()
      GoodPhone.dismissSearch().catch(() => {})
    }
  }, [])

  return null
}
