/**
 * The object record panel: Properties / Relationships / Sources.
 * Every displayed value is tethered to the published source that produced it.
 */
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ExternalLink, Link2, MapPin, Plus, Sparkles } from 'lucide-react'
import {
  OBJECT_KINDS, relatedObjects, sourceMentions, theaterFromLabel, theaterLabel,
} from './discoveryIndex'
import { requestAddToCase } from '../caseStore'
import { pathFromView } from '../../../lib/appRoutes'
import { hostOf } from '../../../lib/webSearchClient'

/**
 * What produced a record, in words that can be checked: the extractor, the
 * location it published, and how its theater was decided.
 */
const EXTRACTORS = {
  article: 'the published news feed',
  xpost: 'the published X feed',
  event: 'the published event feed',
  signal: 'the live signal sources',
  person: 'the entity graph, from people named in published text',
  org: 'the entity graph, from organisations named in published text',
  location: 'the entity graph, from places named in published text',
  document: 'your account vault',
  pin: 'a community pin',
  case: 'your own case file',
}

function stamp(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '—'
  return new Date(ms).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })
}

function toCaseItem(row) {
  return {
    title: row.title,
    summary: row.summary,
    type: row.kind,
    source: row.source,
    url: row.url,
    id: row.sourceId || row.id,
    // Two copies of one thing filed from two doors are the same node, not two.
    canonicalKey: row.canonicalKey || row.id,
    tags: row.tags,
    risk: row.risk,
    timestampMs: row.t,
    lat: row.lat,
    lon: row.lon,
    ...(row.ref?.signal ? { signal: row.ref.signal } : {}),
    ...(row.ref?.caseId ? { caseId: row.ref.caseId } : {}),
  }
}

export default function ObjectBrowser({ object, index, onOpen, onOpenInMap }) {
  const navigate = useNavigate()
  const [note, setNote] = useState('')
  const [saved, setSaved] = useState(false)
  if (!object) return null

  const meta = OBJECT_KINDS.find((entry) => entry.id === object.kind)
  const related = relatedObjects(index, object)
  const mentions = sourceMentions(index, object)
  const copies = object.alsoReportedBy || []

  /** The same thing was published more than once; this row is the one kept. */
  const openRow = (row) => {
    if (!row) return
    // A case opens at its own door and a place on the map; anything else is a
    // record, and reads in this panel.
    if (row.kind === 'case' && row.ref?.caseId) { navigate(pathFromView('batman-cases')); return }
    if (row.lat != null && row.lon != null) { onOpenInMap?.(row); return }
    onOpen?.(row)
  }

  /** ThielBot Analysis at full width, with the question already written. */
  const askAboutThis = () => {
    window.dispatchEvent(new CustomEvent('supermap:ask-desk', {
      detail: { question: `What does the desk hold on ${object.title}?`, recordId: object.id },
    }))
    navigate(pathFromView('thielbot'))
  }

  /**
   * The web search panel sits above the panes, so it takes the query from here:
   * this record's title, and the host its dork list is built for.
   */
  const searchTheWeb = () => {
    window.dispatchEvent(new CustomEvent('supermap:web-search', {
      detail: { query: object.title, host: hostOf(object.url) },
    }))
  }

  const theaterLine = object.theaterFrom === 'none'
    ? (object.lat != null
      ? 'Global — its coordinates fall outside every theater box.'
      : 'No location was published with this record, so it sits in Global.')
    : `${theaterLabel(object.theater)} — from ${theaterFromLabel(object.theaterFrom)}${object.theaterBecause ? ` (${object.theaterBecause})` : ''}.`
  const noteKey = `bm:notes:${object.id}`
  const currentNote = note || (() => { try { return localStorage.getItem(noteKey) || '' } catch { return '' } })()
  const saveNote = () => {
    try { localStorage.setItem(noteKey, currentNote) } catch { /* private mode */ }
    setNote(currentNote)
    setSaved(true)
  }
  const properties = [
    ['Type', meta?.label || object.kind],
    ['Source', object.source || '—'],
    ['Theater', theaterLabel(object.theater)],
    ['Time', stamp(object.t)],
    ['Coordinates', object.lat != null ? `${object.lat.toFixed(4)}, ${object.lon?.toFixed(4)}` : '—'],
    ['Confidence', `${Math.round(object.confidence * 100)}%`],
    ...(object.riskLabel || object.risk != null
      ? [['Risk', `${object.riskLabel || '—'}${object.risk != null ? ` · ${object.risk}/5` : ''}`]]
      : []),
    ['Record id', object.sourceId || object.id],
    ...(copies.length
      ? [['Also reported by', `${copies.length} other published ${copies.length === 1 ? 'copy' : 'copies'}`]]
      : []),
    ...(object.tags?.length ? [['Tags', object.tags.join(', ')]] : []),
  ]

  return (
    <aside className="gm-detail" aria-label={object.title}>
      <header className="gm-detail-head">
        <button type="button" className="gm-detail-close" onClick={() => onOpen?.(null)} aria-label="Close record">✕</button>
        <div>
          <p className="gm-detail-kind">{meta?.label || object.kind} · {theaterLabel(object.theater)}</p>
          <h2>{object.title}</h2>
          <p className="gm-detail-summary">{object.summary || 'No summary was published with this record.'}</p>
        </div>
      </header>

      <div className="gm-detail-body">
        <section className="gm-detail-section">
          <h3>Properties</h3>
          <dl className="gm-properties">
            {properties.map(([label, value]) => (
              <div key={label}><dt>{label}</dt><dd className="gm-num">{value}</dd></div>
            ))}
          </dl>
        </section>

        <section className="gm-detail-section">
          <h3>Where this came from</h3>
          <dl className="gm-properties">
            <div><dt>Extracted by</dt><dd>{EXTRACTORS[object.kind] || 'a published source'}</dd></div>
            <div>
              <dt>Location</dt>
              <dd className="gm-num">
                {object.lat != null && object.lon != null
                  ? `${object.lat.toFixed(4)}, ${object.lon.toFixed(4)}`
                  : 'none published'}
              </dd>
            </div>
            <div><dt>Theater</dt><dd>{theaterLine}</dd></div>
            {object.aliases?.length ? (
              <div><dt>Also written</dt><dd>{object.aliases.join(', ')}</dd></div>
            ) : null}
            {object.ref?.entity ? (
              <div>
                <dt>Mentions</dt>
                <dd>{object.ref.entity.eventCount} ingested event{object.ref.entity.eventCount === 1 ? '' : 's'}</dd>
              </div>
            ) : null}
          </dl>
          {mentions.length ? (
            <>
              <p className="gm-hint">Read out of these published records:</p>
              <ul className="gm-mentions">
                {mentions.map((row) => (
                  <li key={row.id}>
                    <button type="button" onClick={() => openRow(row)}>
                      <Link2 size={13} strokeWidth={1.5} aria-hidden />
                      <span>{row.title}</span>
                      <em>{row.source}</em>
                    </button>
                    {/^https?:\/\//.test(row.url || '') ? (
                      <a
                        href={row.url} target="_blank" rel="noopener noreferrer"
                        aria-label={`Open ${row.title} at its source`}
                      >
                        <ExternalLink size={12} strokeWidth={1.5} aria-hidden />
                      </a>
                    ) : null}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="gm-hint">No published story in the index names this record yet.</p>
          )}
        </section>

        {copies.length ? (
          <section className="gm-detail-section">
            <h3>Also reported by <span className="gm-num">{copies.length}</span></h3>
            <p className="gm-hint">
              The same thing was published more than once. This row is the one kept, and the rest were
              merged into it, so a search counts it once.
            </p>
            <ul className="gm-sources">
              {copies.map((id) => (
                <li key={id}>
                  <span className="gm-source-label">Merged copy</span>
                  <span className="gm-num gm-copy-id">{id}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="gm-detail-section">
          <h3>Relationships <span className="gm-num">{related.length}</span></h3>
          {related.length ? (
            <ul className="gm-related">
              {related.map((row) => (
                <li key={row.id}>
                  <button type="button" onClick={() => openRow(row)}>
                    <Link2 size={13} strokeWidth={1.5} aria-hidden />
                    <span>{row.title}</span>
                    <em>{OBJECT_KINDS.find((entry) => entry.id === row.kind)?.label || row.kind}</em>
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="gm-hint">No other records share this one's tags, theater or time.</p>}
        </section>

        <section className="gm-detail-section">
          <h3>Sources</h3>
          <ul className="gm-sources">
            <li>
              <span className="gm-source-label">Published feed</span>
              <span className="gm-num">{object.source || '—'}</span>
            </li>
            {object.url ? (
              <li>
                <span className="gm-source-label">Original document</span>
                {/^https?:\/\//.test(object.url) ? (
                  <a href={object.url} target="_blank" rel="noopener noreferrer">
                    <ExternalLink size={13} strokeWidth={1.5} aria-hidden /> {object.url}
                  </a>
                ) : (
                  <button type="button" onClick={() => onOpenInMap?.(object)}>
                    <MapPin size={13} strokeWidth={1.5} aria-hidden /> Show on map
                  </button>
                )}
              </li>
            ) : null}
          </ul>
        </section>

        <section className="gm-detail-section">
          <h3>Analyst note</h3>
          <textarea rows={3} value={currentNote} onChange={(event) => setNote(event.target.value)} placeholder="Note about this record" />
          <button type="button" className="gm-btn" onClick={saveNote}>Save note{saved ? ' · saved' : ''}</button>
        </section>
      </div>

      <footer className="gm-detail-actions">
        <button type="button" className="gm-btn gm-btn-primary" onClick={() => requestAddToCase(toCaseItem(object))}>
          <Plus size={14} strokeWidth={1.5} aria-hidden /> Add to case
        </button>
        <button type="button" className="gm-btn" onClick={askAboutThis}>
          <Sparkles size={14} strokeWidth={1.5} aria-hidden /> Ask about this
        </button>
        <button type="button" className="gm-btn" onClick={() => requestAddToCase({ ...toCaseItem(object), type: 'signal' })}>Open in graph</button>
        <button type="button" className="gm-btn" onClick={searchTheWeb}>Search the web</button>
        <button type="button" className="gm-btn" onClick={() => onOpenInMap?.(object)} disabled={object.lat == null}>Open in map</button>
      </footer>
    </aside>
  )
}
