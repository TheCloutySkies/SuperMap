/**
 * Cases on a phone page: the case list, and the full phone investigation
 * workspace. Evidence, Links, Timeline, Map, Analysis and Report are views of
 * one case document, stored by the same case store the desktop workbench uses.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  localCases,
  persistCase,
  removeCase,
  setVisibility,
  shareUrl,
  subscribeCases,
  takeOpenCaseRequest,
} from '../features/batman/caseStore'
import {
  CASE_LIMITS,
  EDGE_TYPES,
  caseMarkdown,
  edgeOf,
  kindMeta,
  nodeFromItem,
  nodeOf,
} from '../features/batman/caseModel'
import {
  getDiscoveryIndex,
  readLocalVault,
  setDiscoveryVault,
  startDiscoverySources,
} from '../features/batman/overview/discoveryIndex'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import { useSheetBack } from '../lib/sheetBack'
import { openExternal, saveFile, shareLink } from '../lib/nativeActions'
import { searchWeb } from '../lib/webSearchClient'
import CaseMap from '../features/batman/CaseMap'
import AiPanel from '../features/batman/AiPanel'
import MobileTourSheet from './MobileTourSheet'
import '../features/batman/batman.css'

const SAVED_KINDS = {
  place: 'Place',
  article: 'Story',
  link: 'Link',
  map: 'Map item',
  event: 'Event',
}

const FOCUS_KINDS = {
  everything: null,
  people: ['person', 'org'],
  events: ['event', 'signal'],
  news: ['article', 'xpost'],
}

const TABS = [
  { id: 'evidence', label: 'Evidence' },
  { id: 'links', label: 'Links' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'map', label: 'Map' },
  { id: 'analysis', label: 'Analysis' },
  { id: 'report', label: 'Report' },
]

function ago(ms) {
  if (!ms) return ''
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

function when(ms) {
  if (!ms) return ''
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

function savedItems(vault) {
  return (vault || []).filter((item) => {
    const kind = String(item?.payload?.kind || item?.type || '').toLowerCase()
    return kind !== 'pin-list' && kind !== 'vault-folder'
  })
}

function savedKind(item) {
  const kind = String(item?.payload?.kind || item?.type || '').toLowerCase()
  if (kind === 'map-pin' || kind === 'shape') return 'Pin'
  return SAVED_KINDS[kind] || 'Saved item'
}

function nodeKey(node) {
  const canonical = String(node?.ref?.canonicalKey || node?.canonicalKey || '').trim()
  if (canonical) return `k:${canonical}`
  return `t:${node?.kind || ''}:${String(node?.title || '').trim().toLowerCase()}`
}

function keyFor(kind, title, canonical) {
  const clean = String(canonical || '').trim()
  if (clean) return `k:${clean}`
  return `t:${kind || ''}:${String(title || '').trim().toLowerCase()}`
}

function fileStamp() {
  return Date.now()
}

/** A value the node actually carries, or null: `Number(null)` is 0, not "no value". */
function hasNumber(value) {
  return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value))
}

function nodeTitle(node) {
  return node?.title || node?.label || node?.name || node?.kind || 'Item'
}

function edgeColor(type) {
  return EDGE_TYPES.find((entry) => entry.id === type)?.color || '#8b9bb4'
}

function edgeLabel(type) {
  return EDGE_TYPES.find((entry) => entry.id === type)?.label || 'Related'
}

function SheetBackdrop({ label, onClose, children }) {
  return (
    <div className="mob-sheet-backdrop" role="presentation" onClick={onClose}>
      <div className="mob-sheet" role="dialog" aria-label={label} onClick={(event) => event.stopPropagation()}>
        {children}
      </div>
    </div>
  )
}

function AddEvidenceSheet({
  caseDoc, saved, records, onAddItem, onAddNote, onClose,
}) {
  const [source, setSource] = useState('records')
  const [query, setQuery] = useState('')
  const [focus, setFocus] = useState('everything')
  const [webQuery, setWebQuery] = useState('')
  const [webRows, setWebRows] = useState([])
  const [webBusy, setWebBusy] = useState(false)
  const [webError, setWebError] = useState('')
  const [note, setNote] = useState('')
  const [pending, setPending] = useState('')
  const [notice, setNotice] = useState('')

  const existing = useMemo(() => new Set((caseDoc?.nodes || []).map(nodeKey)), [caseDoc])
  const needle = query.trim().toLowerCase()
  const rows = records.filter((row) => {
    const kinds = FOCUS_KINDS[focus]
    if (kinds && !kinds.includes(row.kind)) return false
    if (!needle) return true
    return `${row.title} ${row.summary} ${row.source}`.toLowerCase().includes(needle)
  })

  async function addItem(item, key) {
    if (pending) return
    setPending(key)
    setNotice('')
    const result = await onAddItem(item)
    setPending('')
    if (!result?.ok) setNotice(result?.error || 'Could not add that item.')
    else if (result.duplicate) setNotice('That item is already in this case.')
  }

  async function addNoteText() {
    const text = note.trim()
    if (!text || pending) return
    setPending('note')
    setNotice('')
    const result = await onAddNote(text)
    setPending('')
    if (result?.ok) setNote('')
    else setNotice(result?.error || 'Could not save that note.')
  }

  async function runWebSearch() {
    const q = webQuery.trim()
    if (!q || webBusy) return
    setWebBusy(true)
    setWebError('')
    setWebRows([])
    const found = await searchWeb(q, { limit: 20 })
    setWebBusy(false)
    setWebRows(found.results || [])
    setWebError(found.error || '')
  }

  return (
    <SheetBackdrop label="Add evidence" onClose={onClose}>
      <div className="mob-sheet-head">
        <p className="mob-sheet-title">Add evidence</p>
        <button type="button" className="mob-case-link" onClick={onClose}>Done</button>
      </div>
      <div className="mob-chips mob-chips--wrap" role="tablist" aria-label="Evidence source">
        {[
          ['records', 'Records'],
          ['saved', 'Saved'],
          ['web', 'Web'],
          ['note', 'Note'],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={source === id}
            className={`mob-chip${source === id ? ' is-on' : ''}`}
            onClick={() => { setSource(id); setNotice('') }}
          >
            {label}
          </button>
        ))}
      </div>
      {notice ? <p className="mob-card-meta mob-case-flag">{notice}</p> : null}
      <div className="mob-sheet-scroll">
        {source === 'records' ? (
          <>
            <input
              type="search"
              className="mob-case-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search people, events, news"
              aria-label="Search records"
            />
            <div className="mob-chips mob-chips--wrap" role="tablist" aria-label="Record kind">
              {Object.keys(FOCUS_KINDS).map((id) => (
                <button
                  key={id}
                  type="button"
                  className={`mob-chip${focus === id ? ' is-on' : ''}`}
                  aria-pressed={focus === id}
                  onClick={() => setFocus(id)}
                >
                  {id === 'everything' ? 'All' : id.charAt(0).toUpperCase() + id.slice(1)}
                </button>
              ))}
            </div>
            {rows.length === 0 ? (
              <p className="mob-card-text">No records match. Try another search or kind.</p>
            ) : (
              <ul className="mob-case-evidence">
                {rows.slice(0, 120).map((row) => {
                  const key = keyFor(row.kind, row.title, row.canonicalKey || row.id)
                  const added = existing.has(key)
                  return (
                    <li key={row.id}>
                      <button
                        type="button"
                        className="mob-case-item-row"
                        disabled={added || pending === key}
                        onClick={() => addItem({
                          id: row.id,
                          type: row.kind,
                          kind: row.kind,
                          title: row.title,
                          summary: row.summary,
                          source: row.source,
                          url: row.url,
                          canonicalKey: row.canonicalKey || row.id,
                          sourceId: row.sourceId || row.id,
                          confidence: row.confidence,
                          tags: row.tags || [],
                          timestampMs: row.t,
                          lat: row.lat,
                          lon: row.lon,
                        }, key)}
                      >
                        <span className="mob-case-item-main">
                          <span className="mob-case-kind">{kindMeta(row.kind).label}</span>
                          <span className="mob-case-title">{row.title}</span>
                          {row.summary ? <span className="mob-case-note">{row.summary.slice(0, 110)}</span> : null}
                        </span>
                        <span className="mob-case-add">{added ? 'Added' : (pending === key ? 'Adding…' : 'Add')}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        ) : null}
        {source === 'saved' ? (
          saved.length === 0 ? (
            <p className="mob-card-text">Nothing is saved yet. Save a place, a pin or a story, then it appears here.</p>
          ) : (
            <ul className="mob-case-evidence">
              {saved.map((item) => {
                const kind = String(item?.payload?.kind || item?.type || 'saved')
                const key = keyFor(kind, item.title, item.id)
                const added = existing.has(key)
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      className="mob-case-item-row"
                      disabled={added || pending === key}
                      onClick={() => addItem({
                        id: item.id,
                        type: kind,
                        kind,
                        title: item.title || 'Saved item',
                        summary: item.summary || '',
                        source: 'Saved',
                        url: item?.payload?.url || item?.payload?.href || '',
                        canonicalKey: item.id,
                        sourceId: item.id,
                        tags: item.tags || [],
                        timestampMs: item.createdAtMs,
                        lat: item?.location?.lat ?? item?.lat ?? item?.payload?.lat,
                        lon: item?.location?.lon ?? item?.lon ?? item?.payload?.lon,
                      }, key)}
                    >
                      <span className="mob-case-item-main">
                        <span className="mob-case-kind">{savedKind(item)}</span>
                        <span className="mob-case-title">{item.title || 'Saved item'}</span>
                        {item.summary ? <span className="mob-case-note">{String(item.summary).slice(0, 110)}</span> : null}
                      </span>
                      <span className="mob-case-add">{added ? 'Added' : (pending === key ? 'Adding…' : 'Add')}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )
        ) : null}
        {source === 'web' ? (
          <>
            <form className="mob-case-search-row" onSubmit={(event) => { event.preventDefault(); runWebSearch() }}>
              <input
                type="search"
                className="mob-case-search"
                value={webQuery}
                onChange={(event) => setWebQuery(event.target.value)}
                placeholder="Search the open web"
                aria-label="Search the open web"
              />
              <button type="submit" className="mob-case-link" disabled={webBusy || !webQuery.trim()}>
                {webBusy ? 'Searching…' : 'Search'}
              </button>
            </form>
            {webError ? <p className="mob-card-meta mob-case-flag">{webError}</p> : null}
            {webBusy ? <p className="mob-card-text">Searching…</p> : null}
            {!webBusy && !webError && webRows.length === 0 ? (
              <p className="mob-card-text">Search the open web for what is not in the index yet.</p>
            ) : null}
            <ul className="mob-case-evidence">
              {webRows.map((hit) => {
                const key = keyFor('article', hit.title || hit.url, hit.url)
                const added = existing.has(key)
                return (
                  <li key={hit.url} className="mob-case-web-hit">
                    <span className="mob-case-item-main">
                      <span className="mob-case-title">{hit.title || hit.url}</span>
                      {hit.content ? <span className="mob-case-note">{hit.content.slice(0, 140)}</span> : null}
                      <span className="mob-case-meta">{hit.url}</span>
                      <span className="mob-case-item-actions">
                        <button
                          type="button"
                          className="mob-case-link"
                          disabled={added || pending === key}
                          onClick={() => addItem({
                            id: hit.url,
                            type: 'article',
                            kind: 'article',
                            title: hit.title || hit.url,
                            summary: hit.content || '',
                            source: 'Web search',
                            url: hit.url,
                            canonicalKey: hit.url,
                            sourceId: hit.url,
                            tags: ['web'],
                          }, key)}
                        >
                          {added ? 'Added' : (pending === key ? 'Adding…' : 'Add')}
                        </button>
                        <button type="button" className="mob-case-link" onClick={() => openExternal(hit.url)}>Open</button>
                      </span>
                    </span>
                  </li>
                )
              })}
            </ul>
          </>
        ) : null}
        {source === 'note' ? (
          <>
            <label className="mob-case-field">
              Note
              <textarea
                value={note}
                onChange={(event) => setNote(event.target.value)}
                rows={5}
                maxLength={500}
                placeholder="What did you learn or observe?"
              />
            </label>
            <button
              type="button"
              className="mob-action"
              disabled={pending === 'note' || !note.trim()}
              onClick={addNoteText}
            >
              {pending === 'note' ? 'Adding…' : 'Add note'}
            </button>
          </>
        ) : null}
      </div>
    </SheetBackdrop>
  )
}

function NodeSheet({ caseDoc, node, onClose, onLink, onRemove, onShowMap }) {
  const [armed, setArmed] = useState(false)
  const links = (caseDoc?.edges || []).filter((edge) => edge.from === node.id || edge.to === node.id)
  const hasLocation = hasNumber(node.lat) && hasNumber(node.lon)
  return (
    <SheetBackdrop label={node.title} onClose={onClose}>
      <p className="mob-card-kicker">{kindMeta(node.kind).label}</p>
      <p className="mob-sheet-title">{node.title}</p>
      {node.data?.summary && node.data.summary !== node.title ? <p className="mob-card-text">{node.data.summary}</p> : null}
      {node.note && node.note !== node.data?.summary && node.note !== node.title ? <p className="mob-card-text">{node.note}</p> : null}
      <p className="mob-card-meta">
        {[node.ref?.source, when(node.t), Number.isFinite(node.confidence) ? `${Math.round(node.confidence * 100)}% confidence` : '']
          .filter(Boolean).join(' · ')}
      </p>
      {node.tags?.length ? <p className="mob-card-meta">Tags: {node.tags.join(', ')}</p> : null}
      {links.length ? <p className="mob-card-meta">{links.length} link{links.length === 1 ? '' : 's'} in this case</p> : null}
      {node.ref?.url ? (
        <button type="button" className="mob-row" onClick={() => openExternal(node.ref.url)}>Open original</button>
      ) : null}
      {hasLocation ? (
        <button type="button" className="mob-row" onClick={onShowMap}>Show on map</button>
      ) : null}
      <button type="button" className="mob-row" onClick={() => onLink(node.id)}>Link to another item</button>
      <button
        type="button"
        className={`mob-row${armed ? ' mob-case-danger' : ''}`}
        onClick={() => {
          if (armed) onRemove(node.id)
          else setArmed(true)
        }}
      >
        {armed ? 'Remove this item and its links?' : 'Remove from case'}
      </button>
      <button type="button" className="mob-row mob-row--quiet" onClick={onClose}>Close</button>
    </SheetBackdrop>
  )
}

function LinkEditorSheet({ caseDoc, initial, onSave, onRemove, onClose }) {
  const nodes = caseDoc?.nodes || []
  const [fromId, setFromId] = useState(() => initial?.from || nodes[0]?.id || '')
  const [toId, setToId] = useState(() => {
    if (initial?.to) return initial.to
    const first = initial?.from || nodes[0]?.id || ''
    return nodes.find((node) => node.id !== first)?.id || ''
  })
  const [type, setType] = useState(initial?.type || 'related')
  const [direction, setDirection] = useState(initial?.direction || 'directed')
  const [confidence, setConfidence] = useState(Number.isFinite(Number(initial?.confidence)) ? Number(initial.confidence) : 0.6)
  const [note, setNote] = useState(initial?.note || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [armed, setArmed] = useState(false)

  async function save() {
    if (busy) return
    setError('')
    if (!fromId || !toId || fromId === toId) {
      setError('Choose two different items.')
      return
    }
    setBusy(true)
    const result = await onSave({
      edgeId: initial?.edgeId || null,
      from: fromId,
      to: toId,
      type,
      direction,
      confidence,
      note,
    })
    setBusy(false)
    if (!result?.ok) {
      setError(result?.error || 'Could not save that link.')
      return
    }
    onClose()
  }

  return (
    <SheetBackdrop label="Link editor" onClose={onClose}>
      <p className="mob-sheet-title">{initial?.edgeId ? 'Edit link' : 'New link'}</p>
      <label className="mob-case-field">
        First item
        <select value={fromId} onChange={(event) => setFromId(event.target.value)}>
          {nodes.map((node) => <option key={node.id} value={node.id}>{nodeTitle(node)}</option>)}
        </select>
      </label>
      <label className="mob-case-field">
        Second item
        <select value={toId} onChange={(event) => setToId(event.target.value)}>
          {nodes.map((node) => <option key={node.id} value={node.id}>{nodeTitle(node)}</option>)}
        </select>
      </label>
      <div className="mob-case-field">
        Relationship
        <div className="mob-chips mob-chips--wrap" role="group" aria-label="Relationship">
          {EDGE_TYPES.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={`mob-chip${type === entry.id ? ' is-on' : ''}`}
              aria-pressed={type === entry.id}
              onClick={() => setType(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </div>
      </div>
      <label className="mob-case-field">
        Direction
        <select value={direction} onChange={(event) => setDirection(event.target.value)}>
          <option value="directed">One way</option>
          <option value="undirected">Both ways</option>
        </select>
      </label>
      <label className="mob-case-field">
        Confidence: {Math.round(confidence * 100)}%
        <input
          type="range"
          min="0.1"
          max="1"
          step="0.05"
          value={confidence}
          onChange={(event) => setConfidence(Number(event.target.value))}
        />
      </label>
      <label className="mob-case-field">
        Note
        <textarea
          value={note}
          onChange={(event) => setNote(event.target.value)}
          rows={3}
          maxLength={300}
          placeholder="Why these two are linked"
        />
      </label>
      {error ? <p className="mob-card-meta mob-case-flag">{error}</p> : null}
      <button type="button" className="mob-action" disabled={busy} onClick={save}>
        {busy ? 'Saving…' : (initial?.edgeId ? 'Save link' : 'Add link')}
      </button>
      {initial?.edgeId ? (
        <button
          type="button"
          className={`mob-row${armed ? ' mob-case-danger' : ''}`}
          onClick={async () => {
            if (!armed) { setArmed(true); return }
            await onRemove(initial.edgeId)
            onClose()
          }}
        >
          {armed ? 'Remove this link?' : 'Remove link'}
        </button>
      ) : null}
      <button type="button" className="mob-row mob-row--quiet" onClick={onClose}>Cancel</button>
    </SheetBackdrop>
  )
}

function EditCaseSheet({ caseDoc, onSave, onClose }) {
  const [title, setTitle] = useState(caseDoc.title || '')
  const [summary, setSummary] = useState(caseDoc.description || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    const name = title.trim()
    if (!name || busy) return
    setBusy(true)
    setError('')
    const result = await onSave({ title: name, description: summary.trim() })
    setBusy(false)
    if (!result?.ok) {
      setError(result?.error || 'Could not save the case.')
      return
    }
    onClose()
  }

  return (
    <SheetBackdrop label="Edit case" onClose={onClose}>
      <p className="mob-sheet-title">Edit case</p>
      <label className="mob-case-field">
        Case name
        <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} />
      </label>
      <label className="mob-case-field">
        Description
        <textarea value={summary} onChange={(event) => setSummary(event.target.value)} rows={4} maxLength={600} />
      </label>
      {error ? <p className="mob-card-meta mob-case-flag">{error}</p> : null}
      <button type="button" className="mob-action" disabled={busy || !title.trim()} onClick={save}>
        {busy ? 'Saving…' : 'Save changes'}
      </button>
      <button type="button" className="mob-row mob-row--quiet" onClick={onClose}>Cancel</button>
    </SheetBackdrop>
  )
}

function ShareSheet({ url, visible, onPrivate, onClose, onShare, copied }) {
  return (
    <SheetBackdrop label="Read-only link" onClose={onClose}>
      <p className="mob-sheet-title">Read-only link</p>
      <p className="mob-card-text">Anyone with this link can read the case. They cannot change it.</p>
      <p className="mob-case-url">{url}</p>
      <button type="button" className="mob-action" onClick={() => onShare(url)}>Share link</button>
      <button type="button" className="mob-row" onClick={() => onShare(url, true)}>{copied ? 'Link copied' : 'Copy link'}</button>
      {visible ? (
        <button type="button" className="mob-row" onClick={() => { onPrivate(); onClose() }}>Make private</button>
      ) : null}
      <button type="button" className="mob-row mob-row--quiet" onClick={onClose}>Close</button>
    </SheetBackdrop>
  )
}

export default function MobileCases() {
  const { user, vault } = useSuperMapAccount()
  const owner = user?.uid || 'local'
  const [cases, setCases] = useState(() => localCases(owner))
  const [openId, setOpenId] = useState(() => takeOpenCaseRequest() || null)
  const [tab, setTab] = useState('evidence')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [armedDelete, setArmedDelete] = useState(false)
  const [evidenceQuery, setEvidenceQuery] = useState('')
  const [addOpen, setAddOpen] = useState(false)
  const [nodeId, setNodeId] = useState(null)
  const [linkDraft, setLinkDraft] = useState(null)
  const [editOpen, setEditOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [shareLinkUrl, setShareLinkUrl] = useState('')
  const [shareCopied, setShareCopied] = useState(false)
  const [reportDraft, setReportDraft] = useState(null)
  const [reportStatus, setReportStatus] = useState('')
  const [webIndex, setWebIndex] = useState(0)
  const [tourOpen, setTourOpen] = useState(false)

  useEffect(() => subscribeCases(owner, setCases), [owner])

  useEffect(() => {
    setDiscoveryVault(vault || readLocalVault(), user?.uid || null)
    let stop = null
    try { stop = startDiscoverySources() } catch { stop = null }
    const bump = () => setWebIndex((n) => n + 1)
    const timer = setTimeout(bump, 0)
    window.addEventListener('supermap:discovery-changed', bump)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('supermap:discovery-changed', bump)
      stop?.()
    }
  }, [vault, user?.uid])

  const records = useMemo(() => {
    try {
      return getDiscoveryIndex({ userUid: user?.uid || null, force: webIndex > 0 }).records || []
    } catch {
      return []
    }
  }, [user?.uid, webIndex])

  const open = cases.find((row) => row.id === openId) || null
  const nodes = Array.isArray(open?.nodes) ? open.nodes : []
  const edges = Array.isArray(open?.edges) ? open.edges : []
  const saved = savedItems(vault)
  const hasSheet = addOpen || Boolean(nodeId) || Boolean(linkDraft) || editOpen || shareOpen

  function closeAllSheets() {
    setAddOpen(false)
    setNodeId(null)
    setLinkDraft(null)
    setEditOpen(false)
    setShareOpen(false)
  }
  useSheetBack(hasSheet, closeAllSheets)

  const reportSummary = reportDraft ?? (open?.report?.body || '')

  function closeCase() {
    setOpenId(null)
    closeAllSheets()
    setTab('evidence')
    setEvidenceQuery('')
    setArmedDelete(false)
    setStatus('')
    setReportStatus('')
    setReportDraft(null)
  }

  const openCase = useCallback((id) => {
    setOpenId(id)
    setTab('evidence')
    setEvidenceQuery('')
    setArmedDelete(false)
    setStatus('')
    setReportStatus('')
    setReportDraft(null)
  }, [])

  // A case made from the mode header opens here, whichever tab it was made on.
  useEffect(() => {
    const onOpen = (event) => {
      const id = takeOpenCaseRequest() || event?.detail?.caseId || null
      if (id) openCase(id)
    }
    window.addEventListener('supermap:open-case', onOpen)
    return () => window.removeEventListener('supermap:open-case', onOpen)
  }, [openCase])

  async function saveCase(next) {
    setBusy(true)
    setStatus('')
    const result = await persistCase(next)
    setBusy(false)
    if (!result.ok) {
      const message = result.error || 'Could not save the case.'
      setStatus(message)
      return { ok: false, error: message }
    }
    setCases((rows) => rows.map((row) => (row.id === next.id ? { ...next, updatedAtMs: Date.now() } : row)))
    return { ok: true }
  }

  async function addItem(rawItem) {
    if (!open) return { ok: false, error: 'No case is open.' }
    const node = nodeFromItem(rawItem)
    const key = nodeKey(node)
    if (nodes.some((row) => nodeKey(row) === key)) return { ok: true, duplicate: true }
    if (nodes.length >= CASE_LIMITS.nodes) {
      return { ok: false, error: `A case holds ${CASE_LIMITS.nodes} items.` }
    }
    return saveCase({ ...open, nodes: [...nodes, node] })
  }

  async function addNote(text) {
    if (!open) return { ok: false, error: 'No case is open.' }
    const clean = String(text || '').trim().slice(0, 500)
    if (!clean) return { ok: false, error: 'Type a note first.' }
    if (nodes.length >= CASE_LIMITS.nodes) {
      return { ok: false, error: `A case holds ${CASE_LIMITS.nodes} items.` }
    }
    const node = nodeOf({
      kind: 'text',
      title: clean.slice(0, 80),
      note: clean,
      data: { summary: clean.slice(0, 300) },
    })
    return saveCase({ ...open, nodes: [...nodes, node] })
  }

  async function saveEdge(draft) {
    if (!open) return { ok: false, error: 'No case is open.' }
    if (!nodes.some((node) => node.id === draft.from) || !nodes.some((node) => node.id === draft.to) || draft.from === draft.to) {
      return { ok: false, error: 'Choose two different items.' }
    }
    if (draft.edgeId) {
      const current = edges.find((edge) => edge.id === draft.edgeId)
      if (!current) return { ok: false, error: 'That link is gone.' }
      const next = {
        ...current,
        type: draft.type,
        direction: draft.direction === 'undirected' ? 'undirected' : 'directed',
        confidence: Math.min(1, Math.max(0, Number(draft.confidence) || 0.6)),
        note: String(draft.note || '').slice(0, 300),
      }
      return saveCase({ ...open, edges: edges.map((edge) => (edge.id === next.id ? next : edge)) })
    }
    if (edges.length >= CASE_LIMITS.edges) {
      return { ok: false, error: `A case holds ${CASE_LIMITS.edges} links.` }
    }
    if (edges.some((edge) => edge.from === draft.from && edge.to === draft.to && edge.type === draft.type)) {
      return { ok: false, error: 'That link already exists.' }
    }
    const edge = edgeOf({
      from: draft.from,
      to: draft.to,
      type: draft.type,
      direction: draft.direction === 'undirected' ? 'undirected' : 'directed',
      confidence: draft.confidence,
      note: draft.note,
    })
    return saveCase({ ...open, edges: [...edges, edge] })
  }

  async function removeEdge(edgeId) {
    if (!open) return { ok: false }
    return saveCase({ ...open, edges: edges.filter((edge) => edge.id !== edgeId) })
  }

  async function removeNode(id) {
    if (!open) return
    await saveCase({
      ...open,
      nodes: nodes.filter((node) => node.id !== id),
      edges: edges.filter((edge) => edge.from !== id && edge.to !== id),
    })
    setNodeId(null)
  }

  async function openShare() {
    if (!open) return
    setBusy(true)
    const result = await setVisibility(open, true)
    setBusy(false)
    if (!result.ok) {
      setStatus(result.error || 'Could not create the link.')
      return
    }
    const next = result.caseDoc || { ...open, visibility: 'link' }
    setCases((rows) => rows.map((row) => (row.id === open.id ? { ...row, ...next } : row)))
    setShareLinkUrl(shareUrl(open.id))
    setShareCopied(false)
    setShareOpen(true)
  }

  async function makePrivate() {
    if (!open) return
    const result = await setVisibility(open, false)
    if (!result.ok) {
      setStatus(result.error || 'Could not make the case private.')
      return
    }
    const next = result.caseDoc || { ...open, visibility: 'private' }
    setCases((rows) => rows.map((row) => (row.id === open.id ? { ...row, ...next } : row)))
    setShareLinkUrl('')
  }

  async function handleShareLink(url, copyOnly = false) {
    if (!url) return
    if (copyOnly) {
      try {
        await navigator.clipboard?.writeText(url)
        setShareCopied(true)
      } catch { setStatus('Could not copy the link.') }
      return
    }
    const ok = await shareLink({ title: 'Good Palantir case', text: 'A read-only case link', url })
    if (!ok) {
      try {
        await navigator.clipboard?.writeText(url)
        setShareCopied(true)
      } catch { setStatus('Could not share the link.') }
    }
  }

  async function deleteCase() {
    if (!open) return
    const result = await removeCase(open)
    closeCase()
    if (result && result.ok === false) setStatus(result.error || 'The local copy was removed; the server copy could not be.')
  }

  async function saveReportSummary() {
    if (!open) return
    const result = await saveCase({
      ...open,
      report: { ...(open.report || {}), body: reportSummary.slice(0, 12000) },
    })
    if (result.ok) setReportDraft(null)
    setReportStatus(result.ok ? 'Summary saved' : (result.error || 'Could not save the summary.'))
  }

  const markdown = open ? caseMarkdown({ ...open, report: { ...(open.report || {}), body: reportSummary } }) : ''

  async function shareReport() {
    if (!open) return
    const stamp = fileStamp()
    const clean = String(open.title || 'case').replace(/[^\w.-]+/g, '_')
    await saveFile(`${clean}-${stamp}.md`, markdown, 'text/markdown')
  }

  async function copyReport() {
    try {
      await navigator.clipboard?.writeText(markdown)
      setReportStatus('Markdown copied')
    } catch {
      setReportStatus('Could not copy the Markdown.')
    }
  }

  const tourSheet = tourOpen
    ? <MobileTourSheet tour="case" onClose={() => setTourOpen(false)} />
    : null

  if (open) {
    const byId = new Map(nodes.map((node) => [node.id, node]))
    const needle = evidenceQuery.trim().toLowerCase()
    const evidenceRows = [...nodes].reverse().filter((node) => {
      if (!needle) return true
      return `${nodeTitle(node)} ${node.note || ''} ${node.data?.summary || ''} ${node.ref?.source || ''}`.toLowerCase().includes(needle)
    })
    const dated = nodes.filter((node) => hasNumber(node.t) && Number(node.t) > 0).sort((a, b) => Number(a.t) - Number(b.t))
    const undated = nodes.filter((node) => !hasNumber(node.t) || Number(node.t) <= 0)
    const byYear = new Map()
    for (const node of dated) {
      const year = new Date(Number(node.t)).getFullYear()
      if (!byYear.has(year)) byYear.set(year, [])
      byYear.get(year).push(node)
    }
    const selectedNode = nodeId ? nodes.find((node) => node.id === nodeId) : null
    const anyLocated = nodes.some((node) => hasNumber(node.lat) && hasNumber(node.lon))

    return (
      <div className="mob-stack mob-case-console">
        <button
          type="button"
          className="mob-row mob-row--quiet"
          onClick={closeCase}
        >
          ‹ All cases
        </button>

        <section className="mob-card">
          <div className="mob-case-head">
            <div>
              <p className="mob-card-kicker">Case</p>
              <h2 className="mob-card-title">{open.title || 'Untitled case'}</h2>
              {open.description ? <p className="mob-card-text">{open.description}</p> : null}
              <p className="mob-card-meta">
                {nodes.length} item{nodes.length === 1 ? '' : 's'} · {edges.length} link{edges.length === 1 ? '' : 's'}
                {open.updatedAtMs ? ` · ${ago(open.updatedAtMs)}` : ''}
              </p>
            </div>
          </div>
          <div className="mob-case-actions">
            <button type="button" className="mob-action" onClick={() => setAddOpen(true)}>Add evidence</button>
            <button type="button" className="mob-secondary" onClick={() => setEditOpen(true)}>Edit</button>
            <button type="button" className="mob-secondary" disabled={busy} onClick={openShare}>Share link</button>
            <button
              type="button"
              className={`mob-secondary${armedDelete ? ' mob-case-danger' : ''}`}
              onClick={() => {
                if (armedDelete) deleteCase()
                else setArmedDelete(true)
              }}
            >
              {armedDelete ? 'Delete this case?' : 'Delete'}
            </button>
          </div>
          {status ? <p className="mob-card-meta mob-case-flag">{status}</p> : null}
        </section>

        <div className="mob-chips mob-chips--wrap" role="tablist" aria-label="Case views">
          {TABS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={tab === entry.id}
              className={`mob-chip${tab === entry.id ? ' is-on' : ''}`}
              onClick={() => setTab(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </div>

        {tab === 'evidence' ? (
          <section className="mob-card">
            {nodes.length === 0 ? (
              <p className="mob-card-text">No evidence yet. Add a record from the index, something you saved, a web result or a note.</p>
            ) : (
              <>
                {nodes.length > 6 ? (
                  <input
                    type="search"
                    className="mob-case-search"
                    value={evidenceQuery}
                    onChange={(event) => setEvidenceQuery(event.target.value)}
                    placeholder="Search this case"
                    aria-label="Search this case"
                  />
                ) : null}
                {anyLocated ? (
                  <button type="button" className="mob-row" onClick={() => setTab('map')}>Show the case on the map</button>
                ) : null}
                {evidenceRows.length === 0 ? (
                  <p className="mob-card-text">No items match that search.</p>
                ) : (
                  <ul className="mob-case-evidence">
                    {evidenceRows.map((node) => {
                      const linkCount = edges.filter((edge) => edge.from === node.id || edge.to === node.id).length
                      const title = nodeTitle(node)
                      const detail = String(node.note || node.data?.summary || '')
                      return (
                        <li key={node.id}>
                          <button
                            type="button"
                            className="mob-case-item-row"
                            onClick={() => setNodeId(node.id)}
                          >
                            <span className="mob-case-item-main">
                              <span className="mob-case-kind">{kindMeta(node.kind).label}{linkCount ? ` · ${linkCount} link${linkCount === 1 ? '' : 's'}` : ''}</span>
                              <span className="mob-case-title">{title}</span>
                              {detail && detail !== title ? (
                                <span className="mob-case-note">{detail.slice(0, 120)}</span>
                              ) : null}
                              <span className="mob-case-meta">
                                {[node.ref?.source, when(node.t)].filter(Boolean).join(' · ')}
                              </span>
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </>
            )}
            <button type="button" className="mob-action" onClick={() => setAddOpen(true)}>Add evidence</button>
          </section>
        ) : null}

        {tab === 'links' ? (
          <section className="mob-card">
            {nodes.length < 2 ? (
              <p className="mob-card-text">Add at least two items before linking them.</p>
            ) : null}
            {edges.length === 0 ? (
              <p className="mob-card-text">No links yet. Link two items to show what supports or contradicts what.</p>
            ) : (
              <ul className="mob-case-evidence">
                {edges.map((edge) => (
                  <li key={edge.id}>
                    <button
                      type="button"
                      className="mob-case-item-row"
                      onClick={() => setLinkDraft({ edgeId: edge.id, from: edge.from, to: edge.to, type: edge.type, direction: edge.direction, confidence: edge.confidence, note: edge.note })}
                    >
                      <span className="mob-case-item-main">
                        <span className="mob-case-title">
                          {nodeTitle(byId.get(edge.from))} → {nodeTitle(byId.get(edge.to))}
                        </span>
                        <span className="mob-case-meta">
                          <span style={{ color: edgeColor(edge.type), fontWeight: 700 }}>{edgeLabel(edge.type)}</span>
                          {' · '}{Math.round((Number(edge.confidence) || 0) * 100)}%
                          {edge.direction === 'undirected' ? ' · both ways' : ''}
                        </span>
                        {edge.note ? <span className="mob-case-note">{edge.note}</span> : null}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <button
              type="button"
              className="mob-action"
              disabled={nodes.length < 2}
              onClick={() => setLinkDraft({ edgeId: null, from: '', to: '', type: 'related', direction: 'directed', confidence: 0.6, note: '' })}
            >
              Add link
            </button>
          </section>
        ) : null}

        {tab === 'timeline' ? (
          <section className="mob-card">
            {dated.length === 0 ? (
              <p className="mob-card-text">None of these items carry a date.</p>
            ) : null}
            {[...byYear.keys()].sort((a, b) => a - b).map((year) => (
              <div key={year} className="mob-case-timeline-group">
                <h3 className="mob-case-year">{year}</h3>
                <ul className="mob-case-evidence">
                  {(byYear.get(year) || []).map((node) => (
                    <li key={node.id}>
                      <button type="button" className="mob-case-item-row" onClick={() => setNodeId(node.id)}>
                        <span className="mob-case-item-main">
                          <span className="mob-case-kind">{when(node.t)}</span>
                          <span className="mob-case-title">{nodeTitle(node)}</span>
                          <span className="mob-case-meta">{kindMeta(node.kind).label}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {undated.length ? (
              <div className="mob-case-timeline-group">
                <h3 className="mob-case-year">No date</h3>
                <ul className="mob-case-evidence">
                  {undated.map((node) => (
                    <li key={node.id}>
                      <button type="button" className="mob-case-item-row" onClick={() => setNodeId(node.id)}>
                        <span className="mob-case-item-main">
                          <span className="mob-case-title">{nodeTitle(node)}</span>
                          <span className="mob-case-meta">{kindMeta(node.kind).label}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>
        ) : null}

        {tab === 'map' ? (
          <section className="mob-card">
            {anyLocated ? (
              <div className="batman-mode mob-case-map">
                <CaseMap
                  caseDoc={open}
                  selectedId={nodeId || null}
                  onSelect={(id) => setNodeId(id)}
                  onMove={(next) => {
                    saveCase({ ...open, map: { ...(open.map || {}), ...next } })
                  }}
                />
              </div>
            ) : (
              <p className="mob-card-text">No item in this case has coordinates yet.</p>
            )}
          </section>
        ) : null}

        {tab === 'analysis' ? (
          <section className="mob-card">
            <div className="batman-mode mob-case-ai">
              <AiPanel
                caseDoc={open}
                selectedId={null}
                defaultScope="all"
                onSaveNote={(note) => {
                  saveCase({ ...open, aiNotes: [...(open.aiNotes || []), note].slice(-20) })
                }}
              />
            </div>
            <p className="mob-card-meta">ThielBot reads up to 40 items in one read. The case is saved when the answer arrives.</p>
          </section>
        ) : null}

        {tab === 'report' ? (
          <section className="mob-card">
            <label className="mob-case-field">
              Summary
              <textarea
                value={reportSummary}
                onChange={(event) => { setReportDraft(event.target.value); setReportStatus('') }}
                rows={5}
                maxLength={12000}
                placeholder="What the case shows"
              />
            </label>
            {reportSummary !== (open.report?.body || '') ? (
              <button type="button" className="mob-action" disabled={busy} onClick={saveReportSummary}>Save summary</button>
            ) : null}
            {reportStatus ? <p className="mob-card-meta">{reportStatus}</p> : null}
            <p className="mob-card-kicker">Report preview</p>
            <pre className="mob-case-report-preview">{markdown.slice(0, 2400)}</pre>
            <button type="button" className="mob-action" onClick={shareReport}>Share report</button>
            <button type="button" className="mob-row" onClick={copyReport}>Copy Markdown</button>
          </section>
        ) : null}

        {addOpen ? (
          <AddEvidenceSheet
            caseDoc={open}
            saved={saved}
            records={records}
            onAddItem={addItem}
            onAddNote={addNote}
            onClose={() => setAddOpen(false)}
          />
        ) : null}
        {selectedNode ? (
          <NodeSheet
            caseDoc={open}
            node={selectedNode}
            onClose={() => setNodeId(null)}
            onLink={(id) => {
              setNodeId(null)
              setLinkDraft({ edgeId: null, from: id, to: '', type: 'related', direction: 'directed', confidence: 0.6, note: '' })
            }}
            onRemove={removeNode}
            onShowMap={() => { setNodeId(null); setTab('map') }}
          />
        ) : null}
        {linkDraft ? (
          <LinkEditorSheet
            caseDoc={open}
            initial={linkDraft}
            onSave={saveEdge}
            onRemove={removeEdge}
            onClose={() => setLinkDraft(null)}
          />
        ) : null}
        {editOpen ? (
          <EditCaseSheet
            caseDoc={open}
            onSave={async ({ title, description }) => saveCase({ ...open, title, description })}
            onClose={() => setEditOpen(false)}
          />
        ) : null}
        {shareOpen ? (
          <ShareSheet
            url={shareLinkUrl}
            visible={open.visibility === 'link'}
            onPrivate={makePrivate}
            onClose={() => setShareOpen(false)}
            onShare={handleShareLink}
            copied={shareCopied}
          />
        ) : null}
        {tourSheet}
      </div>
    )
  }

  return (
    <div className="mob-stack">
      <button type="button" className="mob-row mob-row--quiet" onClick={() => setTourOpen(true)}>
        How it works
      </button>
      {cases.length ? (
        <ul className="mob-list mob-list--cards">
          {cases.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                className="mob-row"
                onClick={() => openCase(row.id)}
              >
                <span className="mob-row-title">{row.title || 'Untitled case'}</span>
                <span className="mob-row-meta">
                  {(row.nodes || []).length} item{(row.nodes || []).length === 1 ? '' : 's'}
                  {' · '}{(row.edges || []).length} link{(row.edges || []).length === 1 ? '' : 's'}
                  {row.updatedAtMs ? ` · ${ago(row.updatedAtMs)}` : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <section className="mob-card">
          <p className="mob-card-kicker">Cases</p>
          <p className="mob-card-text">
            Start a case, then add records, saved items, web results and notes. Link what relates,
            ask ThielBot to read it, and write a report you can share.
          </p>
        </section>
      )}
      {tourSheet}
    </div>
  )
}
