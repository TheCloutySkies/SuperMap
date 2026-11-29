/**
 * GPN on a phone: a card list, not the BBC page. It reads the same two
 * endpoints the desk reads and shows them as one list, newest first.
 */
import { useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import ArticlePreviewSheet from '../components/ArticlePreviewSheet'
import { getApiBase } from '../lib/homeBootstrap'
import { dedupeStories } from '../lib/storyDedupe'
import { loadSnapshot } from '../lib/snapshotClient'

const API_BASE = getApiBase()

const TOPICS = [
  { key: 'all', label: 'All' },
  { key: 'general', label: 'World' },
  { key: 'politics', label: 'Politics' },
  { key: 'business', label: 'Markets' },
  { key: 'technology', label: 'Tech' },
  { key: 'weather', label: 'Weather' },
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
  }))
}

function timeOf(row) {
  const raw = row?.pubDate || row?.timestamp
  if (!raw) return ''
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return ''
  const minutes = Math.round((Date.now() - date.getTime()) / 60000)
  if (minutes < 60) return `${Math.max(1, minutes)}m`
  if (minutes < 1440) return `${Math.round(minutes / 60)}h`
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export default function MobileNews() {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [topic, setTopic] = useState('all')
  const [picked, setPicked] = useState(null)
  const [limit, setLimit] = useState(60)
  const [refreshNote, setRefreshNote] = useState('')
  const [note, setNote] = useState('')
  // On a metered connection the thumbnails are the first thing to go.
  const saveData = typeof navigator !== 'undefined' && Boolean(navigator.connection?.saveData)

  useEffect(() => {
    let cancelled = false
    // The first paint is a skeleton; the snapshot fills it in.
    Promise.all([
      axios.get(`${API_BASE}/api/news`, { timeout: 12000 }).catch(() => null),
      axios.get(`${API_BASE}/api/osint`, { timeout: 12000 }).catch(() => null),
      loadSnapshot('news').catch(() => null),
    ]).then(([news, intel, snapshot]) => {
      if (cancelled) return
      const merged = [...toStories(news?.data), ...toStories(intel?.data), ...toStories(snapshot)]
      setItems(dedupeStories(merged))
      if (!merged.length) setNote('The news desk is unreachable. Try Refresh in a moment.')
    }).catch(() => {
      if (!cancelled) setNote('The news desk is unreachable. Try Refresh in a moment.')
    }).finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [])

  const refresh = () => {
    setRefreshing(true)
    Promise.all([
      axios.get(`${API_BASE}/api/news`, { params: { refresh: '1' }, timeout: 20000 }).catch(() => null),
      axios.get(`${API_BASE}/api/osint`, { timeout: 20000 }).catch(() => null),
    ]).then(([news, intel]) => {
      // A gated refresh is answered from the shared cache; say so.
      setRefreshNote(news?.data?.meta?.sharedCache ? 'Shared cache · updates every 2h' : '')
      setNote('')
      const merged = [...toStories(news?.data), ...toStories(intel?.data)]
      if (merged.length) setItems(dedupeStories(merged))
      else setNote('The news desk is unreachable. Try again in a moment.')
    }).finally(() => setRefreshing(false))
  }

  const rows = useMemo(() => {
    const list = topic === 'all' ? items : items.filter((row) => row.category === topic)
    return [...list].sort((a, b) => new Date(b.pubDate || 0) - new Date(a.pubDate || 0))
  }, [items, topic])

  return (
    <div className="mob-stack">
      <div className="mob-chips" role="tablist" aria-label="Topics">
        {TOPICS.map((row) => (
          <button
            key={row.key}
            type="button"
            role="tab"
            aria-selected={topic === row.key}
            className={`mob-chip${topic === row.key ? ' is-on' : ''}`}
            onClick={() => { setTopic(row.key); setLimit(60) }}
          >
            {row.label}
          </button>
        ))}
        <button type="button" className="mob-chip mob-chip--action" onClick={refresh} disabled={refreshing}>
          {refreshing ? 'Updating…' : 'Refresh'}
        </button>
      </div>

      {refreshNote ? <p className="mob-foot">{refreshNote}</p> : null}
      {note ? <p className="mob-card-text">{note}</p> : null}

      {loading && !items.length ? (
        <p className="mob-card-text">Loading the desk…</p>
      ) : !rows.length && note ? null : rows.length === 0 ? (
        <p className="mob-card-text">No stories match that topic. Try another, or refresh.</p>
      ) : (
        <ul className="mob-stories">
          {rows.slice(0, limit).map((row) => (
            <li key={row._key}>
              <button type="button" className="mob-story" onClick={() => setPicked(row)}>
                {row.image && !saveData ? <img src={row.image} alt="" loading="lazy" /> : <span className="mob-story-blank" aria-hidden />}
                <span className="mob-story-copy">
                  <span className="mob-story-title">{row.title || 'Untitled'}</span>
                  <span className="mob-story-meta">{row.source}{timeOf(row) ? ` · ${timeOf(row)}` : ''}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {rows.length > limit ? (
        <button type="button" className="mob-row mob-row--quiet" onClick={() => setLimit((count) => count + 60)}>
          Load more stories ({rows.length - limit} left)
        </button>
      ) : null}

      <ArticlePreviewSheet
        item={picked}
        open={!!picked}
        onClose={() => setPicked(null)}
        sourceLabel={picked?.source}
      />
    </div>
  )
}
