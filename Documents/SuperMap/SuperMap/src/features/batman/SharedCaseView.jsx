/**
 * A read-only case, for whoever holds the link. No account needed: the rules
 * allow reading a case whose visibility is 'link', and only its owner can write
 * it, so this view deliberately passes no handlers to the board.
 */
import { useEffect, useState } from 'react'
import { fetchCase } from './caseStore'
import { caseKml, caseMarkdown, edgeMeta, kindMeta } from './caseModel'
import { openExternal, saveFile } from '../../lib/nativeActions'
import { usePhoneShell } from '../../lib/layoutPref'
import CanvasBoard from './CanvasBoard'
import './batman.css'

function download(filename, text, mime = 'text/plain') {
  // A browser downloads the file; the wrapper opens the share sheet.
  saveFile(filename, text, mime)
}

function when(ms) {
  if (!ms) return ''
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

/** A shared case on a phone: the items, links and summary, with no canvas to drag. */
function SharedCasePhone({ caseDoc }) {
  const nodes = caseDoc.nodes || []
  const edges = caseDoc.edges || []
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const summary = caseDoc.report?.body || ''
  return (
    <div className="mob-stack">
      <section className="mob-card">
        <span className="batman-badge is-shared">Read-only</span>
        <h2 className="mob-card-title">{caseDoc.title || 'Untitled case'}</h2>
        {caseDoc.description ? <p className="mob-card-text">{caseDoc.description}</p> : null}
        <p className="mob-card-meta">
          {nodes.length} item{nodes.length === 1 ? '' : 's'} · {edges.length} link{edges.length === 1 ? '' : 's'}
        </p>
      </section>
      {summary ? (
        <section className="mob-card">
          <p className="mob-card-kicker">Summary</p>
          <p className="mob-card-text">{summary}</p>
        </section>
      ) : null}
      <section className="mob-card">
        <p className="mob-card-kicker">Items</p>
        {nodes.length ? (
          <ul className="mob-case-evidence">
            {nodes.map((node) => {
              const detail = String(node.note || node.data?.summary || '')
              return (
                <li key={node.id} className="mob-case-item-row">
                  <span className="mob-case-item-main">
                    <span className="mob-case-kind">{kindMeta(node.kind).label}</span>
                    <span className="mob-case-title">{node.title || 'Item'}</span>
                    {detail && detail !== node.title ? <span className="mob-case-note">{detail.slice(0, 160)}</span> : null}
                    <span className="mob-case-meta">
                      {[node.ref?.source, when(node.t)].filter(Boolean).join(' · ')}
                    </span>
                    {node.ref?.url ? (
                      <button type="button" className="mob-case-link" onClick={() => openExternal(node.ref.url)}>
                        Open original
                      </button>
                    ) : null}
                  </span>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="mob-card-text">This case has no items yet.</p>
        )}
      </section>
      {edges.length ? (
        <section className="mob-card">
          <p className="mob-card-kicker">Links</p>
          <ul className="mob-case-evidence">
            {edges.map((edge) => (
              <li key={edge.id} className="mob-case-item-row">
                <span className="mob-case-item-main">
                  <span className="mob-case-title">
                    {byId.get(edge.from)?.title || edge.from} → {byId.get(edge.to)?.title || edge.to}
                  </span>
                  <span className="mob-case-meta">
                    {edgeMeta(edge.type).label} · {Math.round((Number(edge.confidence) || 0) * 100)}%
                  </span>
                  {edge.note ? <span className="mob-case-note">{edge.note}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <button
        type="button"
        className="mob-action"
        onClick={() => download(`${caseDoc.title || 'case'}.md`, caseMarkdown(caseDoc), 'text/markdown')}
      >
        Download Markdown
      </button>
      <button
        type="button"
        className="mob-row"
        onClick={() => download(`${caseDoc.title || 'case'}.kml`, caseKml(caseDoc), 'application/vnd.google-earth.kml+xml')}
      >
        Download KML
      </button>
    </div>
  )
}

export default function SharedCaseView({ caseId }) {
  const phone = usePhoneShell()
  const [caseDoc, setCaseDoc] = useState(null)
  const [state, setState] = useState('loading')

  useEffect(() => {
    let alive = true
    fetchCase(caseId).then((doc) => {
      if (!alive) return
      setCaseDoc(doc)
      setState(doc ? 'ready' : 'missing')
    })
    return () => { alive = false }
  }, [caseId])

  if (state === 'loading') {
    if (phone) {
      return (
        <div className="mob-stack">
          <section className="mob-card"><p className="mob-card-text">Opening the case…</p></section>
        </div>
      )
    }
    return <div className="batman-mode batman-empty"><p>Opening the case…</p></div>
  }
  if (state === 'missing' || !caseDoc) {
    if (phone) {
      return (
        <div className="mob-stack">
          <section className="mob-card">
            <p className="mob-card-kicker">Not shared</p>
            <h2 className="mob-card-title">This case is not shared</h2>
            <p className="mob-card-text">The owner may have made it private again, or the link is wrong.</p>
          </section>
        </div>
      )
    }
    return (
      <div className="batman-mode batman-empty">
        <h2>This case is not shared</h2>
        <p>The owner may have made it private again, or the link is wrong.</p>
      </div>
    )
  }

  if (phone) return <SharedCasePhone caseDoc={caseDoc} />

  return (
    <div className="batman-mode">
      <header className="batman-head">
        <div className="batman-title">
          <h1>{caseDoc.title || 'Untitled case'}</h1>
          <p>{caseDoc.description || 'A read-only case from Batman Mode.'}</p>
        </div>
        <span className="batman-badge is-shared">Read-only</span>
      </header>
      <p className="batman-counts">
        {(caseDoc.nodes || []).length} items · {(caseDoc.edges || []).length} links
      </p>
      <CanvasBoard caseDoc={caseDoc} selectedId={null} />
      <div className="batman-row">
        <button type="button" className="batman-btn" onClick={() => download(`${caseDoc.title || 'case'}.md`, caseMarkdown(caseDoc), 'text/markdown')}>
          Download Markdown
        </button>
        <button type="button" className="batman-btn batman-btn-ghost" onClick={() => download(`${caseDoc.title || 'case'}.kml`, caseKml(caseDoc), 'application/vnd.google-earth.kml+xml')}>
          KML
        </button>
      </div>
    </div>
  )
}
