/**
 * The open web on a phone: the same SearXNG fan-out the desktop console reads,
 * as cards that open in a new tab or enter the case in progress.
 *
 * A search is always a click: nothing runs on its own, and a hit only enters a
 * case when the analyst files it. That keeps the index's rule — its sources are
 * the app's own stores, never a visitor-triggered fetch.
 */
import { useEffect, useRef, useState } from 'react'
import { searchWeb } from '../lib/webSearchClient'
import { requestAddToCase } from '../features/batman/caseStore'

const MAX_ROWS = 20

export default function MobileWebSearch({ seed = '' }) {
  // The record search hands its words over as the seed: the panel mounts when a
  // way in switches to the web, so it reads them once and owns them after that.
  const [query, setQuery] = useState(seed)
  const [rows, setRows] = useState([])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [filed, setFiled] = useState('')
  const abort = useRef(null)

  useEffect(() => () => abort.current?.abort(), [])

  async function run(event) {
    event?.preventDefault()
    const q = query.trim()
    if (!q) return
    abort.current?.abort()
    const ctrl = new AbortController()
    abort.current = ctrl
    setBusy(true)
    setNote('')
    setFiled('')
    const found = await searchWeb(q, { limit: MAX_ROWS, signal: ctrl.signal })
    if (ctrl.signal.aborted) return
    setBusy(false)
    setRows(found.results)
    if (found.error) setNote(found.error)
    else if (!found.results.length) setNote('Nothing came back for that search.')
  }

  function file(hit) {
    requestAddToCase({
      title: hit.title || hit.url,
      summary: hit.content,
      type: 'article',
      source: 'Web search',
      url: hit.url,
      id: hit.url,
      // Two copies of one hit are one node, not two.
      canonicalKey: hit.url,
      tags: ['web'],
    })
    setFiled(hit.url)
  }

  return (
    <section className="mob-web">
      <form className="mob-batman-search" onSubmit={run} role="search">
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search the open web"
          aria-label="Search the open web"
        />
        <button type="submit" className="mob-batman-clear" disabled={busy || !query.trim()}>
          {busy ? 'Searching…' : 'Search'}
        </button>
      </form>
      {note ? <p className="mob-card-meta">{note}</p> : null}
      {filed ? <p className="mob-card-meta">Filed — open Batman Mode › Cases to read it.</p> : null}
      {rows.length ? (
        <ul className="mob-batman-results">
          {rows.map((hit) => (
            <li className="mob-web-hit" key={hit.url}>
              <a className="mob-batman-row" href={hit.url} target="_blank" rel="noopener noreferrer">
                <span className="mob-batman-title">{hit.title || hit.url}</span>
                {hit.content ? <span className="mob-batman-summary">{hit.content}</span> : null}
                <span className="mob-batman-meta">{hit.url}</span>
              </a>
              <button
                type="button"
                className="mob-batman-clear"
                disabled={filed === hit.url}
                onClick={() => file(hit)}
              >
                {filed === hit.url ? 'Filed' : 'To case'}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
