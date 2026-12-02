/**
 * An OpenOSINT lookup for a target that is not in a case yet.
 *
 * Same contract as the case's enrichment tab: a private `scan_requests` row,
 * then the Actions worker's private `enrichment/{id}` answer. Results are
 * reviewed here first and sent to a case with the ordinary Add to case modal.
 */
import { useEffect, useState } from 'react'
import { ExternalLink, Globe2, Plus } from 'lucide-react'
import { collection, doc, getDoc, limit, onSnapshot, query, setDoc, where } from 'firebase/firestore'
import { getAccountsFirebase } from '../../accounts/firebaseClient'
import { requestAddToCase } from '../caseStore'

const TYPES = [
  { id: 'domain', label: 'Domain' },
  { id: 'ip', label: 'IP address' },
  { id: 'company', label: 'Company' },
]

const STATUS_TEXT = {
  pending: 'queued',
  running: 'looking up',
  done: 'ready',
  error: 'failed',
}

function db() {
  return getAccountsFirebase()?.db || null
}

function toCaseItem(row, target) {
  return {
    title: row.title,
    type: row.kind || 'text',
    kind: row.kind || 'text',
    summary: row.data?.key ? `${row.data.command || 'lookup'} · ${row.data.key}` : 'OpenOSINT lookup',
    source: row.source || 'OpenOSINT',
    url: row.ref?.url || null,
    id: row.id,
    canonicalKey: `openosint:${target}:${row.kind}:${row.title}`,
    confidence: row.confidence ?? 0.5,
  }
}

export default function OpenOsintLookup({ ownerUid }) {
  const [target, setTarget] = useState('')
  const [targetType, setTargetType] = useState('domain')
  const [requests, setRequests] = useState([])
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [openId, setOpenId] = useState(null)
  const [results, setResults] = useState({})

  useEffect(() => {
    const firestore = db()
    if (!firestore || !ownerUid) return undefined
    const q = query(
      collection(firestore, 'scan_requests'),
      where('ownerUid', '==', ownerUid),
      limit(30),
    )
    return onSnapshot(q, (snap) => {
      const rows = snap.docs
        .map((row) => ({ id: row.id, ...row.data() }))
        .filter((row) => row.provider === 'openosint')
      rows.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0))
      setRequests(rows.slice(0, 5))
    }, () => setRequests([]))
  }, [ownerUid])

  async function queue(event) {
    event.preventDefault()
    const value = target.trim()
    if (!value || busy) return
    const firestore = db()
    if (!firestore || !ownerUid) {
      setStatus('Sign in with your account to run a lookup.')
      return
    }
    setBusy(true)
    setStatus('')
    const id = crypto.randomUUID ? crypto.randomUUID() : `lookup-${Date.now()}`
    try {
      await setDoc(doc(firestore, 'scan_requests', id), {
        ownerUid,
        caseId: null,
        target: value.slice(0, 200),
        targetType,
        provider: 'openosint',
        status: 'pending',
        createdAtMs: Date.now(),
      })
      setTarget('')
      setStatus('Queued. The worker answers within about five minutes; you can leave this page open or come back later.')
    } catch (error) {
      setStatus(error.message || 'Could not queue the lookup.')
    } finally {
      setBusy(false)
    }
  }

  async function showResults(row) {
    if (openId === row.id) {
      setOpenId(null)
      return
    }
    setBusy(true)
    setStatus('')
    try {
      if (!results[row.id]) {
        const firestore = db()
        if (!firestore) throw new Error('The account database is not available.')
        const snap = await getDoc(doc(firestore, 'enrichment', row.id))
        if (!snap.exists()) throw new Error('That result is not written yet.')
        setResults((previous) => ({ ...previous, [row.id]: snap.data() }))
      }
      setOpenId(row.id)
    } catch (error) {
      setStatus(error.message || 'Could not read the result.')
    } finally {
      setBusy(false)
    }
  }

  const result = openId ? results[openId] : null
  const nodes = result?.nodes || []

  return (
    <section className="gm-openosint" data-tour="overview-lookup" aria-label="OpenOSINT lookup">
      <form className="gm-openosint-form" onSubmit={queue}>
        <Globe2 size={15} strokeWidth={1.5} aria-hidden />
        <span className="gm-openosint-title">OpenOSINT lookup</span>
        {ownerUid ? (
          <>
            <input
              value={target}
              onChange={(event) => setTarget(event.target.value)}
              placeholder="Domain, IP or company"
              aria-label="OpenOSINT target"
              autoComplete="off"
            />
            <select value={targetType} onChange={(event) => setTargetType(event.target.value)} aria-label="Lookup type">
              {TYPES.map((type) => <option key={type.id} value={type.id}>{type.label}</option>)}
            </select>
            <button type="submit" className="gm-btn" disabled={busy || !target.trim()}>Queue lookup</button>
          </>
        ) : <span className="gm-openosint-signin">Sign in to run a lookup.</span>}
      </form>
      <p className="gm-openosint-note">
        Passive public sources only: DNS, WHOIS, RDAP, GDELT and dork links. No active enumeration, no API keys.
      </p>
      {status ? <p className="gm-openosint-status" role="status">{status}</p> : null}
      {requests.length ? (
        <ul className="gm-openosint-requests">
          {requests.map((row) => (
            <li key={row.id}>
              <button type="button" className="gm-openosint-target" onClick={() => showResults(row)} disabled={busy || row.status !== 'done'}>
                <strong>{row.target}</strong>
                <em>{row.targetType}</em>
              </button>
              <span className="gm-openosint-state">{STATUS_TEXT[row.status] || row.status}</span>
              {row.status === 'done' ? (
                <button type="button" className="gm-row-action" onClick={() => showResults(row)} disabled={busy}>
                  {openId === row.id ? 'Hide results' : `Show ${row.nodeCount || 0} items`}
                </button>
              ) : null}
              {row.error ? <span className="gm-openosint-error">{row.error}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {result ? (
        <div className="gm-openosint-results">
          <div className="gm-openosint-results-head">
            <span>{nodes.length} public record{nodes.length === 1 ? '' : 's'} for {result.target}</span>
            {nodes.length ? (
              <button type="button" className="gm-btn" onClick={() => requestAddToCase(nodes.map((row) => toCaseItem(row, result.target)))}>
                <Plus size={12} strokeWidth={1.5} aria-hidden /> Send all to case
              </button>
            ) : null}
          </div>
          {result.note ? <p className="gm-hint">{result.note}</p> : null}
          {nodes.length ? (
            <ul>
              {nodes.slice(0, 20).map((row) => (
                <li key={row.id}>
                  <div>
                    <strong>{row.title}</strong>
                    <em>{row.source}{row.data?.key ? ` · ${row.data.key}` : ''}</em>
                  </div>
                  {row.ref?.url && /^https?:\/\//.test(row.ref.url) ? (
                    <a href={row.ref.url} target="_blank" rel="noopener noreferrer" aria-label={`Open the source for ${row.title}`}>
                      <ExternalLink size={12} strokeWidth={1.5} aria-hidden />
                    </a>
                  ) : null}
                  <button type="button" className="gm-row-action" onClick={() => requestAddToCase(toCaseItem(row, result.target))}>
                    <Plus size={11} strokeWidth={1.5} aria-hidden /> Send to case
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="gm-hint">No records came back from the passive sources.</p>
          )}
          {nodes.length > 20 ? <p className="gm-hint">Showing 20 of {nodes.length}. Importing from a case includes all of them.</p> : null}
        </div>
      ) : null}
    </section>
  )
}
