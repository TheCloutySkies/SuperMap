/**
 * Web search for Batman — the API's SearXNG fan-out, and the dork list for the
 * host the query names.
 *
 * A search is always a click: nothing here runs on its own, and a hit only
 * enters the index or a case when the analyst files it. That keeps the index's
 * rule — its sources are the app's own stores, never a visitor-triggered fetch.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ExternalLink, Globe2, Plus, Search } from 'lucide-react'
import { fetchDorks, hostOf, searchWeb } from '../../lib/webSearchClient'
import { rememberWebHit } from './overview/discoveryIndex'
import { requestAddToCase } from './caseStore'
import './WebSearchPanel.css'

const MAX_ROWS = 20

/** The tags a hit wears once filed: its source, and the dork it came through. */
function tagsFor(hit, dorkId) {
  const tags = ['web']
  if (dorkId) tags.push(`dork:${dorkId}`)
  if (hit?.engine) tags.push(`engine:${String(hit.engine).slice(0, 20)}`)
  return [...new Set(tags)]
}

export default function WebSearchPanel() {
  const [query, setQuery] = useState('')
  const [host, setHost] = useState('')
  const [rows, setRows] = useState([])
  // Dorks are kept with the host they were built for, so a stale list never
  // shows under a new target and nothing has to be cleared from an effect.
  const [dorkList, setDorkList] = useState({ target: '', dorks: [] })
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const abort = useRef(null)

  const runSearch = useCallback(async (value) => {
    const q = String(value || '').trim()
    if (!q) return
    abort.current?.abort()
    const ctrl = new AbortController()
    abort.current = ctrl
    setBusy(true)
    setNote('')
    const found = await searchWeb(q, { limit: MAX_ROWS, signal: ctrl.signal })
    if (ctrl.signal.aborted) return
    setBusy(false)
    setRows(found.results)
    if (found.error) setNote(found.error)
    else if (!found.results.length) setNote('Nothing came back. The dork links below still open in a new tab.')
  }, [])

  useEffect(() => () => abort.current?.abort(), [])

  // One host decides the dork list: the record's, or the one the query names.
  const target = host || hostOf(query)
  const dorks = dorkList.target === target ? dorkList.dorks : []

  useEffect(() => {
    if (!target) return undefined
    const ctrl = new AbortController()
    fetchDorks(target, { signal: ctrl.signal }).then((answer) => {
      if (!answer.dorks.length || ctrl.signal.aborted) return
      setDorkList({ target, dorks: answer.dorks })
    })
    return () => ctrl.abort()
  }, [target])

  // A record's "Search the web" button hands its query to this panel.
  useEffect(() => {
    const onAsk = (event) => {
      const detail = event.detail || {}
      const q = String(detail.query || '').trim()
      if (detail.host) setHost(detail.host)
      if (!q) return
      setQuery(q)
      runSearch(q)
    }
    window.addEventListener('supermap:web-search', onAsk)
    return () => window.removeEventListener('supermap:web-search', onAsk)
  }, [runSearch])

  const submit = (event) => {
    event.preventDefault()
    runSearch(query)
  }

  /** Filing a hit keeps it twice: in the case, and in the index behind it. */
  const file = (hit, dorkId) => {
    const tags = tagsFor(hit, dorkId)
    const source = hit.engine ? `Web · ${hit.engine}` : 'Web search'
    const stored = rememberWebHit({ ...hit, tags, source })
    requestAddToCase({
      title: hit.title || hit.url,
      summary: hit.content || '',
      type: 'link',
      source: stored?.source || source,
      url: hit.url,
      id: hit.url,
      // Two copies of one page filed from two doors are one node, not two.
      canonicalKey: `web:${hit.url}`,
      tags,
      confidence: 0.4,
    })
  }

  return (
    <section className="ws-panel" aria-label="Web search" data-tour="overview-web">
      <header className="ws-head">
        <Globe2 size={15} strokeWidth={1.5} aria-hidden />
        <h3>Web search</h3>
        <span className="ws-hint">
          {busy ? 'asking search engines…' : 'One click per search · free keyless sources'}
        </span>
      </header>

      <form className="ws-form" onSubmit={submit} role="search">
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search the open web, or name a host to dork"
          aria-label="Search the open web"
          autoComplete="off"
        />
        <button type="submit" className="gm-btn gm-btn-primary" disabled={busy}>
          <Search size={13} strokeWidth={1.5} aria-hidden /> {busy ? 'Searching' : 'Search'}
        </button>
      </form>

      {note ? <p className="ws-note">{note}</p> : null}

      {rows.length ? (
        <ul className="ws-results">
          {rows.map((hit) => (
            <li key={hit.url} className="ws-result">
              <div className="ws-result-text">
                <strong>{hit.title || hit.url}</strong>
                {hit.content ? <span className="ws-snippet">{hit.content}</span> : null}
                <span className="ws-url">{hit.url}</span>
              </div>
              <div className="ws-result-actions">
                <button type="button" className="gm-row-action" onClick={() => file(hit)}>
                  <Plus size={12} strokeWidth={1.5} aria-hidden /> Add to case
                </button>
                <a href={hit.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${hit.title || hit.url}`}>
                  <ExternalLink size={12} strokeWidth={1.5} aria-hidden />
                </a>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      {dorks.length ? (
        <details className="ws-dorks" open={!rows.length}>
          <summary>Dorks for {target} <span className="gm-num">{dorks.length}</span></summary>
          <ul>
            {dorks.map((dork) => (
              <li key={dork.id}>
                <a href={dork.url} target="_blank" rel="noopener noreferrer">{dork.label}</a>
                <span className="ws-dork-query">{dork.query}</span>
                <button type="button" className="gm-row-action" onClick={() => file(dork, dork.id)}>
                  <Plus size={12} strokeWidth={1.5} aria-hidden /> File
                </button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  )
}
