/**
 * "Add to case" from anywhere.
 *
 * Every surface dispatches `supermap:add-to-case` with an item; this host owns the
 * modal that picks the case, so no surface has to know how cases are stored.
 */
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSuperMapAccount } from '../accounts/SuperMapAccounts'
import { createCase, fetchCase, persistCase, readDraft, saveDraft, subscribeCases } from './caseStore'
import { cleanItemForNode, nodeFromItem, NODE_KINDS } from './caseModel'
import KindIcon from './kindIcons'
import './batman.css'

function itemList(item) {
  return Array.isArray(item) ? item : [item]
}

export default function CasePickerHost() {
  const { user } = useSuperMapAccount()
  const [item, setItem] = useState(null)
  const [cases, setCases] = useState([])
  const [draft, setDraft] = useState(() => readDraft())
  const [title, setTitle] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const onAdd = (event) => {
      const next = event.detail?.item || null
      if (!next) return
      setItem(next)
      setStatus('')
      setDraft(readDraft())
      const nextItems = itemList(next)
      setTitle(String(nextItems.length > 1 ? `${nextItems.length} findings` : (nextItems[0]?.title || nextItems[0]?.name || '')).slice(0, 80))
    }
    window.addEventListener('supermap:add-to-case', onAdd)
    return () => window.removeEventListener('supermap:add-to-case', onAdd)
  }, [])

  useEffect(() => {
    if (!item) return undefined
    return subscribeCases(user?.uid || 'local', setCases)
  }, [item, user?.uid])

  if (!item) return null

  const ownerUid = user?.uid || 'local'
  const items = itemList(item)
  const first = items[0]
  const kind = NODE_KINDS.find((entry) => entry.id === cleanItemForNode(first).kind) || NODE_KINDS[5]

  async function appendTo(caseDoc) {
    setBusy(true)
    setStatus('')
    const items = itemList(item)
    const existing = new Set((caseDoc.nodes || []).map((node) => `${node.kind}:${node.title}`))
    const newNodes = []
    for (const entry of items) {
      const node = nodeFromItem(entry)
      const key = `${node.kind}:${node.title}`
      if (existing.has(key)) continue
      existing.add(key)
      newNodes.push(node)
    }
    if (!newNodes.length) {
      setBusy(false)
      setStatus('Those items are already in this case.')
      return
    }
    const result = await persistCase({
      ...caseDoc,
      nodes: [...(caseDoc.nodes || []), ...newNodes],
    })
    setBusy(false)
    if (!result.ok) {
      setStatus(result.error || 'Could not save the case.')
      return
    }
    setItem(null)
  }

  /**
   * The draft on Investigate is a case that has no name yet, so an item goes
   * there first when one is open: filing it elsewhere would leave the draft
   * behind with no sign that the finding went somewhere else.
   */
  async function appendToDraft() {
    const current = readDraft()
    if (!current) {
      setStatus('There is no draft in progress.')
      return
    }
    setBusy(true)
    const existing = new Set((current.nodes || []).map((node) => `${node.kind}:${node.title}`))
    const newNodes = []
    for (const entry of itemList(item)) {
      const node = nodeFromItem(entry)
      const key = `${node.kind}:${node.title}`
      if (existing.has(key)) continue
      existing.add(key)
      newNodes.push(node)
    }
    if (!newNodes.length) {
      setBusy(false)
      setStatus('Those items are already in the draft.')
      return
    }
    saveDraft({ ...current, nodes: [...(current.nodes || []), ...newNodes] })
    setBusy(false)
    setItem(null)
  }

  async function pick(caseId) {
    setBusy(true)
    setStatus('')
    const caseDoc = await fetchCase(caseId)
    setBusy(false)
    if (!caseDoc) {
      setStatus('That case could not be opened.')
      return
    }
    await appendTo(caseDoc)
  }

  async function createAndAppend() {
    setBusy(true)
    setStatus('')
    const created = await createCase({ ownerUid, title: title.trim() || 'Untitled case' })
    setBusy(false)
    if (!created.ok) {
      setStatus(created.error || 'Could not create the case.')
      return
    }
    await appendTo(created.caseDoc)
  }

  const close = () => {
    if (busy) return
    setItem(null)
    setStatus('')
  }

  return createPortal(
    <div className="batman-modal-scrim" role="presentation" onPointerDown={(event) => { if (event.target === event.currentTarget) close() }}>
      <div className="batman-modal" role="dialog" aria-modal="true" aria-label="Add to a case">
        <header className="batman-modal-head">
          <h3>Add to a case</h3>
          <button type="button" className="batman-btn batman-btn-ghost" onClick={close} disabled={busy}>Close</button>
        </header>
        <p className="batman-modal-item">
          <span aria-hidden><KindIcon name={kind.icon} /></span>{' '}
          {items.length > 1
            ? `${items.length} findings selected`
            : String(first.title || first.name || 'Untitled').slice(0, 120)}
        </p>

        {draft ? (
          <button type="button" className="batman-draft-pick" onClick={appendToDraft} disabled={busy}>
            <strong>The investigation in progress</strong>
            <em>
              {draft.title || 'Not saved yet'} · {(draft.nodes || []).length} item
              {(draft.nodes || []).length === 1 ? '' : 's'}
            </em>
          </button>
        ) : null}

        <form
          className="batman-new-case"
          onSubmit={(event) => {
            event.preventDefault()
            if (!busy) createAndAppend()
          }}
        >
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="New case name"
            aria-label="New case name"
          />
          <button type="submit" className="batman-btn" disabled={busy || !title.trim()}>
            {busy ? 'Saving…' : 'New case'}
          </button>
        </form>

        {cases.length ? (
          <ul className="batman-case-pick">
            {cases.slice(0, 12).map((caseDoc) => (
              <li key={caseDoc.id}>
                <button type="button" onClick={() => pick(caseDoc.id)} disabled={busy}>
                  <strong>{caseDoc.title || 'Untitled case'}</strong>
                  <em>{(caseDoc.nodes || []).length} items · {caseDoc.visibility === 'link' ? 'share link on' : 'private'}</em>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="batman-hint">No cases yet — name one above and this item becomes its first piece of evidence.</p>
        )}

        {status ? <p className="batman-error">{status}</p> : null}
      </div>
    </div>,
    document.body,
  )
}
