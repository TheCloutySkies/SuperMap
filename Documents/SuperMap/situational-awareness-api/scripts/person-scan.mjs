#!/usr/bin/env node
/**
 * Person investigation, in Actions, never on Render.
 *
 * Batman drops a handle, an email or a name into `scan_requests` with
 * `provider: 'person'`; this worker asks the keyless public sources — Keybase for
 * the accounts one person proves to own, GitHub and Reddit for what those
 * accounts have done, Wikidata for the real-world candidates a name matches —
 * and writes the case nodes and the links between them to `enrichment/{id}`,
 * which the rules keep private to the owner.
 *
 * Every source is keyless, so the job needs no secret of its own. It is passive:
 * public profiles and search endpoints only, nothing scanned, and the User-Agent
 * names the tool, which GitHub and Reddit ask for. The runner's own token lifts
 * GitHub's limit from 60 requests an hour to 5,000.
 */
import { cert, initializeApp } from 'firebase-admin/app'
import { getFirestore, FieldValue } from 'firebase-admin/firestore'
import { nodesFromPerson } from './person-map.mjs'

const PROVIDER = 'person'
const TIMEOUT_MS = 20 * 1000
const MAX_REQUESTS = 2
const USER_AGENT = 'SuperMap-Batman/1.0 (passive public profile lookup)'
const KEYBASE = 'https://keybase.io/_/api/1.0/user/lookup.json'
const GITHUB = 'https://api.github.com'
const WIKIDATA = 'https://www.wikidata.org/w/api.php'

const raw = process.env.FIREBASE_SERVICE_ACCOUNT
const projectId = process.env.FIREBASE_PROJECT_ID || 'good-palantir'
if (!raw) {
  console.error('[person] FIREBASE_SERVICE_ACCOUNT is missing')
  process.exit(1)
}

const app = initializeApp({ credential: cert(JSON.parse(raw)), projectId })
const db = getFirestore(app)

const githubHeaders = {
  'User-Agent': USER_AGENT,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
}

function clip(value, max = 160) {
  return String(value == null ? '' : value).trim().slice(0, max)
}

/** One JSON GET. A 404 is "no such account", not a failure: it answers null. */
async function getJson(url, headers = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const answer = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...headers },
      signal: controller.signal,
    })
    const text = await answer.text()
    if (answer.status === 404) return null
    if (!answer.ok) throw new Error(`${answer.status} ${clip(text, 120)}`)
    return text ? JSON.parse(text) : null
  } finally {
    clearTimeout(timer)
  }
}

/** The handle Keybase proved, whichever shape the answer arrived in. */
function keybaseHandle(answer) {
  const them = Array.isArray(answer?.them) ? answer.them[0] : Object.values(answer?.them || {})[0]
  const row = Array.isArray(them) ? them[0] : them
  return clip(row?.basename, 60)
}

try {
  const snap = await db.collection('scan_requests')
    .where('status', '==', 'pending')
    .where('provider', '==', PROVIDER)
    .limit(MAX_REQUESTS)
    .get()
  const results = []
  for (const request of snap.docs) {
    const data = request.data() || {}
    await request.ref.set({ status: 'running', startedAtMs: Date.now() }, { merge: true })
    try {
      const target = clip(data.target)
      if (!target) throw new Error('the request has no target')
      const wanted = String(data.targetType || '')
      const targetType = ['username', 'email', 'name'].includes(wanted) ? wanted : 'username'
      const answers = {}
      const failed = []
      // One refused source must not lose what the others found.
      const ask = async (key, run) => {
        try {
          const value = await run()
          if (value) answers[key] = value
        } catch (error) {
          failed.push(`${key}: ${clip(error.message || error, 120)}`)
          console.warn(`[person] ${request.id} ${key} failed: ${error.message}`)
        }
      }

      await ask('keybase', async () => {
        const query = targetType === 'email'
          ? `emails=${encodeURIComponent(target)}`
          : `username=${encodeURIComponent(target)}`
        const answer = await getJson(`${KEYBASE}?${query}&fields=basics,profile,proofs_summary`)
        return answer?.status?.code === 0 ? answer : null
      })
      // Keybase's handle is the one the other sources can follow; without one,
      // a username target is its own handle and the rest are searched instead.
      const handle = keybaseHandle(answers.keybase) || (targetType === 'username' ? target : '')

      await ask('github', async () => {
        if (handle) return getJson(`${GITHUB}/users/${encodeURIComponent(handle)}`, githubHeaders)
        // No handle to follow: the search endpoint finds an account by the email
        // or the name it publishes, which is a candidate, not an identification.
        const query = new URLSearchParams({
          q: targetType === 'email' ? `${target} in:email` : `${target} in:fullname`,
          per_page: '1',
        })
        const found = await getJson(`${GITHUB}/search/users?${query.toString()}`, githubHeaders)
        return found?.items?.[0] || null
      })

      if (answers.github?.login) {
        await ask('githubOrgs', () => getJson(`${GITHUB}/users/${encodeURIComponent(answers.github.login)}/orgs?per_page=6`, githubHeaders))
      }

      if (handle) {
        await ask('reddit', () => getJson(`https://www.reddit.com/user/${encodeURIComponent(handle)}/about.json`))
      }
      if (answers.reddit?.data?.name) {
        await ask('redditRecent', () => getJson(`https://www.reddit.com/user/${encodeURIComponent(answers.reddit.data.name)}/overview.json?limit=5&sort=new`))
      }

      // A name is what Wikidata is good at; a handle is searched as written.
      const wikiSearch = targetType === 'username' ? (handle || target) : target
      await ask('wikidata', () => getJson(`${WIKIDATA}?action=wbsearchentities&format=json&language=en&limit=5&search=${encodeURIComponent(wikiSearch)}`))

      const { nodes, edges } = nodesFromPerson(answers, target, targetType)
      const note = failed.length
        ? `Skipped: ${failed.join(' | ')}`.slice(0, 900)
        : (nodes.length ? '' : 'No public source answered for this target.')
      await db.doc(`enrichment/${request.id}`).set({
        ownerUid: data.ownerUid || null,
        target,
        targetType,
        provider: PROVIDER,
        sources: Object.keys(answers),
        note,
        nodes,
        edges,
        status: 'done',
        at: FieldValue.serverTimestamp(),
        atMs: Date.now(),
      })
      await request.ref.set({
        status: 'done',
        provider: PROVIDER,
        nodeCount: nodes.length,
        edgeCount: edges.length,
        ...(note ? { note } : {}),
        doneAtMs: Date.now(),
      }, { merge: true })
      results.push({ id: request.id, nodes: nodes.length, edges: edges.length, failed: failed.length })
    } catch (error) {
      await request.ref.set({
        status: 'error',
        error: clip(error.message || error, 300),
      }, { merge: true })
      results.push({ id: request.id, error: true })
    }
  }
  console.log(JSON.stringify({ provider: PROVIDER, pending: snap.size, results }))
  process.exit(0)
} catch (error) {
  console.error('[person] failed:', error.message)
  process.exit(1)
}
