#!/usr/bin/env node
/**
 * URLhaus enrichment, in Actions, never on Render.
 *
 * Batman drops a host or a URL into `scan_requests` with `provider: 'urlhaus'`;
 * this worker asks abuse.ch, flattens the answer into nodes and writes
 * `enrichment/{id}`, which the rules keep private to the owner.
 *
 * abuse.ch needs a free Auth-Key (https://auth.abuse.ch/), which the repository
 * keeps as URLHAUS_AUTH_KEY. Without it nothing is asked: each request fails
 * with the reason the panel shows, rather than waiting on a worker that cannot
 * answer.
 */
import { cert, initializeApp } from 'firebase-admin/app'
import { getFirestore, FieldValue } from 'firebase-admin/firestore'
import { nodesFromUrlhaus } from './urlhaus-map.mjs'

const PROVIDER = 'urlhaus'
const TIMEOUT_MS = 30 * 1000
const ENDPOINTS = {
  host: 'https://urlhaus-api.abuse.ch/v1/host/',
  url: 'https://urlhaus-api.abuse.ch/v1/url/',
}
const MISSING_KEY = 'URLhaus needs a free Auth-Key in the repository secret URLHAUS_AUTH_KEY (https://auth.abuse.ch/).'

const raw = process.env.FIREBASE_SERVICE_ACCOUNT
const projectId = process.env.FIREBASE_PROJECT_ID || 'good-palantir'
if (!raw) {
  console.error('[urlhaus] FIREBASE_SERVICE_ACCOUNT is missing')
  process.exit(1)
}

const authKey = String(process.env.URLHAUS_AUTH_KEY || '').trim()

const app = initializeApp({ credential: cert(JSON.parse(raw)), projectId })
const db = getFirestore(app)

/** abuse.ch reads the target as a form field and the key from a header. */
async function ask(targetType, target) {
  const endpoint = targetType === 'url' ? ENDPOINTS.url : ENDPOINTS.host
  const field = targetType === 'url' ? 'url' : 'host'
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const answer = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Auth-Key': authKey },
      body: new URLSearchParams({ [field]: target }),
      signal: controller.signal,
    })
    const text = await answer.text()
    if (answer.status === 401 || answer.status === 403) throw new Error('URLhaus refused the Auth-Key.')
    if (!answer.ok) throw new Error(`URLhaus answered ${answer.status}`)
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
    const targetType = String(data.targetType || 'host') === 'url' ? 'url' : 'host'
    if (!authKey) {
      await request.ref.set({ status: 'error', error: MISSING_KEY }, { merge: true })
      results.push({ id: request.id, error: 'the key is missing' })
      continue
    }
    await request.ref.set({ status: 'running', startedAtMs: Date.now() }, { merge: true })
    try {
      if (!target) throw new Error('the request has no target')
      const nodes = nodesFromUrlhaus(targetType, await ask(targetType, target), target)
      const note = nodes.length ? '' : 'URLhaus knows nothing about this target.'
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
  console.error('[urlhaus] failed:', error.message)
  process.exit(1)
}
