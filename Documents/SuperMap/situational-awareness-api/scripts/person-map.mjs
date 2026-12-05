/**
 * Turn one person investigation into case nodes and links. Pure: no network, no
 * Firebase, so it can be tested against saved answers.
 *
 * Ten keyless public sources answer for one target: Keybase says which accounts
 * one person proves to own; GitHub, GitLab, Bluesky, Mastodon, Reddit and the
 * OpenPGP keyservers say what those accounts are; OpenAlex, Crossref and
 * PubMed say which work a name is credited on; and Wikidata offers the
 * real-world candidates a name might be.
 *
 * The site checks add what none of those say: the other sites the same handle
 * answers on, and the breaches, infostealer logs, archived captures and Hacker
 * News posts four keyless APIs name for an address, a login or a site. Each is
 * a hint beside the accounts, never an identification.
 *
 * An account is `same-as` only when a Keybase proof names the service, and at
 * 0.6 with "not proved" when it is only the same handle on another site. A
 * name, a paper or a site that merely matches is `related`, never `same-as`.
 *
 * Nothing here invents a coordinate: a place the profile states becomes a
 * location node with no position, and the case map places it only once the app
 * geocodes it.
 */
export const MAX_NODES = 100
export const MAX_EDGES = 140

const PERSON_ID = 'pp-person'
const MAX_PROOFS = 12
const MAX_ORGS = 6
const MAX_POSTS = 3
const MAX_CANDIDATES = 3
const MAX_AUTHORS = 3
const MAX_PAPERS = 3
const MAX_STUDIES = 3
const MAX_SITES = 12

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

/** Mastodon answers a note as HTML; the console reads it as text. */
function plain(value, max = 200) {
  return String(value == null ? '' : value)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z0-9]+;|&#\d+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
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
 *   githubOrgs, reddit, redditRecent, bluesky, mastodon, gitlab, pgp, openalex,
 *   crossref, pubmed, wikidata, checks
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

  // A source that answers 200 with a refusal is a failed request too: the
  // console must show "skipped", never a quiet "nothing found".
  const blueskyAnswer = answers.bluesky && typeof answers.bluesky === 'object' ? answers.bluesky : null
  if (blueskyAnswer && !blueskyAnswer.did && (blueskyAnswer.error || blueskyAnswer.message)) {
    throw new Error(`Bluesky answered "${clip(blueskyAnswer.message || blueskyAnswer.error, 80)}"`)
  }
  const bluesky = blueskyAnswer?.did ? blueskyAnswer : null

  const mastodonAnswer = answers.mastodon && typeof answers.mastodon === 'object' ? answers.mastodon : null
  if (mastodonAnswer && !mastodonAnswer.id && (mastodonAnswer.error || mastodonAnswer.message)) {
    throw new Error(`Mastodon answered "${clip(mastodonAnswer.error || mastodonAnswer.message, 80)}"`)
  }
  const mastodon = mastodonAnswer?.id ? mastodonAnswer : null

  const gitlabAnswer = answers.gitlab && typeof answers.gitlab === 'object' ? answers.gitlab : null
  if (gitlabAnswer && !gitlabAnswer.username && (gitlabAnswer.message || gitlabAnswer.error)) {
    throw new Error(`GitLab answered "${clip(gitlabAnswer.message || gitlabAnswer.error, 80)}"`)
  }
  const gitlab = gitlabAnswer?.username ? gitlabAnswer : null

  if (answers.openalex && typeof answers.openalex === 'object' && answers.openalex.error) {
    throw new Error(`OpenAlex answered "${clip(answers.openalex.error, 80)}"`)
  }
  const pgp = answers.pgp?.found ? true : null
  const authors = Array.isArray(answers.openalex?.results) ? answers.openalex.results : []
  const papers = Array.isArray(answers.crossref?.message?.items) ? answers.crossref.message.items : []
  const studies = Array.isArray(answers.pubmed?.ids) ? answers.pubmed.ids : []
  const candidates = candidatesOf(answers.wikidata)
  // The site checks answer for a handle, and four APIs beside them for what
  // only they know: each is a hint beside the accounts, never an identity.
  const checks = answers.checks && typeof answers.checks === 'object' ? answers.checks : null
  const checked = Array.isArray(checks?.sites) ? checks.sites : []
  const foundSites = checked.filter((site) => site?.found && /^https?:\/\//i.test(clip(site.url, 500)))
  const breaches = Number(checks?.breaches?.total) > 0 ? checks.breaches : null
  const stealers = Number(checks?.stealers?.total) > 0 ? checks.stealers : null
  const posts = (Array.isArray(checks?.posts) ? checks.posts : []).filter((post) => clip(post?.title, 180))
  const archive = Number(checks?.archive?.count) > 0 ? checks.archive : null
  const answered = [them, github, about, bluesky, mastodon, gitlab, pgp,
    authors.length, papers.length, studies.length, candidates.length,
    foundSites.length, breaches, stealers, posts.length, archive]
  if (answered.every((value) => !value)) return { nodes: [], edges: [] }

  const kbProfile = them?.profile || {}
  const displayName = clip(kbProfile.full_name || github?.name || gitlab?.name || bluesky?.displayName, 120)
  const handle = clip(
    them?.basename || github?.login || about?.name || (targetType === 'username' ? target : ''),
    120,
  )
  const title = displayName || handle || clip(target, 180) || 'Unnamed person'
  const proofs = proofsOf(them)
  // Every profile dates itself the same way, so the earliest stated join is
  // the account's own, not the one a source happens to answer first.
  const joined = [
    github?.created_at,
    gitlab?.created_at,
    bluesky?.createdAt,
    mastodon?.created_at,
  ].map((value) => clip(value, 10)).find(Boolean)
    || (Number(about?.created_utc) ? new Date(Number(about.created_utc) * 1000).toISOString().slice(0, 10) : '')
  const place = clip(kbProfile.location || github?.location || gitlab?.location, 120)
  const bio = clip(
    kbProfile.bio || github?.bio || gitlab?.bio || bluesky?.description || plain(mastodon?.note),
    300,
  )
  const sources = [
    them ? 'Keybase' : '',
    github ? 'GitHub' : '',
    gitlab ? 'GitLab' : '',
    bluesky ? 'Bluesky' : '',
    mastodon ? 'Mastodon' : '',
    about ? 'Reddit' : '',
    pgp ? 'OpenPGP' : '',
    authors.length ? 'OpenAlex' : '',
    papers.length ? 'Crossref' : '',
    studies.length ? 'PubMed' : '',
    candidates.length ? 'Wikidata' : '',
    foundSites.length ? 'Site checks' : '',
    breaches ? 'XposedOrNot' : '',
    stealers ? 'Hudson Rock' : '',
    posts.length ? 'Hacker News' : '',
    archive ? 'Wayback' : '',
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
      ...(foundSites.length
        ? { sites: `${Math.min(foundSites.length, MAX_SITES)} of ${checked.length}` }
        : {}),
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

  // An account on a site Keybase does not prove is a candidate: the same handle
  // elsewhere is a hint, so it is 0.6 and its note says it is not proved.
  if (bluesky) {
    const actor = clip(bluesky.handle || bluesky.did, 120)
    const signedBluesky = proved('bluesky', actor)
    addNode({
      id: 'pp-bluesky',
      kind: 'link',
      title: `bsky.app/profile/${actor}`,
      data: {
        source: 'Bluesky',
        ...(bluesky.description ? { summary: clip(bluesky.description, 200) } : {}),
        ...(Number.isFinite(Number(bluesky.followersCount)) ? { followers: String(Number(bluesky.followersCount)) } : {}),
      },
      confidence: signedBluesky ? 0.9 : 0.6,
      source: 'Bluesky · profile',
      ref: { url: `https://bsky.app/profile/${encodeURIComponent(actor)}` },
    })
    addEdge(
      PERSON_ID,
      'pp-bluesky',
      'same-as',
      signedBluesky ? 0.9 : 0.6,
      signedBluesky ? 'The handle is proved on Keybase.' : 'Found by the same handle, not proved.',
    )
  }

  if (mastodon) {
    const actor = clip(mastodon.acct || mastodon.username, 120)
    const signedMastodon = proved('mastodon', mastodon.username)
    addNode({
      id: 'pp-mastodon',
      kind: 'link',
      title: `mastodon.social/@${actor}`,
      data: {
        source: 'Mastodon',
        ...(plain(mastodon.note) ? { summary: plain(mastodon.note) } : {}),
        ...(Number.isFinite(Number(mastodon.followers_count)) ? { followers: String(Number(mastodon.followers_count)) } : {}),
      },
      confidence: signedMastodon ? 0.9 : 0.6,
      source: 'Mastodon · profile',
      ref: { url: clip(mastodon.url || `https://mastodon.social/@${actor}`, 500) },
    })
    addEdge(
      PERSON_ID,
      'pp-mastodon',
      'same-as',
      signedMastodon ? 0.9 : 0.6,
      signedMastodon ? 'The handle is proved on Keybase.' : 'Found by the same handle, not proved.',
    )
  }

  if (gitlab) {
    const login = clip(gitlab.username, 60)
    const signedGitLab = proved('gitlab', login)
    addNode({
      id: 'pp-gitlab',
      kind: 'link',
      title: `gitlab.com/${login}`,
      data: {
        source: 'GitLab',
        ...(gitlab.bio ? { summary: clip(gitlab.bio, 200) } : {}),
        ...(gitlab.location ? { location: clip(gitlab.location, 120) } : {}),
      },
      confidence: signedGitLab ? 0.9 : 0.6,
      source: 'GitLab · profile',
      ref: { url: clip(gitlab.web_url || `https://gitlab.com/${login}`, 500) },
    })
    addEdge(
      PERSON_ID,
      'pp-gitlab',
      'same-as',
      signedGitLab ? 0.9 : 0.6,
      signedGitLab ? 'The handle is proved on Keybase.' : 'Found by the same handle, not proved.',
    )
  }

  // A published key names the addresses its owner signed with, which is the one
  // thing an address proves on its own — but it is still not an identification.
  if (pgp) {
    addNode({
      id: 'pp-pgp',
      kind: 'link',
      title: `OpenPGP key for ${clip(target, 120) || 'the address'}`,
      data: { source: 'keys.openpgp.org' },
      confidence: 0.5,
      source: 'OpenPGP · keyserver',
      ref: { url: `https://keys.openpgp.org/search?q=${encodeURIComponent(target)}` },
    })
    addEdge(PERSON_ID, 'pp-pgp', 'related', 0.5, 'A published key for the address, not an identification.')
  }

  // The three scholarly indexes answer for a name, not for a handle: every hit
  // is a candidate or a paper the name is credited on, so all of it is low.
  for (const [index, row] of authors.slice(0, MAX_AUTHORS).entries()) {
    const label = clip(row?.display_name, 120)
    if (!label) continue
    const id = `pp-openalex-${index}`
    addNode({
      id,
      kind: 'text',
      title: label,
      data: {
        source: 'OpenAlex',
        ...(Number.isFinite(Number(row?.works_count)) ? { works: String(Number(row.works_count)) } : {}),
        ...(Number.isFinite(Number(row?.cited_by_count)) ? { citations: String(Number(row.cited_by_count)) } : {}),
        ...(row?.orcid ? { orcid: clip(row.orcid, 80) } : {}),
      },
      confidence: 0.4,
      source: 'OpenAlex · candidate',
      ref: row?.id ? { url: clip(row.id, 300) } : null,
    })
    addEdge(PERSON_ID, id, 'related', 0.4, 'A name match in the author index, not an identification.')
  }

  for (const [index, row] of papers.slice(0, MAX_PAPERS).entries()) {
    const paperTitle = clip(Array.isArray(row?.title) ? row.title[0] : row?.title, 180)
    if (!paperTitle) continue
    const id = `pp-crossref-${index}`
    const doi = clip(row?.DOI, 120)
    const url = clip(doi ? `https://doi.org/${doi}` : row?.URL, 300)
    addNode({
      id,
      kind: 'link',
      title: paperTitle,
      data: {
        source: 'Crossref',
        ...(doi ? { doi } : {}),
      },
      confidence: 0.4,
      source: 'Crossref · paper',
      ref: url ? { url } : null,
    })
    addEdge(PERSON_ID, id, 'related', 0.4, 'A paper credited to this name, not an identification.')
  }

  for (const [index, pmid] of studies.slice(0, MAX_STUDIES).entries()) {
    const row = answers.pubmed?.summary?.result?.[pmid]
    const studyTitle = clip(row?.title, 180) || `PubMed ${clip(pmid, 20)}`
    const id = `pp-pubmed-${index}`
    addNode({
      id,
      kind: 'link',
      title: studyTitle,
      data: {
        source: 'PubMed',
        ...(row?.source ? { journal: clip(row.source, 80) } : {}),
        ...(row?.pubdate ? { published: clip(row.pubdate, 40) } : {}),
      },
      confidence: 0.4,
      source: 'PubMed · paper',
      ref: { url: `https://pubmed.ncbi.nlm.nih.gov/${encodeURIComponent(clip(pmid, 20))}/` },
    })
    addEdge(PERSON_ID, id, 'related', 0.4, 'A paper credited to this name, not an identification.')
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

  // A site that answers the same handle is a hint, never an identification:
  // each one is `related` at 0.6, and only the first few are filed.
  for (const [index, site] of foundSites.slice(0, MAX_SITES).entries()) {
    const url = clip(site.url, 500)
    const name = clip(site.name, 60)
    const id = `pp-check-${index}`
    addNode({
      id,
      kind: 'link',
      title: `${clip(site.label, 60) || name}: ${clip(target, 120)}`,
      data: {
        source: 'Site check',
        ...(name ? { site: name } : {}),
      },
      confidence: 0.6,
      source: `Site check · ${name || 'a site'}`,
      ref: { url },
    })
    addEdge(PERSON_ID, id, 'related', 0.6, 'The same handle answers on another site, not proved.')
  }

  if (breaches) {
    const total = Number(breaches.total)
    const names = Array.isArray(breaches.names) ? breaches.names : []
    addNode({
      id: 'pp-breaches',
      kind: 'text',
      title: `${total} breach${total === 1 ? '' : 'es'} name${total === 1 ? 's' : ''} this ${targetType === 'email' ? 'address' : 'account'}`,
      data: {
        source: 'XposedOrNot',
        ...(names.length ? { summary: clip(names.join(', '), 200) } : {}),
      },
      confidence: 0.5,
      source: 'XposedOrNot · breach',
      ref: { url: 'https://xposedornot.com/' },
    })
    addEdge(PERSON_ID, 'pp-breaches', 'related', 0.5, 'A breach names an address, not the person behind it.')
  }

  if (stealers) {
    const total = Number(stealers.total)
    addNode({
      id: 'pp-stealers',
      kind: 'text',
      title: `${total} infostealer log${total === 1 ? '' : 's'} name${total === 1 ? 's' : ''} this login`,
      data: { source: 'Hudson Rock' },
      confidence: 0.5,
      source: 'Hudson Rock · stealer',
      ref: { url: 'https://cavalier.hudsonrock.com/' },
    })
    addEdge(PERSON_ID, 'pp-stealers', 'related', 0.5, 'A stolen credential names a login, not the person.')
  }

  for (const [index, post] of posts.slice(0, MAX_POSTS).entries()) {
    const title = clip(post.title, 180)
    if (!title) continue
    const id = `pp-hn-post-${index}`
    addNode({
      id,
      kind: 'xpost',
      title,
      data: {
        source: 'Hacker News',
        ...(post.at ? { published: clip(post.at, 40) } : {}),
      },
      confidence: 0.6,
      source: 'Hacker News · post',
      ref: post.url ? { url: clip(post.url, 500) } : null,
    })
    addEdge(PERSON_ID, id, 'mentions', 0.6, 'A post from an account of the same handle, not proved.')
  }

  if (archive) {
    addNode({
      id: 'pp-archive',
      kind: 'text',
      title: 'The Wayback Machine archived this site',
      data: {
        source: 'Wayback Machine',
        ...(Number(archive.count) ? { captures: String(Number(archive.count)) } : {}),
        ...(archive.firstAt ? { first: clip(archive.firstAt, 40) } : {}),
      },
      confidence: 0.4,
      source: 'Wayback · capture',
      ref: { url: `https://web.archive.org/web/*/${encodeURIComponent(clip(target, 120))}` },
    })
    addEdge(PERSON_ID, 'pp-archive', 'related', 0.4, 'An archived page names a site, not the person behind it.')
  }

  return { nodes: nodes.slice(0, MAX_NODES), edges: edges.slice(0, MAX_EDGES) }
}
