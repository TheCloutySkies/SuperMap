/**
 * Cases on a phone: the list, the case as a readable page, and the two edits a
 * phone can make — add a saved item, remove one. The board, the timeline and the
 * report stay on the desktop.
 */
import { useEffect, useState } from 'react'
import { localCases, persistCase, subscribeCases } from '../features/batman/caseStore'
import { nodeFromItem } from '../features/batman/caseModel'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import { useSheetBack } from '../lib/sheetBack'
import MobileTourSheet from './MobileTourSheet'

const SAVED_KINDS = {
  place: 'Place',
  article: 'Story',
  link: 'Link',
  map: 'Map item',
  event: 'Event',
}

function ago(ms) {
  if (!ms) return ''
  const minutes = Math.round((Date.now() - ms) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  return `${Math.round(minutes / 60)}h ago`
}

function nodeTitle(node) {
  return node?.title || node?.label || node?.name || node?.kind || 'Item'
}

/** What the phone can add: saved places, pins and links, not folders or lists. */
function savedItems(vault) {
  return (vault || []).filter((item) => {
    const kind = String(item?.payload?.kind || '').toLowerCase()
    return kind !== 'pin-list' && kind !== 'vault-folder'
  })
}

function savedKind(item) {
  const kind = String(item?.payload?.kind || item?.type || '').toLowerCase()
  if (kind === 'map-pin' || kind === 'shape') return 'Pin'
  return SAVED_KINDS[kind] || 'Saved item'
}

export default function MobileCases() {
  const { user, vault } = useSuperMapAccount()
  const [cases, setCases] = useState(() => localCases(user?.uid || null))
  const [openId, setOpenId] = useState(null)
  const [picking, setPicking] = useState(false)
  const { close: closePicking } = useSheetBack(picking, () => setPicking(false))
  const [armedId, setArmedId] = useState(null)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [tourOpen, setTourOpen] = useState(false)

  useEffect(() => subscribeCases(user?.uid || 'local', setCases), [user?.uid])

  const open = cases.find((row) => row.id === openId) || null
  const nodes = Array.isArray(open?.nodes) ? open.nodes : []
  const saved = savedItems(vault)

  async function save(next) {
    setBusy(true)
    setStatus('')
    const result = await persistCase(next)
    setBusy(false)
    if (!result.ok) {
      setStatus(result.error || 'Could not save the case.')
      return false
    }
    setCases((rows) => rows.map((row) => (row.id === next.id ? { ...next, updatedAtMs: Date.now() } : row)))
    return true
  }

  async function addSavedItem(item) {
    if (!open) return
    const node = nodeFromItem({
      ...item,
      type: item?.payload?.kind || item?.type,
      lat: item?.location?.lat,
      lon: item?.location?.lon,
      url: item?.payload?.url,
      timestampMs: item?.createdAtMs,
    })
    const done = await save({ ...open, nodes: [...nodes, node] })
    if (done) closePicking()
  }

  async function removeNode(nodeId) {
    if (!open) return
    const done = await save({ ...open, nodes: nodes.filter((node) => node.id !== nodeId) })
    if (done) setArmedId(null)
  }

  function closeCase() {
    setOpenId(null)
    closePicking()
    setArmedId(null)
    setStatus('')
  }

  const tourSheet = tourOpen
    ? <MobileTourSheet tour="case" onClose={() => setTourOpen(false)} />
    : null

  if (open) {
    return (
      <div className="mob-stack">
        <button type="button" className="mob-row mob-row--quiet" onClick={closeCase}>‹ All cases</button>

        <section className="mob-card">
          <p className="mob-card-kicker">Case</p>
          <h2 className="mob-card-title">{open.title || 'Untitled case'}</h2>
          <p className="mob-card-meta">
            {nodes.length} item{nodes.length === 1 ? '' : 's'}{open.updatedAtMs ? ` · ${ago(open.updatedAtMs)}` : ''}
          </p>

          {nodes.length ? (
            <ul className="mob-case-items">
              {nodes.map((node, index) => (
                <li key={node.id || index} className="mob-case-item">
                  <span className="mob-case-title">{nodeTitle(node)}</span>
                  <button
                    type="button"
                    className={`mob-case-remove${armedId === node.id ? ' is-armed' : ''}`}
                    disabled={busy}
                    onClick={() => (armedId === node.id ? removeNode(node.id) : setArmedId(node.id))}
                  >
                    {armedId === node.id ? 'Remove?' : 'Remove'}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mob-card-text">Nothing in this case yet. Add what you saved on the map or in GPN, or a record from Batman Mode Overview.</p>
          )}

          <button
            type="button"
            className="mob-action"
            disabled={busy}
            onClick={() => { setStatus(''); setPicking(true) }}
          >
            Add items
          </button>
          {status ? <p className="mob-card-meta">{status}</p> : null}
          <p className="mob-card-meta">The board, the timeline and the report read best on the desktop.</p>
        </section>

        <button type="button" className="mob-row mob-row--quiet" onClick={() => setTourOpen(true)}>
          How it works
        </button>

        {picking ? (
          <div className="mob-sheet-backdrop" role="presentation" onClick={closePicking}>
            <div className="mob-sheet" role="dialog" aria-label="Add items to the case" onClick={(event) => event.stopPropagation()}>
              <p className="mob-sheet-title">Add from what you saved</p>
              {saved.length ? (
                <div className="mob-sheet-list">
                  {saved.slice(0, 40).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="mob-row"
                      disabled={busy}
                      onClick={() => addSavedItem(item)}
                    >
                      <span className="mob-row-title">{item.title || 'Saved item'}</span>
                      <span className="mob-row-meta">
                        {savedKind(item)}{item.summary ? ` · ${String(item.summary).slice(0, 80)}` : ''}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="mob-card-text">
                  Nothing saved yet. Save a place, a pin or a story from the map or GPN, then it appears here.
                </p>
              )}
              <button type="button" className="mob-row mob-row--quiet" onClick={closePicking}>Close</button>
            </div>
          </div>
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
              <button type="button" className="mob-row" onClick={() => setOpenId(row.id)}>
                <span className="mob-row-title">{row.title || 'Untitled case'}</span>
                <span className="mob-row-meta">{(row.nodes || []).length} items{row.updatedAtMs ? ` · ${ago(row.updatedAtMs)}` : ''}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <section className="mob-card">
          <p className="mob-card-kicker">Cases</p>
          <p className="mob-card-text">
            No cases yet. A story, a pin or a saved place can be added to a case from its ⋯ menu, or a
            record from Batman Mode Overview, and it appears here.
          </p>
        </section>
      )}
      {tourSheet}
    </div>
  )
}
