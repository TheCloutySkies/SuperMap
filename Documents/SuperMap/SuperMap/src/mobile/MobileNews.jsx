/**
 * GPN on a phone: the same 2004 news page the desktop shows, in one column.
 * It reads the same two endpoints and the same snapshot, then hands the
 * finished list to GpnNewsPage, whose narrow rule makes it one column.
 */
import { useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import ArticlePreviewSheet from '../components/ArticlePreviewSheet'
import GpnNewsPage from '../components/gpn/GpnNewsPage'
import { getApiBase } from '../lib/homeBootstrap'
import { dedupeStories } from '../lib/storyDedupe'
import { loadSnapshot } from '../lib/snapshotClient'

const API_BASE = getApiBase()

const CATEGORY_OPTIONS = [
  { key: 'all', label: 'All topics' },
  { key: 'general', label: 'World' },
  { key: 'politics', label: 'Politics' },
  { key: 'business', label: 'Markets' },
  { key: 'technology', label: 'Technology' },
  { key: 'weather', label: 'Weather' },
  { key: 'science', label: 'Science' },
]

const SORT_OPTIONS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'source', label: 'Source (A to Z)' },
]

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

export default function MobileNews() {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [category, setCategory] = useState('all')
  const [source, setSource] = useState('all')
  const [sortBy, setSortBy] = useState('newest')
  const [search, setSearch] = useState('')
  const [picked, setPicked] = useState(null)
  const [refreshNote, setRefreshNote] = useState('')
  const [note, setNote] = useState('')

  useEffect(() => {
    let cancelled = false
    Promise.all([
      axios.get(`${API_BASE}/api/news`, { timeout: 12000 }).catch(() => null),
      axios.get(`${API_BASE}/api/osint`, { timeout: 12000 }).catch(() => null),
      loadSnapshot('news').catch(() => null),
    ]).then(([news, intel, snapshot]) => {
      if (cancelled) return
      const merged = [...toStories(news?.data), ...toStories(intel?.data), ...toStories(snapshot)]
      setItems(dedupeStories(merged))
      if (!merged.length) setNote('The news feed is not answering. Try Refresh in a moment.')
    }).catch(() => {
      if (!cancelled) setNote('The news feed is not answering. Try Refresh in a moment.')
    }).finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [])

  const refresh = () => {
    setRefreshing(true)
    Promise.all([
      axios.get(`${API_BASE}/api/news`, { params: { refresh: '1' }, timeout: 20000 }).catch(() => null),
      axios.get(`${API_BASE}/api/osint`, { timeout: 20000 }).catch(() => null),
    ]).then(([news, intel]) => {
      setRefreshNote(news?.data?.meta?.sharedCache ? 'Shared cache. Updates every 2 hours.' : '')
      setNote('')
      const merged = [...toStories(news?.data), ...toStories(intel?.data)]
      if (merged.length) setItems(dedupeStories(merged))
      else setNote('The news feed is not answering. Try again in a moment.')
    }).finally(() => setRefreshing(false))
  }

  const sources = useMemo(() => {
    const seen = new Map()
    for (const row of items) {
      const name = String(row.source || 'GPN').trim()
      if (!name) continue
      const key = name.toLowerCase()
      if (!seen.has(key)) seen.set(key, { key, label: name })
    }
    return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label))
  }, [items])

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase()
    let list = items.slice(0, 200)
    if (category !== 'all') list = list.filter((row) => row.category === category)
    if (source !== 'all') list = list.filter((row) => row.source.toLowerCase() === source)
    if (needle) {
      list = list.filter((row) => [row.title, row.source, row.contentSnippet, row.description]
        .filter(Boolean).join(' ').toLowerCase().includes(needle))
    }
    if (sortBy === 'oldest') return [...list].sort((a, b) => new Date(a.pubDate || 0) - new Date(b.pubDate || 0))
    if (sortBy === 'source') return [...list].sort((a, b) => (a.source || '').localeCompare(b.source || ''))
    return [...list].sort((a, b) => new Date(b.pubDate || 0) - new Date(a.pubDate || 0))
  }, [items, category, source, search, sortBy])

  return (
    <div className="mob-gpn-wrap">
      {note ? <p className="mob-gpn-note">{note}</p> : null}
      <GpnNewsPage
        items={rows}
        categories={CATEGORY_OPTIONS}
        sorts={SORT_OPTIONS}
        sources={sources}
        categoryFilter={category}
        sourceFilter={source}
        sortBy={sortBy}
        search={search}
        loading={loading}
        refreshing={refreshing}
        isEmpty={!items.length}
        refreshNote={refreshNote}
        onSetCategory={(next) => { setCategory(next); setSource('all') }}
        onSetSource={setSource}
        onSetSort={setSortBy}
        onSetSearch={setSearch}
        onClearSearch={() => setSearch('')}
        onRefresh={refresh}
        onOpen={setPicked}
      />
      <ArticlePreviewSheet
        item={picked}
        open={!!picked}
        onClose={() => setPicked(null)}
        sourceLabel={picked?.source}
      />
    </div>
  )
}
