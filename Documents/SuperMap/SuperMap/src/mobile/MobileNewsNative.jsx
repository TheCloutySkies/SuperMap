/**
 * Hosts the native SwiftUI News page on the iPhone wrapper.
 *
 * GPN, videos, X posts and broadcasts come from the same endpoints the web
 * feeds use. The phone draws them natively; this only hands over the lists and
 * runs refresh and tab actions.
 */
import { useCallback, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { registerPlugin } from '@capacitor/core'
import axios from 'axios'
import { getApiBase } from '../lib/homeBootstrap'
import { dedupeStories } from '../lib/storyDedupe'
import { isNativeApp } from '../lib/nativePlatform'

const GoodPhone = registerPlugin('GoodPhone')
const API_BASE = getApiBase()

const BROADCASTS = [
  { id: 'aljazeera', name: 'Al Jazeera English', url: 'https://www.aljazeera.com/live' },
  { id: 'france24', name: 'France 24 English', url: 'https://www.france24.com/en/live' },
  { id: 'dw', name: 'DW News', url: 'https://www.dw.com/en/live-tv/s-100825' },
  { id: 'bbc', name: 'BBC News', url: 'https://www.bbc.com/news/live' },
  { id: 'cgtn', name: 'CGTN Live', url: 'https://www.cgtn.com/live' },
  { id: 'wion', name: 'WION', url: 'https://www.wionews.com/live-tv' },
  { id: 'ndtv', name: 'NDTV 24x7', url: 'https://www.ndtv.com/video/live/channel/ndtv-24x7' },
]

function msOf(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const fromNumber = Number(value)
  if (Number.isFinite(fromNumber) && fromNumber > 1e11) return fromNumber
  const parsed = Date.parse(String(value || ''))
  return Number.isFinite(parsed) ? parsed : 0
}

function isImage(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url) && !url.includes('google.com/s2/favicons')
}

function toStories(data) {
  const rows = Array.isArray(data)
    ? data
    : Array.isArray(data?.features)
      ? data.features.map((feature) => ({
        ...(feature.properties || {}),
        id: feature.properties?.id ?? feature.id,
        pubDate: feature.properties?.timestamp ? new Date(feature.properties.timestamp).toISOString() : null,
      }))
      : []
  return rows.map((row, index) => ({
    ...row,
    _key: String(row.link || row.url || row.id || `${row.source}-${index}`),
    image: isImage(row.image) ? row.image : isImage(row.thumbnail) ? row.thumbnail : '',
    category: String(row.category || 'general').toLowerCase(),
    source: String(row.source || 'GPN').trim(),
  }))
}

function plainStory(row, index) {
  return {
    id: String(row._key || row.id || row.link || `story-${index}`),
    title: String(row.title || 'Untitled'),
    source: String(row.source || 'GPN'),
    url: String(row.link || row.url || ''),
    summary: String(row.contentSnippet || row.description || row.summary || '').slice(0, 420),
    image: String(row.image || ''),
    category: String(row.category || 'general'),
    timeMs: msOf(row.pubDate || row.timestamp),
  }
}

function plainVideo(feature, index) {
  const p = feature?.properties || feature || {}
  return {
    id: String(p.id || p.videoId || p.link || `video-${index}`),
    title: String(p.title || 'Untitled video'),
    source: String(p.source || p.author || 'Video'),
    url: String(p.link || p.url || p.videoUrl || ''),
    videoUrl: String(p.videoUrl || p.url || ''),
    image: isImage(p.thumbnail) ? p.thumbnail : isImage(p.image) ? p.image : '',
    timeMs: msOf(p.timestamp || p.published),
  }
}

function plainXPost(row, index) {
  const images = Array.isArray(row?.images) ? row.images : []
  return {
    id: String(row?.id || row?.url || `x-${index}`),
    author: String(row?.displayName || row?.account || 'X'),
    handle: String(row?.account ? `@${row.account}` : ''),
    text: String(row?.content || row?.title || '').slice(0, 900),
    url: String(row?.url || ''),
    image: String(images[0] || row?.image || ''),
    timeMs: msOf(row?.timestamp),
  }
}

export default function MobileNewsNative() {
  const navigate = useNavigate()
  const navigateRef = useRef(navigate)
  useEffect(() => {
    navigateRef.current = navigate
  }, [navigate])
  const alive = useRef(true)
  const presented = useRef(false)
  const cache = useRef({ stories: [], videos: [], xPosts: [], broadcasts: BROADCASTS, note: '', state: 'loading', updatedMs: null })

  const push = useCallback((next, forcePresent = false) => {
    if (!alive.current) return
    const payload = { ...next, updatedMs: Date.now() }
    cache.current = payload
    if (!presented.current || forcePresent) {
      presented.current = true
      GoodPhone.presentNews({ data: payload }).catch(() => {})
    } else {
      GoodPhone.updateNews({ data: payload }).catch(() => {})
    }
  }, [])

  const load = useCallback(async (refresh = false) => {
    push({ ...cache.current, state: 'loading', note: refresh ? 'Refreshing the wire' : '' })
    try {
      const [news, intel, xPosts, videos] = await Promise.all([
        axios.get(`${API_BASE}/api/news`, { params: refresh ? { refresh: '1' } : {}, timeout: 15000 }).catch(() => null),
        axios.get(`${API_BASE}/api/osint`, { timeout: 15000 }).catch(() => null),
        axios.get(`${API_BASE}/api/osint-x`, { params: { limit: 80 }, timeout: 15000 }).catch(() => null),
        axios.get(`${API_BASE}/api/feeds/videos`, { params: refresh ? { refresh: '1' } : {}, timeout: 15000 }).catch(() => null),
      ])
      const merged = dedupeStories([...toStories(news?.data), ...toStories(intel?.data)])
        .map(plainStory)
        .filter((row) => row.title && (row.url || row.summary))
        .slice(0, 120)
      const videoRows = (Array.isArray(videos?.data?.features) ? videos.data.features : [])
        .map(plainVideo)
        .filter((row) => row.title && row.url)
        .slice(0, 40)
      const xRows = (Array.isArray(xPosts?.data) ? xPosts.data : [])
        .map(plainXPost)
        .filter((row) => row.text)
        .slice(0, 60)
      const any = merged.length || videoRows.length || xRows.length
      push({
        stories: merged,
        videos: videoRows,
        xPosts: xRows,
        broadcasts: BROADCASTS,
        note: any ? '' : 'The news feed is not answering. Try Refresh in a moment.',
        state: any ? 'live' : 'failed',
      })
    } catch {
      push({ ...cache.current, note: 'The news feed is not answering. Try Refresh in a moment.', state: 'failed' })
    }
  }, [push])

  useEffect(() => {
    if (!isNativeApp()) return undefined
    alive.current = true
    let listener = null

    const handleAction = (event) => {
      if (!alive.current || !event) return
      if (event.type === 'close') navigateRef.current('/dashboard')
      if (event.type === 'refresh') load(true)
      if (event.type === 'go' && event.path) navigateRef.current(String(event.path))
    }

    GoodPhone.addListener('newsAction', handleAction)
      .then((handle) => {
        if (!alive.current) handle.remove()
        else listener = handle
      })
      .catch(() => {})

    push(cache.current, true)
    load(false)

    return () => {
      alive.current = false
      if (listener) listener.remove()
      GoodPhone.dismissNews().catch(() => {})
    }
  }, [load, push])

  return null
}
