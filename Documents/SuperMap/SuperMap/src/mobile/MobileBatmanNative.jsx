/**
 * Hosts the native SwiftUI Batman Mode on the iPhone wrapper.
 *
 * The web app keeps accounts, cases, the discovery index and reports. This
 * component stays mounted behind the native screens, hands them a snapshot and
 * runs each action they send through the same stores the desktop uses.
 */
import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { registerPlugin } from '@capacitor/core'
import axios from 'axios'
import {
  createCase,
  localCases,
  persistCase,
  removeCase,
  setVisibility,
  shareUrl,
  subscribeCases,
} from '../features/batman/caseStore'
import { CASE_LIMITS, EDGE_TYPES, edgeOf, nodeFromItem, nodeOf } from '../features/batman/caseModel'
import {
  getDiscoveryIndex,
  readLocalVault,
  setDiscoveryVault,
  startDiscoverySources,
  subscribePins,
} from '../features/batman/overview/discoveryIndex'
import { markReportReviewed, subscribeReports } from '../features/accounts/socialData'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import { useThielBotClient } from '../lib/thielbotClient'
import { getApiBase } from '../lib/homeBootstrap'
import { isNativeApp } from '../lib/nativePlatform'
import { searchWeb } from '../lib/webSearchClient'

const BatmanNative = registerPlugin('BatmanNative')
const GoodPhone = registerPlugin('GoodPhone')
const API_BASE = getApiBase()

/** A number the node actually carries, or null: `Number(null)` is 0, not "no value". */
function finiteOrNull(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function plainCases(rows) {
  return (Array.isArray(rows) ? rows : []).map((caseDoc) => ({
    id: caseDoc.id,
    title: caseDoc.title || 'Untitled case',
    description: caseDoc.description || '',
    visibility: caseDoc.visibility || 'private',
    shareToken: caseDoc.shareToken || '',
    createdAtMs: caseDoc.createdAtMs || 0,
    updatedAtMs: caseDoc.updatedAtMs || 0,
    report: {
      title: caseDoc.report?.title || '',
      body: caseDoc.report?.body || '',
    },
    aiNotes: (Array.isArray(caseDoc.aiNotes) ? caseDoc.aiNotes : []).slice(-20).map((note) => {
      const confidence = finiteOrNull(note?.result?.confidence ?? note?.confidence)
      return {
        id: String(note?.id || ''),
        createdAtMs: Number(note?.createdAtMs || 0),
        prompt: String(note?.prompt || ''),
        nodeIds: Array.isArray(note?.nodeIds) ? note.nodeIds.map(String) : [],
        narrative: String(note?.result?.narrative || note?.narrative || ''),
        confidence,
      }
    }),
    nodes: (caseDoc.nodes || []).map((node) => ({
      id: node.id,
      kind: node.kind,
      title: node.title || 'Untitled',
      summary: node.data?.summary || '',
      note: node.note || '',
      source: node.ref?.source || '',
      url: node.ref?.url || '',
      sourceId: node.ref?.sourceId || '',
      canonicalKey: node.ref?.canonicalKey || '',
      t: Number(node.t || 0),
      lat: finiteOrNull(node.lat),
      lon: finiteOrNull(node.lon),
      confidence: finiteOrNull(node.confidence),
      tags: Array.isArray(node.tags) ? node.tags.map(String).slice(0, 8) : [],
    })),
    edges: (caseDoc.edges || []).map((edge) => ({
      id: String(edge.id || ''),
      from: String(edge.from || ''),
      to: String(edge.to || ''),
      type: String(edge.type || 'related'),
      direction: edge.direction === 'undirected' ? 'undirected' : 'directed',
      confidence: finiteOrNull(edge.confidence) ?? 0.6,
      note: String(edge.note || ''),
    })).filter((edge) => edge.id && edge.from && edge.to),
  }))
}

function plainReports(rows) {
  return (Array.isArray(rows) ? rows : []).slice(0, 60).map((report) => ({
    id: report.id,
    title: report.title || report.target?.title || 'Report',
    reason: report.reason === 'score' ? `Score ${report.suggestedScore || '?'}/5` : (report.reason || ''),
    note: report.note || '',
    reporterName: report.reporterName || '',
    createdAtMs: report.createdAtMs || 0,
    reviewed: report.status === 'reviewed' || Boolean(report.reviewed),
    target: { title: report.target?.title || '', url: report.target?.url || '' },
  }))
}

function plainRecords(uid) {
  try {
    const index = getDiscoveryIndex({ userUid: uid, force: true })
    return (index.records || []).slice(0, 900).map((row) => ({
      id: row.id,
      kind: row.kind,
      title: row.title || 'Untitled',
      summary: row.summary || '',
      source: row.source || '',
      url: row.url || '',
      t: row.t || 0,
      lat: row.lat ?? null,
      lon: row.lon ?? null,
      sourceId: row.sourceId || '',
      canonicalKey: row.canonicalKey || row.id || '',
      confidence: finiteOrNull(row.confidence) ?? 0.6,
      tags: Array.isArray(row.tags) ? row.tags.map(String).slice(0, 8) : [],
    }))
  } catch {
    return []
  }
}

function plainSaved(vault) {
  return (Array.isArray(vault) ? vault : [])
    .filter((item) => {
      const kind = String(item?.payload?.kind || item?.type || '').toLowerCase()
      return kind !== 'pin-list' && kind !== 'vault-folder'
    })
    .slice(0, 200)
    .map((item) => {
      const lat = finiteOrNull(item?.location?.lat ?? item?.lat ?? item?.payload?.lat)
      const lon = finiteOrNull(item?.location?.lon ?? item?.lon ?? item?.payload?.lon)
      return {
        id: String(item?.id || ''),
        title: String(item?.title || 'Saved item'),
        kind: String(item?.payload?.kind || item?.type || 'saved'),
        summary: String(item?.summary || ''),
        url: String(item?.payload?.url || item?.payload?.href || ''),
        lat,
        lon,
        createdAtMs: Number(item?.createdAtMs || 0),
        source: 'Saved',
        sourceId: String(item?.id || ''),
        canonicalKey: String(item?.id || ''),
        tags: Array.isArray(item?.tags) ? item.tags.map(String).slice(0, 8) : [],
      }
    })
    .filter((item) => item.id && item.title)
}

function nodeKey(node) {
  const canonical = String(node?.ref?.canonicalKey || node?.canonicalKey || '').trim()
  if (canonical) return `k:${canonical}`
  return `t:${node?.kind || ''}:${String(node?.title || '').trim().toLowerCase()}`
}

export default function MobileBatmanNative() {
  const navigate = useNavigate()
  const account = useSuperMapAccount()
  const { user, vault } = account
  const owner = user?.uid || 'local'
  const uid = user?.uid || null
  const thielBotClient = useThielBotClient(account)
  const clientRef = useRef(thielBotClient)
  useEffect(() => {
    clientRef.current = thielBotClient
  }, [thielBotClient])

  useEffect(() => {
    if (!isNativeApp()) return undefined
    let alive = true
    let listener = null
    let refreshTimer = null
    let noticeSeq = 0
    let analysisTicket = 0
    let webTicket = 0

    setDiscoveryVault(vault || readLocalVault(), uid)
    const stopSources = startDiscoverySources()
    const stopPins = subscribePins(() => {})

    const push = async (payload) => {
      if (!alive) return
      try {
        await BatmanNative.update(payload)
      } catch { /* the native view is not open */ }
    }

    const withNotice = (patch, text = '', tone = 'info') => {
      noticeSeq += 1
      return { ...patch, notice: { seq: noticeSeq, text: String(text || ''), tone } }
    }

    const casesNow = () => plainCases(localCases(owner))

    const pushNotice = (text, tone = 'info') => push(withNotice({}, text, tone))

    const pushRecords = () => {
      if (!alive) return
      const records = plainRecords(uid)
      if (records.length) push({ records })
    }

    const scheduleRecords = () => {
      if (refreshTimer) clearTimeout(refreshTimer)
      refreshTimer = setTimeout(pushRecords, 250)
    }

    const findCase = (caseId) => localCases(owner).find((row) => row.id === caseId) || null

    async function handleAction(action) {
      if (!alive || !action) return
      const type = action.type
      if (type === 'close') {
        navigate('/dashboard')
        return
      }
      if (type === 'thielbot') {
        GoodPhone.presentThielBot({ apiBase: getApiBase(), client: clientRef.current }).catch(() => {})
        return
      }
      if (type === 'createCase') {
        const title = String(action.title || '').trim().slice(0, 120) || 'Untitled case'
        const description = String(action.description || '').trim().slice(0, 600)
        const created = await createCase({ ownerUid: owner, title, description })
        if (!created.ok) {
          await pushNotice(created.error || 'Could not create the case.', 'error')
          return
        }
        let caseDoc = created.caseDoc
        if (action.record) {
          const node = nodeFromItem(action.record)
          const next = { ...caseDoc, nodes: [...(caseDoc.nodes || []), node] }
          const saved = await persistCase(next)
          if (!saved.ok) {
            await pushNotice(saved.error || 'The case was made but the item was not saved.', 'error')
            await push(withNotice({ cases: casesNow(), openCaseId: caseDoc.id }))
            return
          }
          caseDoc = next
        }
        await push(withNotice({ cases: casesNow(), openCaseId: caseDoc.id, records: plainRecords(uid) }))
        return
      }
      if (type === 'addRecord') {
        const record = action.record
        if (!record) return
        let caseDoc = action.caseId ? findCase(String(action.caseId)) : null
        if (!caseDoc && action.createTitle) {
          const created = await createCase({
            ownerUid: owner,
            title: String(action.createTitle || 'Untitled case').trim().slice(0, 120) || 'Untitled case',
          })
          if (!created.ok) {
            await pushNotice(created.error || 'Could not create the case.', 'error')
            return
          }
          caseDoc = created.caseDoc
        }
        if (!caseDoc) {
          await pushNotice('Choose a case first.', 'error')
          return
        }
        const nodes = Array.isArray(caseDoc.nodes) ? caseDoc.nodes : []
        const node = nodeFromItem(record)
        const key = nodeKey(node)
        if (nodes.some((row) => nodeKey(row) === key)) {
          await push(withNotice({ cases: casesNow(), openCaseId: caseDoc.id }, 'That item is already in this case.'))
          return
        }
        if (nodes.length >= CASE_LIMITS.nodes) {
          await pushNotice(`A case holds ${CASE_LIMITS.nodes} items.`, 'error')
          return
        }
        const result = await persistCase({ ...caseDoc, nodes: [...nodes, node] })
        if (!result.ok) {
          await pushNotice(result.error || 'Could not save that item.', 'error')
          return
        }
        await push(withNotice({ cases: casesNow(), openCaseId: caseDoc.id, records: plainRecords(uid) }))
        return
      }
      if (type === 'markReportReviewed') {
        if (action.reportId) await markReportReviewed(action.reportId).catch(() => {})
        return
      }
      if (type === 'webSearch') {
        const query = String(action.query || '').trim().slice(0, 200)
        if (!query) {
          await push({ web: { query: '', busy: false, results: [], error: '' } })
          return
        }
        const ticket = ++webTicket
        await push({ web: { query, busy: true, results: [], error: '' } })
        const found = await searchWeb(query, { limit: 20 })
        if (!alive || ticket !== webTicket) return
        await push({
          web: {
            query,
            busy: false,
            results: (Array.isArray(found.results) ? found.results : []).slice(0, 20).map((hit) => ({
              title: String(hit?.title || hit?.url || 'Result'),
              url: String(hit?.url || ''),
              content: String(hit?.content || '').slice(0, 300),
            })).filter((hit) => hit.url),
            error: found.error || '',
          },
        })
        return
      }

      const caseDoc = findCase(String(action.caseId || ''))
      if (!caseDoc) return
      const nodes = Array.isArray(caseDoc.nodes) ? caseDoc.nodes : []
      const edges = Array.isArray(caseDoc.edges) ? caseDoc.edges : []

      if (type === 'addNote') {
        const text = String(action.text || '').trim().slice(0, 500)
        if (!text) return
        const node = nodeOf({
          kind: 'text',
          title: text.slice(0, 80),
          note: text,
          data: { summary: text.slice(0, 300) },
        })
        const result = await persistCase({ ...caseDoc, nodes: [...nodes, node] })
        if (!result.ok) {
          await pushNotice(result.error || 'Could not save that note.', 'error')
          return
        }
        await push(withNotice({ cases: casesNow(), openCaseId: caseDoc.id }))
        return
      }
      if (type === 'addEdge') {
        const from = String(action.from || '')
        const to = String(action.to || '')
        if (!nodes.some((node) => node.id === from) || !nodes.some((node) => node.id === to) || from === to) {
          await pushNotice('Choose two different items to link.', 'error')
          return
        }
        if (edges.length >= CASE_LIMITS.edges) {
          await pushNotice(`A case holds ${CASE_LIMITS.edges} links.`, 'error')
          return
        }
        const edgeType = EDGE_TYPES.some((entry) => entry.id === action.type) ? action.type : 'related'
        if (edges.some((edge) => edge.from === from && edge.to === to && edge.type === edgeType)) {
          await push(withNotice({}, 'That link already exists.'))
          return
        }
        const confidence = Number(action.confidence)
        const edge = edgeOf({
          from,
          to,
          type: edgeType,
          direction: action.direction === 'undirected' ? 'undirected' : 'directed',
          confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 0.6,
          note: String(action.note || '').slice(0, 300),
        })
        const result = await persistCase({ ...caseDoc, edges: [...edges, edge] })
        if (!result.ok) {
          await pushNotice(result.error || 'Could not save that link.', 'error')
          return
        }
        await push(withNotice({ cases: casesNow(), openCaseId: caseDoc.id }))
        return
      }
      if (type === 'updateEdge') {
        const edgeId = String(action.edgeId || '')
        const current = edges.find((edge) => edge.id === edgeId)
        if (!current) return
        const patch = action.patch && typeof action.patch === 'object' ? action.patch : {}
        const nextEdge = { ...current }
        if (patch.type != null && EDGE_TYPES.some((entry) => entry.id === patch.type)) nextEdge.type = patch.type
        if (patch.direction === 'directed' || patch.direction === 'undirected') nextEdge.direction = patch.direction
        if (patch.confidence != null) {
          const confidence = Number(patch.confidence)
          if (Number.isFinite(confidence)) nextEdge.confidence = Math.min(1, Math.max(0, confidence))
        }
        if (patch.note != null) nextEdge.note = String(patch.note).slice(0, 300)
        const result = await persistCase({
          ...caseDoc,
          edges: edges.map((edge) => (edge.id === edgeId ? nextEdge : edge)),
        })
        if (!result.ok) {
          await pushNotice(result.error || 'Could not save that link.', 'error')
          return
        }
        await push(withNotice({ cases: casesNow(), openCaseId: caseDoc.id }))
        return
      }
      if (type === 'removeEdge') {
        const edgeId = String(action.edgeId || '')
        const result = await persistCase({ ...caseDoc, edges: edges.filter((edge) => edge.id !== edgeId) })
        if (!result.ok) {
          await pushNotice(result.error || 'Could not remove that link.', 'error')
          return
        }
        await push(withNotice({ cases: casesNow(), openCaseId: caseDoc.id }))
        return
      }
      if (type === 'removeNode') {
        const nodeId = String(action.nodeId || '')
        const result = await persistCase({
          ...caseDoc,
          nodes: nodes.filter((node) => node.id !== nodeId),
          edges: edges.filter((edge) => edge.from !== nodeId && edge.to !== nodeId),
        })
        if (!result.ok) {
          await pushNotice(result.error || 'Could not remove that item.', 'error')
          return
        }
        await push(withNotice({ cases: casesNow(), openCaseId: caseDoc.id }))
        return
      }
      if (type === 'updateCase') {
        const next = { ...caseDoc }
        if (action.title != null) {
          next.title = String(action.title).trim().slice(0, 120) || 'Untitled case'
        }
        if (action.description != null) {
          next.description = String(action.description).trim().slice(0, 600)
        }
        if (action.reportBody != null) {
          next.report = { ...(caseDoc.report || {}), body: String(action.reportBody).slice(0, 12000) }
        }
        const result = await persistCase(next)
        if (!result.ok) {
          await pushNotice(result.error || 'Could not save the case.', 'error')
          return
        }
        await push(withNotice({ cases: casesNow(), openCaseId: caseDoc.id }))
        return
      }
      if (type === 'setCaseShare') {
        const visible = Boolean(action.visible)
        const result = await setVisibility(caseDoc, visible)
        if (!result.ok) {
          await pushNotice(result.error || 'Could not change the case link.', 'error')
          return
        }
        await push(withNotice({
          cases: casesNow(),
          openCaseId: caseDoc.id,
          sharedCase: visible ? { id: caseDoc.id, url: shareUrl(caseDoc.id) } : null,
        }))
        return
      }
      if (type === 'deleteCase') {
        const result = await removeCase(caseDoc)
        if (result && result.ok === false) {
          await pushNotice(result.error || 'Could not delete the case.', 'error')
          return
        }
        await push(withNotice({ cases: casesNow(), openCaseId: '' }))
        return
      }
      if (type === 'analyzeCase') {
        const question = String(action.question || '').trim().slice(0, 300)
          || 'What connects these items, and what contradicts?'
        const ticket = ++analysisTicket
        await push({ analysis: { caseId: caseDoc.id, busy: true, question } })
        const apiNodes = nodes.map((node) => ({
          id: node.id,
          kind: node.kind,
          title: node.title,
          note: node.note || node.data?.summary || '',
          source: node.ref?.source || null,
          at: node.t || null,
        }))
        const apiEdges = edges.map((edge) => ({
          from: edge.from,
          to: edge.to,
          type: edge.type,
          confidence: edge.confidence,
        }))
        try {
          const res = await axios.post(`${API_BASE}/api/batman/analyze`, {
            question,
            nodes: apiNodes,
            edges: apiEdges,
          }, { timeout: 45000 })
          if (!alive || ticket !== analysisTicket) return
          const answer = res.data || {}
          const note = {
            id: `ai-${Date.now()}`,
            createdAtMs: Date.now(),
            nodeIds: apiNodes.map((node) => node.id),
            prompt: question,
            result: answer,
          }
          const current = findCase(caseDoc.id) || caseDoc
          const saved = await persistCase({
            ...current,
            aiNotes: [...(Array.isArray(current.aiNotes) ? current.aiNotes : []), note].slice(-20),
          })
          if (!saved.ok) {
            await push({
              analysis: {
                caseId: caseDoc.id,
                busy: false,
                question,
                error: saved.error || 'The read could not be saved to the case.',
              },
            })
            return
          }
          await push({
            cases: casesNow(),
            openCaseId: caseDoc.id,
            analysis: { caseId: caseDoc.id, busy: false, question, answer },
          })
        } catch (error) {
          if (!alive || ticket !== analysisTicket) return
          const status = error?.response?.status
          const apiError = error?.response?.data?.error
          const message = apiError || (status === 400
            ? 'Add at least two items before ThielBot can read the case.'
            : 'ThielBot could not read the case right now. The case is unchanged.')
          await push({
            analysis: { caseId: caseDoc.id, busy: false, question, error: message },
          })
        }
      }
    }

    const stopCases = subscribeCases(owner, (rows) => push({ cases: plainCases(rows) }))
    const stopReports = subscribeReports((rows) => push({ reports: plainReports(rows) }))
    window.addEventListener('supermap:discovery-changed', scheduleRecords)

    BatmanNative.addListener('action', handleAction)
      .then((handle) => {
        if (!alive) handle.remove()
        else listener = handle
      })
      .catch(() => {})

    const initialRecords = plainRecords(uid)
    BatmanNative.present({
      cases: plainCases(localCases(owner)),
      records: initialRecords,
      saved: plainSaved(vault),
    }).catch(() => {})

    return () => {
      alive = false
      if (refreshTimer) clearTimeout(refreshTimer)
      window.removeEventListener('supermap:discovery-changed', scheduleRecords)
      if (listener) listener.remove()
      stopSources?.()
      stopPins?.()
      stopCases?.()
      stopReports?.()
      BatmanNative.dismiss().catch(() => {})
    }
    // The owner and the signed-in user are the two things this host listens for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner, uid])

  useEffect(() => {
    if (!isNativeApp()) return
    BatmanNative.update({ saved: plainSaved(vault) }).catch(() => {})
  }, [vault])

  useEffect(() => {
    if (!isNativeApp()) return
    GoodPhone.updateThielBotContext({ client: thielBotClient }).catch(() => {})
  }, [thielBotClient])

  return null
}
