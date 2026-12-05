#!/usr/bin/env node
/**
 * Person investigation, in Actions, never on Render.
 *
 * Batman drops a handle, an email or a name into `scan_requests` with
 * `provider: 'person'`; this worker asks the keyless public sources — Keybase for
 * the accounts one person proves to own; GitHub, GitLab, Bluesky, Mastodon, Reddit
 * and the OpenPGP keyservers for those accounts; OpenAlex, Crossref and PubMed
 * for the work a name is credited on; Wikidata for the real-world candidates a
 * name matches; the site checks for the other sites the same handle answers on;
 * and XposedOrNot, Hudson Rock, the Wayback Machine and Hacker News for the
 * breaches, the infostealer logs, the archived captures and the posts — and
 * writes the case nodes and the links between them to `enrichment/{id}`, which
 * the rules keep private to the owner.
 *
 * Every source is keyless, so the job needs no secret of its own. It is passive:
 * public profiles and search endpoints only, nothing scanned, and the User-Agent
 * names the tool, which GitHub and Reddit ask for. The runner's own token lifts
 * GitHub's limit from 60 requests an hour to 5,000.
 *
 * WebFinger, RDAP and DNS are left out on purpose: each answers for a host or a
 * domain, and a handle, an address or a name never gives one.
 */
import { cert, initializeApp } from 'firebase-admin/app'
import { getFirestore, FieldValue } from 'firebase-admin/firestore'
import { runChecks } from './checks.mjs'
import { nodesFromPerson } from './person-map.mjs'

const PROVIDER = 'person'
const TIMEOUT_MS = 20 * 1000
const PROBE_TIMEOUT_MS = 12 * 1000
// The site list is a whole file, and a site's rule reads only its head.
const PROBE_MAX = 400 * 1000
const MAX_REQUESTS = 2
const USER_AGENT = 'SuperMap-Batman/1.0 (passive public profile lookup)'
const KEYBASE = 'https://keybase.io/_/api/1.0/user/lookup.json'
const GITHUB = 'https://api.github.com'
const WIKIDATA = 'https://www.wikidata.org/w/api.php'
const BLUESKY = 'https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile'
const MASTODON = 'https://mastodon.social/api/v1/accounts/lookup'
const GITLAB = 'https://gitlab.com/api/v4/users'
const OPENPGP = 'https://keys.openpgp.org/vks/v1/by-email'
const OPENALEX = 'https://api.openalex.org/authors'
const CROSSREF = 'https://api.crossref.org/works'
const PUBMED = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils'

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

/**
 * One GET, its body as text. A status in `missing` means "nothing published
 * there", not a failure: it answers null and the source is not marked skipped.
 */
async function getBody(url, headers = {}, missing = [404]) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const answer = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...headers },
      signal: controller.signal,
    })
    const text = await answer.text()
    if (missing.includes(answer.status)) return null
    if (!answer.ok) throw new Error(`${answer.status} ${clip(text, 120)}`)
    return text
  } finally {
    clearTimeout(timer)
  }
}

/** One JSON GET. A 404 is "no such account", not a failure: it answers null. */
async function getJson(url, headers = {}, missing = [404]) {
  const text = await getBody(url, headers, missing)
  return text ? JSON.parse(text) : null
}

/** One plain-text GET, for the keyserver that answers an armored key. */
async function getText(url) {
  return getBody(url, { Accept: 'text/plain' })
}

/**
 * One site check's answer, as the site checks read it: the status and the body
 * as text, cut at `PROBE_MAX` characters, which holds the whole site list and
 * every page a site asks about. A network failure throws, and the checks
 * record it against that one site.
 */
async function probe(url) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
  try {
    const answer = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
      },
      signal: controller.signal,
    })
    return { status: answer.status, text: (await answer.text()).slice(0, PROBE_MAX) }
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

      // A handle with a domain is already Bluesky's; a bare one is the hosted
      // default. Either way the account is a candidate, never an identification.
      await ask('bluesky', async () => {
        if (!handle) return null
        const actor = handle.includes('.') ? handle : `${handle}.bsky.social`
        return getJson(`${BLUESKY}?actor=${encodeURIComponent(actor)}`, {}, [400, 404])
      })

      // Mastodon's lookup reads whichever instance hosts the account; this asks
      // the largest one, so an account elsewhere is simply not found here.
      await ask('mastodon', async () => {
        if (!handle) return null
        return getJson(`${MASTODON}?acct=${encodeURIComponent(handle)}`)
      })

      await ask('gitlab', async () => {
        if (!handle) return null
        const found = await getJson(`${GITLAB}?username=${encodeURIComponent(handle)}`)
        return Array.isArray(found) ? found[0] || null : null
      })

      // A public key names the addresses its owner signed with, which is the one
      // thing an address proves on its own. The keyserver answers an armored key
      // as text, so only its presence is read here, never its contents.
      await ask('pgp', async () => {
        if (targetType !== 'email') return null
        const key = await getText(`${OPENPGP}/${encodeURIComponent(target)}`)
        return key && key.includes('BEGIN PGP PUBLIC KEY BLOCK') ? { found: true } : null
      })

      // A name is what the three scholarly indexes search. A handle is asked as
      // written and mostly finds nothing, which is the honest answer.
      const credit = targetType === 'username' ? (handle || target) : target
      await ask('openalex', async () => {
        const answer = await getJson(`${OPENALEX}?search=${encodeURIComponent(credit)}&per-page=3`)
        return Array.isArray(answer?.results) && answer.results.length ? answer : null
      })
      await ask('crossref', async () => {
        const query = new URLSearchParams({ 'query.author': credit, rows: '3' })
        const answer = await getJson(`${CROSSREF}?${query.toString()}`)
        return Array.isArray(answer?.message?.items) && answer.message.items.length ? answer : null
      })
      await ask('pubmed', async () => {
        const term = encodeURIComponent(`${credit}[Author]`)
        const found = await getJson(`${PUBMED}/esearch.fcgi?db=pubmed&retmode=json&retmax=3&term=${term}`)
        const ids = found?.esearchresult?.idlist
        if (!Array.isArray(ids) || !ids.length) return null
        // The search answers ids only; the summary is what gives a paper a title.
        const summary = await getJson(`${PUBMED}/esummary.fcgi?db=pubmed&retmode=json&id=${encodeURIComponent(ids.join(','))}`)
        return { ids, summary }
      })

      // A name is what Wikidata is good at; a handle is searched as written.
      const wikiSearch = targetType === 'username' ? (handle || target) : target
      await ask('wikidata', () => getJson(`${WIKIDATA}?action=wbsearchentities&format=json&language=en&limit=5&search=${encodeURIComponent(wikiSearch)}`))

      // The site checks answer beside the sources above: which other sites the
      // same handle is on, and what the breach, stealer, archive and Hacker News
      // APIs know. A site that fails is recorded and the rest still answer, so
      // nothing here is allowed to lose the person already found.
      await ask('checks', async () => {
        const checked = await runChecks({ target, targetType, request: probe })
        if (checked.skipped.length) {
          failed.push(...checked.skipped.slice(0, 6).map((row) => `checks ${clip(row.name, 40)}: ${clip(row.reason, 80)}`))
        }
        return checked.sites.length || checked.breaches || checked.stealers
          || checked.posts.length || checked.archive ? checked : null
      })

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
