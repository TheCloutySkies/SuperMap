/**
 * Turn one person investigation into case nodes and links. Pure: no network, no
 * Firebase, so it can be tested against saved answers.
 *
 * Four keyless public sources answer for one target: Keybase says which accounts
 * one person proves to own, GitHub and Reddit say what those accounts have done,
 * and Wikidata offers the real-world candidates a name might be. A link is only
 * ever `same-as` when a Keybase proof confirms it; a name that merely matches is
 * `related`, never an identification.
 *
 * Nothing here invents a coordinate: a place the profile states becomes a
 * location node with no position, and the case map places it only once the app
 * geocodes it.
 */
export const MAX_NODES = 60
export const MAX_EDGES = 80

const PERSON_ID = 'pp-person'
const MAX_PROOFS = 12
const MAX_ORGS = 6
const MAX_POSTS = 3
const MAX_CANDIDATES = 3

/** The services a Keybase proof names, as a person reads them. */
const PROOF_LABELS = {
  github: 'GitHub',
  reddit: 'Reddit',
  twitter: 'Twitter',
  hackernews: 'Hacker News',
  keybase: 'Keybase',
}

function clip(value, max = 180) {
  return String(value == null ? '' : value).trim().slice(0, max)
}

/**
 * Keybase answers a lookup with `them` as an array for a username and as an
 * object keyed by the address for an email; both carry the same person.
 */
function themOf(answer) {
  const them = answer?.them
  if (!them) return null
  if (Array.isArray(them)) return them[0] || null
  const first = Object.values(them)[0]
  return (Array.isArray(first) ? first[0] : first) || null
}

/** The accounts this person cryptographically proved to own. */
function proofsOf(them) {
  const summary = them?.proofs_summary
  const rows = Array.isArray(summary) ? summary : (summary?.all || [])
  const proofs = []
  for (const row of (Array.isArray(rows) ? rows : [])) {
    const service = clip(row?.proof_type, 24).toLowerCase()
    const handle = clip(row?.namwith_domain || row?.name || row?.username, 120)
    const url = clip(row?.service_url || row?.human_url || row?.proof_url, 500)
    if (!service || !url) continue
    proofs.push({ service, handle, url })
  }
  return proofs.slice(0, MAX_PROOFS)
}

/** Wikidata's search answer, or the reason it refused. */
function candidatesOf(answer) {
  if (!answer || typeof answer !== 'object') return []
  if (answer.error) {
    throw new Error(`Wikidata answered "${clip(answer.error?.info || answer.error?.code || 'an error', 80)}"`)
  }
  return Array.isArray(answer.search) ? answer.search : []
}

/**
 * @param {object} answers  the parsed answers, by source: keybase, github,
 *   githubOrgs, reddit, redditRecent, wikidata
 * @param {string} target   what was searched for, used when no source names it
 * @param {string} targetType  'username', 'email' or 'name'
 * @returns {{ nodes: object[], edges: object[] }} the case's items and links
 */
export function nodesFromPerson(answers = {}, target = '', targetType = 'username') {
  const nodes = []
  const edges = []
  const byId = new Map()

  function addNode(node) {
    if (!node || byId.has(node.id) || nodes.length >= MAX_NODES) return
    nodes.push(node)
    byId.set(node.id, node)
  }

  function addEdge(from, to, type, confidence, note) {
    if (edges.length >= MAX_EDGES || from === to) return
    if (!byId.has(from) || !byId.has(to)) return
    if (edges.some((edge) => edge.from === from && edge.to === to && edge.type === type)) return
    edges.push({ from, to, type, confidence, note })
  }

  // A source that answers with a refusal is a failed request, never a quiet
  // empty one: the panel must not show "nothing found" for a scan that never ran.
  const keybase = answers.keybase
  const keybaseCode = Number(keybase?.status?.code)
  if (keybase && Number.isFinite(keybaseCode) && keybaseCode !== 0 && keybaseCode !== 205) {
    throw new Error(`Keybase answered "${clip(keybase?.status?.name, 60) || keybaseCode}"`)
  }
  const them = keybaseCode === 0 ? themOf(keybase) : null

  const githubAnswer = answers.github && typeof answers.github === 'object' ? answers.github : null
  if (githubAnswer && !githubAnswer.login && githubAnswer.message) {
    throw new Error(`GitHub answered "${clip(githubAnswer.message, 80)}"`)
  }
  const github = githubAnswer?.login ? githubAnswer : null

  const redditAnswer = answers.reddit && typeof answers.reddit === 'object' ? answers.reddit : null
  if (redditAnswer && !redditAnswer.data && (redditAnswer.message || redditAnswer.error)) {
    throw new Error(`Reddit answered "${clip(redditAnswer.message || redditAnswer.error, 80)}"`)
  }
  const about = redditAnswer?.data && !redditAnswer.data.error ? redditAnswer.data : null

  const candidates = candidatesOf(answers.wikidata)
  if (!them && !github && !about && !candidates.length) return { nodes: [], edges: [] }

  const kbProfile = them?.profile || {}
  const displayName = clip(kbProfile.full_name || github?.name, 120)
  const handle = clip(
    them?.basename || github?.login || about?.name || (targetType === 'username' ? target : ''),
    120,
  )
  const title = displayName || handle || clip(target, 180) || 'Unnamed person'
  const proofs = proofsOf(them)
  const joined = github?.created_at
    ? clip(github.created_at, 10)
    : (Number(about?.created_utc) ? new Date(Number(about.created_utc) * 1000).toISOString().slice(0, 10) : '')
  const place = clip(kbProfile.location || github?.location, 120)
  const bio = clip(kbProfile.bio || github?.bio || about?.public_description, 300)
  const sources = [
    them ? 'Keybase' : '',
    github ? 'GitHub' : '',
    about ? 'Reddit' : '',
    candidates.length ? 'Wikidata' : '',
  ].filter(Boolean)

  addNode({
    id: PERSON_ID,
    kind: 'person',
    title,
    data: {
      source: 'Person investigation',
      ...(handle ? { handle } : {}),
      ...(bio ? { bio } : {}),
      ...(place ? { location: place } : {}),
      ...(joined ? { joined } : {}),
      ...(sources.length ? { profiles: sources.join(', ') } : {}),
      ...(Number.isFinite(Number(github?.public_repos)) ? { repos: String(Number(github.public_repos)) } : {}),
      ...(Number.isFinite(Number(github?.followers)) ? { followers: String(Number(github.followers)) } : {}),
      ...(Number.isFinite(Number(about?.total_karma)) ? { karma: String(Number(about.total_karma)) } : {}),
      ...(target ? { target: clip(target, 120) } : {}),
    },
    confidence: them ? 0.8 : 0.6,
    source: 'Person investigation',
    ref: them?.basename
      ? { url: `https://keybase.io/${encodeURIComponent(them.basename)}` }
      : github?.html_url
        ? { url: clip(github.html_url, 500) }
        : about?.name
          ? { url: `https://www.reddit.com/user/${encodeURIComponent(about.name)}` }
          : null,
  })

  if (place) {
    addNode({
      id: 'pp-place',
      kind: 'location',
      title: place,
      data: { source: 'Person investigation' },
      confidence: 0.5,
      source: 'Person investigation',
    })
    addEdge(PERSON_ID, 'pp-place', 'located-at', 0.5, 'Stated on the profile, not yet placed on the map.')
  }

  proofs.forEach((proof, index) => {
    const id = `pp-proof-${index}`
    addNode({
      id,
      kind: 'link',
      title: `${PROOF_LABELS[proof.service] || proof.service}: ${proof.handle || proof.url}`,
      data: {
        source: 'Keybase proof',
        service: proof.service,
        ...(proof.handle ? { handle: proof.handle } : {}),
      },
      confidence: 0.8,
      source: 'Keybase · proof',
      ref: { url: proof.url },
    })
    // A cryptographic proof is the only thing here that makes two accounts one
    // person, so it is the only place a `same-as` link is certain.
    addEdge(PERSON_ID, id, 'same-as', 0.8, 'Proved with a Keybase signature.')
  })

  const proved = (service, login) => proofs.some((proof) => proof.service === service
    && proof.handle
    && String(login || '')
    && proof.handle.toLowerCase().startsWith(String(login).toLowerCase()))

  if (github) {
    const provedGithub = proved('github', github.login)
    addNode({
      id: 'pp-github',
      kind: 'link',
      title: `github.com/${github.login}`,
      data: {
        source: 'GitHub',
        ...(github.company ? { company: clip(github.company, 120) } : {}),
        ...(Number.isFinite(Number(github.public_repos)) ? { repos: String(Number(github.public_repos)) } : {}),
      },
      confidence: provedGithub ? 0.9 : 0.6,
      source: 'GitHub · profile',
      ref: { url: clip(github.html_url || `https://github.com/${github.login}`, 500) },
    })
    addEdge(
      PERSON_ID,
      'pp-github',
      'same-as',
      provedGithub ? 0.9 : 0.6,
      provedGithub ? 'The handle is proved on Keybase.' : 'Found by the same handle, not proved.',
    )
  }

  for (const [index, org] of (Array.isArray(answers.githubOrgs) ? answers.githubOrgs : []).slice(0, MAX_ORGS).entries()) {
    const login = clip(org?.login, 60)
    if (!login) continue
    const id = `pp-gh-org-${index}`
    addNode({
      id,
      kind: 'org',
      title: login,
      data: {
        source: 'GitHub',
        ...(org?.description ? { summary: clip(org.description, 200) } : {}),
      },
      confidence: 0.7,
      source: 'GitHub · organisation',
      ref: { url: clip(org?.html_url || `https://github.com/${login}`, 500) },
    })
    addEdge(PERSON_ID, id, 'part-of', 0.7, 'A GitHub organisation the account belongs to.')
  }

  if (about) {
    const provedReddit = proved('reddit', about.name)
    addNode({
      id: 'pp-reddit',
      kind: 'link',
      title: `reddit.com/user/${about.name}`,
      data: {
        source: 'Reddit',
        ...(Number.isFinite(Number(about.total_karma)) ? { karma: String(Number(about.total_karma)) } : {}),
        ...(about.subreddit?.public_description ? { summary: clip(about.subreddit.public_description, 200) } : {}),
      },
      confidence: provedReddit ? 0.9 : 0.6,
      source: 'Reddit · profile',
      ref: { url: `https://www.reddit.com/user/${encodeURIComponent(about.name)}` },
    })
    addEdge(
      PERSON_ID,
      'pp-reddit',
      'same-as',
      provedReddit ? 0.9 : 0.6,
      provedReddit ? 'The handle is proved on Keybase.' : 'Found by the same handle, not proved.',
    )
  }

  const recent = answers.redditRecent?.data?.children
  for (const [index, child] of (Array.isArray(recent) ? recent.slice(0, MAX_POSTS) : []).entries()) {
    const post = child?.data
    const postTitle = clip(post?.title, 180)
    if (!postTitle) continue
    const id = `pp-reddit-post-${index}`
    addNode({
      id,
      kind: 'xpost',
      title: postTitle,
      data: {
        source: 'Reddit',
        ...(post?.subreddit ? { channel: `r/${clip(post.subreddit, 60)}` } : {}),
      },
      confidence: 0.6,
      source: 'Reddit · post',
      ref: post?.permalink ? { url: `https://www.reddit.com${clip(post.permalink, 300)}` } : null,
    })
    addEdge(PERSON_ID, id, 'mentions', 0.6, 'A post from the account.')
  }

  for (const [index, row] of candidates.slice(0, MAX_CANDIDATES).entries()) {
    const label = clip(row?.label, 120)
    if (!label) continue
    const qid = clip(row?.id, 24)
    const id = `pp-wikidata-${index}`
    addNode({
      id,
      kind: 'text',
      title: label,
      data: {
        source: 'Wikidata',
        ...(row?.description ? { summary: clip(row.description, 200) } : {}),
      },
      confidence: 0.4,
      source: 'Wikidata · candidate',
      ref: qid ? { url: `https://www.wikidata.org/wiki/${qid}` } : (row?.concepturi ? { url: clip(row.concepturi, 300) } : null),
    })
    addEdge(PERSON_ID, id, 'related', 0.4, 'A name match, not an identification.')
  }

  return { nodes: nodes.slice(0, MAX_NODES), edges: edges.slice(0, MAX_EDGES) }
}
