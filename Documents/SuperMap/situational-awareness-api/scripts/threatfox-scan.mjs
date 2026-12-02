#!/usr/bin/env node
/**
 * ThreatFox enrichment, in Actions, never on Render.
 *
 * Batman drops an indicator into `scan_requests` with `provider: 'threatfox'`;
 * this worker asks abuse.ch which malware family uses it, how confident the
 * report is and which samples MalwareBazaar holds, then writes `enrichment/{id}`,
 * which the rules keep private to the owner.
 *
 * One free Auth-Key (https://auth.abuse.ch/) answers every abuse.ch platform, so
 * the key is read from ABUSE_CH_AUTH_KEY and falls back to URLHAUS_AUTH_KEY, the
 * secret the URLhaus worker already uses. Without either nothing is asked: each
 * request fails with the reason the panel shows, rather than waiting on a worker
 * that cannot answer.
 */
import { cert, initializeApp } from 'firebase-admin/app'
import { getFirestore, FieldValue } from 'firebase-admin/firestore'
import { nodesFromThreatFox } from './threatfox-map.mjs'

const PROVIDER = 'threatfox'
const TIMEOUT_MS = 30 * 1000
const ENDPOINT = 'https://threatfox-api.abuse.ch/api/v1/'
const MISSING_KEY = 'ThreatFox needs the free abuse.ch Auth-Key in the repository secret ABUSE_CH_AUTH_KEY (or URLHAUS_AUTH_KEY) (https://auth.abuse.ch/).'

const raw = process.env.FIREBASE_SERVICE_ACCOUNT
const projectId = process.env.FIREBASE_PROJECT_ID || 'good-palantir'
if (!raw) {
  console.error('[threatfox] FIREBASE_SERVICE_ACCOUNT is missing')
  process.exit(1)
}

const authKey = String(process.env.ABUSE_CH_AUTH_KEY || process.env.URLHAUS_AUTH_KEY || '').trim()

const app = initializeApp({ credential: cert(JSON.parse(raw)), projectId })
const db = getFirestore(app)

/**
 * ThreatFox takes a JSON body and the key from a header. An indicator is looked
 * up as written; a sample hash also finds the IOCs filed against it.
 */
function queryFor(targetType, target) {
  return targetType === 'hash'
    ? { query: 'search_hash', hash: target }
    : { query: 'search_ioc', search_term: target, exact_match: true }
}

async function ask(targetType, target) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const answer = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Auth-Key': authKey },
      body: JSON.stringify(queryFor(targetType, target)),
      signal: controller.signal,
    })
    const text = await answer.text()
    if (answer.status === 401 || answer.status === 403) throw new Error('ThreatFox refused the Auth-Key.')
    if (!answer.ok) throw new Error(`ThreatFox answered ${answer.status}`)
    return text
  } finally {
    clearTimeout(timer)
  }
}

try {
  const snap = await db.collection('scan_requests')
    .where('status', '==', 'pending')
    .where('provider', '==', PROVIDER)
    .limit(3)
    .get()
  const results = []
  for (const request of snap.docs) {
    const data = request.data() || {}
    const target = String(data.target || '').trim()
    const targetType = String(data.targetType || 'ioc') === 'hash' ? 'hash' : 'ioc'
    if (!authKey) {
      await request.ref.set({ status: 'error', error: MISSING_KEY }, { merge: true })
      results.push({ id: request.id, error: 'the key is missing' })
      continue
    }
    await request.ref.set({ status: 'running', startedAtMs: Date.now() }, { merge: true })
    try {
      if (!target) throw new Error('the request has no target')
      const nodes = nodesFromThreatFox(await ask(targetType, target), target)
      const note = nodes.length ? '' : 'ThreatFox knows nothing about this target.'
      await db.doc(`enrichment/${request.id}`).set({
        ownerUid: data.ownerUid || null,
        target,
        targetType,
        provider: PROVIDER,
        note,
        nodes,
        edges: [],
        status: 'done',
        at: FieldValue.serverTimestamp(),
        atMs: Date.now(),
      })
      await request.ref.set({
        status: 'done',
        provider: PROVIDER,
        nodeCount: nodes.length,
        ...(note ? { note } : {}),
        doneAtMs: Date.now(),
      }, { merge: true })
      results.push({ id: request.id, nodes: nodes.length })
    } catch (error) {
      // One refused target must not stop the queue behind it.
      await request.ref.set({
        status: 'error',
        error: String(error.message || error).slice(0, 300),
      }, { merge: true })
      results.push({ id: request.id, error: true })
    }
  }
  console.log(JSON.stringify({ provider: PROVIDER, pending: snap.size, key: Boolean(authKey), results }))
  process.exit(0)
} catch (error) {
  console.error('[threatfox] failed:', error.message)
  process.exit(1)
}
