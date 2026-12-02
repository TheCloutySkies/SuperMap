/**
 * Passive enrichment for this case, from OpenOSINT, SpiderFoot, the abuse.ch
 * feeds or a person investigation.
 *
 * The panel only ever asks: it writes a target into `scan_requests` and waits.
 * The Actions worker for that provider looks the target up and writes
 * `enrichment/{id}`, which the rules keep private to the owner. Importing the
 * result is a normal node add, so the case stays the one copy — and the links a
 * result carries come in with it, which is what makes a person worth importing.
 */
import { useEffect, useState } from 'react'
import { collection, doc, getDoc, limit, onSnapshot, query, setDoc, where } from 'firebase/firestore'
import { getAccountsFirebase } from '../accounts/firebaseClient'
import { edgeOf, nodeOf } from './caseModel'

const PROVIDER_TYPES = {
  openosint: [
    { id: 'domain', label: 'Domain' },
    { id: 'ip', label: 'IP address' },
    { id: 'company', label: 'Company' },
  ],
  spiderfoot: [
    { id: 'domain', label: 'Domain' },
    { id: 'ip', label: 'IP address' },
    { id: 'email', label: 'Email' },
    { id: 'username', label: 'Username' },
    { id: 'phone', label: 'Phone' },
    { id: 'company', label: 'Company' },
  ],
  urlhaus: [
    { id: 'host', label: 'Host or IP' },
    { id: 'url', label: 'URL' },
  ],
  threatfox: [
    { id: 'ioc', label: 'IP, domain or URL' },
    { id: 'hash', label: 'File hash' },
  ],
  person: [
    { id: 'username', label: 'Username' },
    { id: 'email', label: 'Email' },
    { id: 'name', label: 'Real name' },
  ],
}

const PROVIDERS = {
  openosint: {
    label: 'OpenOSINT',
    hint: 'Keyless passive public records: DNS, WHOIS, RDAP, the email and registration exposure checks, GDELT and dork links. Nothing touches the target beyond public lookup services.',
    placeholder: 'example.com',
  },
  spiderfoot: {
    label: 'SpiderFoot',
    hint: 'Passive modules only: DNS, WHOIS, certificates, archives, GitHub, breach and abuse feeds. Nothing is scanned directly.',
    placeholder: 'example.com',
  },
  urlhaus: {
    label: 'URLhaus',
    hint: 'Passive abuse.ch reports: the malware URLs filed against a host, or the payloads behind one URL. Needs the free abuse.ch Auth-Key in the repository secrets; without it the request fails and nothing is looked up.',
    placeholder: 'example.com or a malware URL',
  },
  threatfox: {
    label: 'ThreatFox',
    hint: 'Passive abuse.ch IOCs: the malware family that uses an address, a domain, a URL or a hash, its confidence, and the samples MalwareBazaar holds. The same free abuse.ch Auth-Key answers it.',
    placeholder: '203.0.113.4:443 or a file hash',
  },
  person: {
    label: 'Person',
    hint: 'Keyless public profiles: Keybase, which accounts one person proves to own; GitHub and Reddit, what those accounts have done; Wikidata, the real-world names a name matches. The person comes back with their links, and only a Keybase proof is filed as the same person.',
    placeholder: 'a handle, an email or a full name',
  },
}

function db() {
  const firebase = getAccountsFirebase()
  return firebase?.db || null
}

const STATUS_TEXT = {
  pending: 'queued',
  running: 'scanning',
  done: 'ready to import',
  error: 'failed',
}

export default function EnrichmentPanel({ caseDoc, ownerUid, onImport }) {
  const [target, setTarget] = useState('')
  const [targetType, setTargetType] = useState('domain')
  const [provider, setProvider] = useState('openosint')
  const [requests, setRequests] = useState([])
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const types = PROVIDER_TYPES[provider]
  const providerMeta = PROVIDERS[provider]

  useEffect(() => {
    const firestore = db()
    if (!firestore || !ownerUid || ownerUid === 'local') return undefined
    // One field only, so no composite index is needed; the order is done here.
    const q = query(
      collection(firestore, 'scan_requests'),
      where('ownerUid', '==', ownerUid),
      limit(30),
    )
    return onSnapshot(q, (snap) => {
      const rows = snap.docs.map((row) => ({ id: row.id, ...row.data() }))
      rows.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0))
      setRequests(rows)
    }, () => setRequests([]))
  }, [ownerUid])

  function chooseProvider(nextProvider) {
    setProvider(nextProvider)
    const types = PROVIDER_TYPES[nextProvider]
    // Each provider asks its own questions: URLhaus about hosts, ThreatFox about
    // indicators. Fall back to the provider's first type rather than a type it
    // cannot ask about.
    if (!types.some((type) => type.id === targetType)) setTargetType(types[0].id)
  }

  async function queue(event) {
    event.preventDefault()
    const value = target.trim()
    if (!value || busy) return
    const firestore = db()
    if (!firestore || ownerUid === 'local') {
      setStatus('Enrichment needs the live account database.')
      return
    }
    setBusy(true)
    setStatus('')
    const id = crypto.randomUUID ? crypto.randomUUID() : `scan-${Date.now()}`
    try {
      await setDoc(doc(firestore, 'scan_requests', id), {
        ownerUid,
        caseId: caseDoc?.id || null,
        target: value.slice(0, 200),
        targetType,
        provider,
        status: 'pending',
        createdAtMs: Date.now(),
      })
      setTarget('')
      setStatus(`Queued for ${providerMeta.label}. The worker picks it up within five minutes.`)
    } catch (error) {
      setStatus(error.message || 'Could not queue the scan.')
    } finally {
      setBusy(false)
    }
  }

  async function importResult(requestId) {
    const firestore = db()
    if (!firestore) return
    setBusy(true)
    setStatus('')
    // The nodes carry the provider that answered when they say nothing themselves.
    const sourceLabel = PROVIDERS[requests.find((entry) => entry.id === requestId)?.provider]?.label || 'OpenOSINT'
    try {
      const snap = await getDoc(doc(firestore, 'enrichment', requestId))
      if (!snap.exists()) {
        setStatus('That result is not written yet.')
        return
      }
      const data = snap.data() || {}
      const rows = Array.isArray(data.nodes) ? data.nodes : []
      const existing = new Set((caseDoc?.nodes || []).map((node) => `${node.kind}:${node.title}`))
      const fresh = []
      // A result's links name its own nodes, so the import keeps the map from the
      // worker's ids to the case's new ones: a person arrives with their links.
      const idMap = new Map()
      for (const row of rows) {
        const key = `${row.kind}:${row.title}`
        if (existing.has(key)) continue
        existing.add(key)
        const node = nodeOf({
          kind: row.kind,
          title: row.title,
          data: row.data,
          // A row that carries coordinates lands on the case map; one that does
          // not stays on the board, which is the whole item either way.
          lat: row.lat,
          lon: row.lon,
          confidence: row.confidence,
          ref: { source: row.source || sourceLabel, url: row.ref?.url || row.url || null },
        })
        if (row.id) idMap.set(String(row.id), node.id)
        fresh.push(node)
      }
      const links = []
      for (const row of (Array.isArray(data.edges) ? data.edges : [])) {
        const from = idMap.get(String(row.from || ''))
        const to = idMap.get(String(row.to || ''))
        if (!from || !to || from === to) continue
        if ((caseDoc?.edges || []).some((edge) => edge.from === from && edge.to === to)) continue
        links.push(edgeOf({
          from,
          to,
          type: row.type,
          confidence: row.confidence,
          note: row.note,
        }))
      }
      if (!fresh.length && !links.length) {
        setStatus('Everything in that result is already in the case.')
        return
      }
      onImport?.({ nodes: fresh, edges: links })
      const items = `${fresh.length} item${fresh.length === 1 ? '' : 's'}`
      const named = `${links.length} link${links.length === 1 ? '' : 's'}`
      setStatus(`Imported ${items}${links.length ? ` and ${named}` : ''}.`)
    } catch (error) {
      setStatus(error.message || 'Could not read the result.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="batman-enrich" data-tour="case-enrich">
      <p className="batman-hint">{providerMeta.hint} Results stay private to you.</p>
      <form className="batman-new batman-enrich-form" onSubmit={queue}>
        <label>
          Target
          <input
            value={target}
            onChange={(event) => setTarget(event.target.value)}
            placeholder={providerMeta.placeholder || 'example.com'}
          />
        </label>
        <label>
          Target type
          <select value={targetType} onChange={(event) => setTargetType(event.target.value)}>
            {types.map((type) => <option key={type.id} value={type.id}>{type.label}</option>)}
          </select>
        </label>
        <label>
          Provider
          <select id="provider" name="provider" value={provider} onChange={(event) => chooseProvider(event.target.value)}>
            {Object.entries(PROVIDERS).map(([id, config]) => <option key={id} value={id}>{config.label}</option>)}
          </select>
        </label>
        <button type="submit" className="batman-btn" disabled={busy || !target.trim()}>
          {busy ? 'Working…' : 'Queue scan'}
        </button>
      </form>
      {status ? <p className="batman-status">{status}</p> : null}
      {requests.length === 0 ? (
        <p className="batman-hint">No scans yet. Queue a target and the worker answers in a few minutes.</p>
      ) : null}
      <ul className="batman-enrich-list">
        {requests.map((row) => (
          <li key={row.id}>
            <strong>{row.target}</strong>
            <span className="batman-provider">{PROVIDERS[row.provider]?.label || 'SpiderFoot'}</span>
            <em>{row.targetType} · {STATUS_TEXT[row.status] || row.status}</em>
            {row.error ? <span className="batman-error">{row.error}</span> : null}
            {row.status === 'done' ? (
              <button type="button" className="batman-btn batman-btn-ghost" onClick={() => importResult(row.id)} disabled={busy}>
                Import {row.nodeCount ? `${row.nodeCount} items` : 'results'}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  )
}
