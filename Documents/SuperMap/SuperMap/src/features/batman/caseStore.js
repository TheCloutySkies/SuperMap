/**
 * Batman case storage: Firestore when the account database is live, a local
 * mirror always, and no case ever lost to a failed write.
 *
 * A case is one document, so a save is one `setDoc`. The local copy is written
 * first and read first, which is what makes the board open instantly and keeps
 * working with no Firebase configured at all.
 */
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  where,
} from 'firebase/firestore'
import { getAccountsFirebase } from '../accounts/firebaseClient'
import { shareOrigin } from '../../lib/nativeActions'
import { CASE_LIMITS, caseGuard, emptyCase } from './caseModel'
import { CASE_CREATED_EVENT } from './tourSteps'

const LOCAL_KEY = 'supermap.batman.cases.v1'
const LOCAL_OWNER = 'local'
const SAVE_DELAY_MS = 800
const pendingSaves = new Map()
const caseListeners = new Set()

/** Tell every mounted case list that the local copy changed, whichever door wrote it. */
function announceCases() {
  for (const entry of [...caseListeners]) {
    try { entry.cb(localCases(entry.ownerUid)) } catch { /* one view that threw must not stop the rest */ }
  }
}

function db() {
  const firebase = getAccountsFirebase()
  return firebase?.db || null
}

function readLocal() {
  try {
    const parsed = JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeLocal(cases) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(cases.slice(0, 60)))
  } catch { /* private mode */ }
}

function upsertLocal(caseDoc) {
  const cases = readLocal().filter((row) => row.id !== caseDoc.id)
  writeLocal([caseDoc, ...cases])
}

export function localCases(ownerUid) {
  return readLocal()
    .filter((row) => !ownerUid || row.ownerUid === ownerUid || row.ownerUid === LOCAL_OWNER)
    .sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0))
}

/** The cached copy of a case, if this browser has opened it before. */
export function cachedCase(caseId) {
  return readLocal().find((row) => row.id === caseId) || null
}

/**
 * The list of cases: local first, then live Firestore rows merged in. A case
 * that only exists locally (a failed create, or no Firebase) still appears.
 */
export function subscribeCases(ownerUid, cb) {
  const entry = { ownerUid, cb }
  caseListeners.add(entry)
  const local = localCases(ownerUid)
  cb(local)
  const firestore = db()
  if (!firestore || !ownerUid) {
    return () => { caseListeners.delete(entry) }
  }
  const q = query(
    collection(firestore, 'cases'),
    where('memberUids', 'array-contains', ownerUid),
    orderBy('updatedAtMs', 'desc'),
    limit(60),
  )
  const stop = onSnapshot(q, (snap) => {
    const remote = snap.docs.map((row) => ({ id: row.id, ...row.data() }))
    const seen = new Set(remote.map((row) => row.id))
    const onlyLocal = readLocal().filter((row) => !seen.has(row.id))
    writeLocal([...remote, ...onlyLocal])
    cb([...remote, ...onlyLocal])
  }, () => cb(local))
  return () => {
    caseListeners.delete(entry)
    stop()
  }
}

export async function fetchCase(caseId) {
  if (!caseId) return null
  const cached = cachedCase(caseId)
  const firestore = db()
  if (!firestore) return cached
  try {
    const snap = await getDoc(doc(firestore, 'cases', caseId))
    if (!snap.exists()) return cached
    const remote = { id: snap.id, ...snap.data() }
    // The newer copy wins; a failed push must not erase local edits.
    const chosen = cached && (cached.updatedAtMs || 0) > (remote.updatedAtMs || 0) ? cached : remote
    upsertLocal(chosen)
    return chosen
  } catch {
    return cached
  }
}

export async function createCase({ ownerUid, title, description = '' }) {
  const caseDoc = emptyCase({ ownerUid: ownerUid || LOCAL_OWNER, title, description })
  const result = await persistCase(caseDoc)
  // The first case ever starts its tour here, whichever door made it.
  if (result.ok && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(CASE_CREATED_EVENT, { detail: { caseId: caseDoc.id } }))
  }
  return result.ok ? { ok: true, caseDoc } : result
}

/** Write local first, then Firestore. Returns `{ ok, error? }`, never throws. */
export async function persistCase(caseDoc) {
  if (!caseDoc?.id) return { ok: false, error: 'No case to save.' }
  const guard = caseGuard(caseDoc)
  if (!guard.ok) return guard
  const next = { ...caseDoc, updatedAtMs: Date.now() }
  upsertLocal(next)
  announceCases()
  // Cases are part of the discovery index, so a write that only touched the
  // store left the record panel saying "0 items in this case" until a reload.
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('supermap:discovery-changed'))
  }
  const firestore = db()
  const ownerUid = String(next.ownerUid || '')
  if (!firestore || !ownerUid || ownerUid === LOCAL_OWNER) return { ok: true, savedLocally: true }
  try {
    const { id, ...body } = next
    await setDoc(doc(firestore, 'cases', id), body, { merge: true })
    return { ok: true, bytes: guard.bytes, limit: CASE_LIMITS.warnBytes }
  } catch (error) {
    return { ok: false, error: error.message || 'Could not save to the account database; kept the local copy.' }
  }
}

/** Debounced save for canvas drags and typing, one timer per case. */
export function scheduleSave(caseDoc) {
  if (!caseDoc?.id) return () => {}
  const existing = pendingSaves.get(caseDoc.id)
  if (existing) clearTimeout(existing)
  const timer = setTimeout(() => {
    pendingSaves.delete(caseDoc.id)
    persistCase(caseDoc)
  }, SAVE_DELAY_MS)
  pendingSaves.set(caseDoc.id, timer)
  return () => {
    clearTimeout(timer)
    pendingSaves.delete(caseDoc.id)
  }
}

const TRASH_KEY = 'supermap.batman.trash.v1'

const DRAFT_KEY = 'supermap.batman.draft.v1'
const DRAFT_ID = 'draft'

/**
 * A draft is an investigation in this browser that is not a case yet.
 *
 * It is kept apart from the cases rather than in the list, because a case in
 * the list is one the account holds. Saving the draft is what turns it into a
 * case, and a failed save leaves the draft exactly where it was.
 */
export function readDraft() {
  try {
    const parsed = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null')
    return parsed && typeof parsed === 'object' && parsed.id === DRAFT_ID ? parsed : null
  } catch {
    return null
  }
}

export function saveDraft(draft) {
  if (!draft) return
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, id: DRAFT_ID, savedAtMs: Date.now() }))
  } catch { /* private mode */ }
}

export function startDraft(seed = {}) {
  const draft = {
    id: DRAFT_ID,
    title: String(seed.title || '').slice(0, 120),
    nodes: [],
    edges: [],
    map: null,
    report: null,
    aiNotes: [],
    startedAtMs: Date.now(),
  }
  saveDraft(draft)
  return draft
}

export function clearDraft() {
  try {
    localStorage.removeItem(DRAFT_KEY)
  } catch { /* private mode */ }
}

/** Save the draft as a case in the account: the case first, then the draft goes. */
export async function claimDraft(ownerUid, title) {
  const draft = readDraft()
  if (!draft) return { ok: false, error: 'There is no draft to save.' }
  const created = await createCase({
    ownerUid,
    title: String(title || draft.title || '').trim() || 'Untitled case',
  })
  if (!created.ok) return created
  const merged = {
    ...created.caseDoc,
    nodes: (draft.nodes || []).slice(0, CASE_LIMITS.nodes),
    edges: (draft.edges || []).slice(0, CASE_LIMITS.edges),
    map: draft.map || created.caseDoc.map,
    report: draft.report || created.caseDoc.report,
  }
  const result = await persistCase(merged)
  if (!result.ok) return result
  clearDraft()
  return { ok: true, caseDoc: merged }
}

function readTrash() {
  try {
    const parsed = JSON.parse(localStorage.getItem(TRASH_KEY) || '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeTrash(rows) {
  try {
    localStorage.setItem(TRASH_KEY, JSON.stringify(rows.slice(0, 40)))
  } catch { /* private mode */ }
}

/** A deleted case goes to the bin first, so the desktop can bring it back. */
export function listTrash() {
  return readTrash()
}

export function restoreTrash(caseId) {
  const rows = readTrash()
  const found = rows.find((row) => row.id === caseId)
  if (!found) return null
  writeTrash(rows.filter((row) => row.id !== caseId))
  const restored = { ...found, deletedAtMs: null, updatedAtMs: Date.now() }
  upsertLocal(restored)
  announceCases()
  return restored
}

export function emptyTrash() {
  writeTrash([])
}

export async function removeCase(caseDoc) {
  if (!caseDoc?.id) return { ok: false }
  writeTrash([{ ...caseDoc, deletedAtMs: Date.now() }, ...readTrash().filter((row) => row.id !== caseDoc.id)])
  writeLocal(readLocal().filter((row) => row.id !== caseDoc.id))
  announceCases()
  const firestore = db()
  if (!firestore || !caseDoc.ownerUid || caseDoc.ownerUid === LOCAL_OWNER) return { ok: true }
  try {
    await deleteDoc(doc(firestore, 'cases', caseDoc.id))
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error.message || 'Could not delete the shared copy.' }
  }
}

/** Private by default; a share link is the read-only capability. */
export async function setVisibility(caseDoc, visible) {
  const token = visible
    ? (caseDoc.shareToken || (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : String(Date.now())))
    : null
  const next = { ...caseDoc, visibility: visible ? 'link' : 'private', shareToken: token, updatedAtMs: Date.now() }
  const result = await persistCase(next)
  return result.ok ? { ok: true, caseDoc: next } : result
}

/**
 * Fire the event that opens the case picker, from any surface. It lives here,
 * not in the picker, so a component file exports components only.
 */
export function requestAddToCase(item) {
  if (!item) return
  window.dispatchEvent(new CustomEvent('supermap:add-to-case', { detail: { item } }))
}

export function shareUrl(caseDocId) {
  if (typeof window === 'undefined') return ''
  // On the phone the page origin is https://localhost; the link opens the site.
  return `${shareOrigin()}/batman/shared/${caseDocId}`
}

let pendingOpenCaseId = null

/**
 * Ask the phone case page to open this case's workspace. The request is kept
 * until the page takes it, so a create from another tab still lands on it.
 */
export function requestOpenCase(caseId) {
  if (!caseId) return
  pendingOpenCaseId = caseId
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('supermap:open-case', { detail: { caseId } }))
  }
}

/** Take the pending open request, if the page was not mounted when it was made. */
export function takeOpenCaseRequest() {
  const caseId = pendingOpenCaseId
  pendingOpenCaseId = null
  return caseId
}
