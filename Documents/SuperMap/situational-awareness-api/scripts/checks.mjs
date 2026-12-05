/**
 * Site checks for one person: which of the sites worth asking answer for a
 * handle, and what four keyless public APIs know about an address, an account
 * or a domain. Pure: no Firebase, no clock of its own, no network — the worker
 * hands in one `request(url)` that answers `{ status, text }`, so every rule
 * here only reads an answer it was given.
 *
 * WhatsMyName carries the site list (CC BY-SA 4.0, Micah Hoffman), fetched
 * fresh each run and trimmed to the names below. Of its 600-odd sites, most
 * answer 200 for a handle that was never registered there, so a found site is
 * only a hint that the same handle is used elsewhere — `related`, never
 * `same-as` — and only the sites kept here are worth the request. Each rule is
 * the site's own: found when the status is its `e_code` and the body its
 * `e_string`; missing when the status is its `m_code` or the body its
 * `m_string`; anything else is skipped, never counted as a miss.
 *
 * The four APIs answer for what only they know: XposedOrNot names the breaches
 * an address was in, Hudson Rock the infostealer logs, the Wayback Machine's
 * index the captures of a site, and Hacker News what a handle posted. Nothing
 * here needs a login — no CLI tool, no API key, no page behind a wall — and a
 * source that fails is recorded in `skipped`, never allowed to lose the rest.
 */

export const WMN_DATA = 'https://raw.githubusercontent.com/WebBreacher/WhatsMyName/main/wmn-data.json'

/**
 * The sites worth one request each: each answered found for a real account and
 * missing for an invented one, so a wall, a form, or a page that says 200 for
 * every handle is not in this list. GitLab is left out on purpose: the API
 * source already answers for it, and one account is one node.
 */
export const SITE_NAMES = [
  'about.me', 'ArtStation', 'Bandcamp', 'Bio Site', 'Bugcrowd', 'carrd.co',
  'Codeforces', 'Coderwall', 'Codewars', 'Coub', 'Dailymotion', 'DeviantArt',
  'Disqus', 'Duolingo', 'Flickr', 'Gravatar', 'Instagram', 'itch.io', 'Kaggle',
  'Minds', 'Mixcloud', 'MyAnimeList', 'MySpace', 'ok.ru', 'OpenStreetMap',
  'Speaker Deck', 'Telegram', 'TikTok', 'Twitch', 'unsplash',
]

/** The few names a site writes in lowercase, as a person reads them. */
const SITE_LABELS = {
  'about.me': 'About.me',
  'carrd.co': 'Carrd',
  'ok.ru': 'OK.ru',
  unsplash: 'Unsplash',
}

const XPOSED = 'https://api.xposedornot.com/v1/check-email'
const HUDSON = 'https://cavalier.hudsonrock.com/api/json/v2/osint-tools'
const CDX = 'https://web.archive.org/cdx/search/cdx'
const HN = 'https://hn.algolia.com/api/v1/search'
const SKIP_PROTECTION = ['captcha', 'cloudflare', 'ddos-guard', 'akamai', 'anubis', 'user-auth']
const MAX_BODY = 20 * 1000
const MAX_POSTS = 5
const MAX_NAMES = 8
const BUDGET_MS = 30 * 1000
const CONCURRENCY = 5

function clip(value, max = 180) {
  return String(value == null ? '' : value).trim().slice(0, max)
}

/** A site that puts a wall or a human check before the profile is not asked. */
function protectedSite(site) {
  const rows = Array.isArray(site?.protection) ? site.protection : [site?.protection]
  return rows
    .map((row) => String(row == null ? '' : row).toLowerCase())
    .some((row) => SKIP_PROTECTION.some((word) => row.includes(word)))
}

/**
 * The sites of one WhatsMyName answer worth asking: the curated names only,
 * never one with a wall, a form, an invalid rule or no way to take a handle.
 *
 * @param {object} data  the parsed `wmn-data.json`
 * @param {string[]} names  the site names to keep
 * @returns {object[]} the entries, each as WhatsMyName wrote it
 */
export function siteEntries(data, names = SITE_NAMES) {
  const sites = Array.isArray(data?.sites) ? data.sites : []
  const wanted = new Set(names.map((name) => String(name).toLowerCase()))
  const taken = new Set()
  const kept = []
  for (const site of sites) {
    if (!site || typeof site !== 'object') continue
    const name = clip(site.name, 60)
    const key = name.toLowerCase()
    if (!name || !wanted.has(key) || taken.has(key)) continue
    if (!clip(site.uri_check, 500).includes('{account}')) continue
    if (!clip(site.e_string, 200)) continue
    if (site.valid === false || site.post_body || protectedSite(site)) continue
    taken.add(key)
    kept.push(site)
  }
  return kept
}

/** The handle a site is asked for: a site that says so strips a character. */
function accountFor(site, account) {
  const strip = String(site?.strip_bad_char || '')
  if (!strip || !account) return account
  const chars = strip.replace(/[\\\]^-]/g, '\\$&')
  return account.replace(new RegExp(`[${chars}]`, 'g'), '')
}

/** The address a site is asked on, or nothing when it cannot take a handle. */
function siteUri(site, account) {
  const pattern = [site?.uri_check, site?.url]
    .map((value) => clip(value, 500))
    .find((value) => value.includes('{account}'))
  return pattern ? pattern.replace(/\{account\}/g, encodeURIComponent(account)) : ''
}

/** The page a found site answers on, or nothing when it cannot take a handle. */
export function siteUrl(site, account) {
  const pattern = [site?.uri_pretty, site?.profile, site?.uri_check, site?.url]
    .map((value) => clip(value, 500))
    .find((value) => value.includes('{account}'))
  if (!pattern) return ''
  const url = pattern.replace(/\{account\}/g, encodeURIComponent(account))
  return /^https?:\/\//i.test(url) ? url : ''
}

/**
 * What one site's answer says: found only when the status is `e_code` and the
 * body carries `e_string`; missing when the status is `m_code` or the body
 * carries `m_string`; anything else is unknown, never a miss.
 *
 * @param {object} site  one WhatsMyName entry
 * @param {number} status  the answer's status
 * @param {string} body  the answer's body as text
 * @returns {'found'|'missing'|'unknown'}
 */
export function siteVerdict(site, status, body) {
  const code = Number(status)
  const text = String(body == null ? '' : body)
  const exists = clip(site?.e_string, 200)
  const missing = clip(site?.m_string, 200)
  if (Number(site?.e_code) === code && exists && text.includes(exists)) return 'found'
  if (Number(site?.m_code) === code) return 'missing'
  if (missing && text.includes(missing)) return 'missing'
  return 'unknown'
}

/** A site that only answers by status: one status has an account, one has not. */
function statusVerdict(answer, found, missing) {
  if (Number(answer?.status) === Number(found)) return 'found'
  if (Number(answer?.status) === Number(missing)) return 'missing'
  return 'unknown'
}

/**
 * The verified sites: each answered found for a real account and missing for an
 * invented one, so they are checked even when the list itself cannot be read.
 * Bitbucket and Docker Hub answer an API and show a page, so both are named.
 */
export const BUILTIN_SITES = [
  { name: 'Codeberg', url: 'https://codeberg.org/{account}', check: (answer) => statusVerdict(answer, 200, 404) },
  {
    name: 'Bitbucket',
    url: 'https://api.bitbucket.org/2.0/workspaces/{account}',
    profile: 'https://bitbucket.org/{account}/',
    // A workspace that exists answers 200; a closed one answers 403, not a miss.
    check: (answer) => statusVerdict(answer, 200, 404),
  },
  { name: 'Scratch', url: 'https://scratch.mit.edu/users/{account}/', check: (answer) => statusVerdict(answer, 200, 404) },
  { name: 'Dribbble', url: 'https://dribbble.com/{account}', check: (answer) => statusVerdict(answer, 200, 404) },
  { name: 'SoundCloud', url: 'https://soundcloud.com/{account}', check: (answer) => statusVerdict(answer, 200, 404) },
  { name: 'Vimeo', url: 'https://vimeo.com/{account}', check: (answer) => statusVerdict(answer, 200, 404) },
  { name: 'Lobsters', url: 'https://lobste.rs/~{account}', check: (answer) => statusVerdict(answer, 200, 404) },
  {
    name: 'Docker Hub',
    url: 'https://hub.docker.com/v2/users/{account}/',
    profile: 'https://hub.docker.com/u/{account}',
    check: (answer) => statusVerdict(answer, 200, 404),
  },
  {
    name: 'dev.to',
    url: 'https://dev.to/api/users/by_username?url={account}',
    profile: 'https://dev.to/{account}',
    check: (answer) => statusVerdict(answer, 200, 404),
  },
  {
    name: 'Lichess',
    url: 'https://lichess.org/api/user/{account}',
    profile: 'https://lichess.org/@/{account}',
    check: (answer) => statusVerdict(answer, 200, 404),
  },
  {
    name: 'Chess.com',
    url: 'https://api.chess.com/pub/player/{account}',
    profile: 'https://www.chess.com/member/{account}',
    check: (answer) => statusVerdict(answer, 200, 404),
  },
  {
    name: 'Wikipedia',
    url: 'https://en.wikipedia.org/w/api.php?action=query&list=users&ususers={account}&format=json',
    profile: 'https://en.wikipedia.org/wiki/User:{account}',
    check: (answer) => {
      const text = String(answer?.text || '')
      if (/"missing"/.test(text)) return 'missing'
      return Number(answer?.status) === 200 && /"userid"/.test(text) ? 'found' : 'unknown'
    },
  },
]

function labelOf(site) {
  const name = clip(site?.name, 60)
  return SITE_LABELS[name] || name
}

/** The curated list and the verified sites as one list, each site once. */
function withBuiltins(entries) {
  const taken = new Set(BUILTIN_SITES.map((site) => site.name.toLowerCase()))
  return [...entries.filter((site) => !taken.has(String(site?.name || '').toLowerCase())), ...BUILTIN_SITES]
}

/** Run the checks a few at a time, so 40 sites do not open 40 connections. */
async function forEachLimited(items, concurrency, run) {
  if (!items.length) return
  const width = Math.max(1, Math.min(Math.floor(Number(concurrency) || CONCURRENCY), items.length))
  let next = 0
  await Promise.all(Array.from({ length: width }, async () => {
    while (next < items.length) {
      const index = next
      next += 1
      await run(items[index], index)
    }
  }))
}

/** A built-in site's own rule, or a WhatsMyName entry's two strings. */
function verdict(site, answer) {
  if (typeof site?.check === 'function') {
    try {
      return site.check(answer) || 'unknown'
    } catch {
      return 'unknown'
    }
  }
  return siteVerdict(site, answer?.status, answer?.text)
}

/** A site name, not an address or a person: one dot, no spaces, no alias. */
function looksLikeDomain(value) {
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(String(value == null ? '' : value).trim())
}

/** A CDX stamp (`20200102030405`) as the date a person reads. */
function stamp(value) {
  const digits = String(value == null ? '' : value).replace(/\D/g, '').slice(0, 8)
  if (digits.length < 8) return ''
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`
}

/** The breaches an address was in, or null when it is in none of them. */
async function breachesOf(address, request) {
  const answer = await request(`${XPOSED}/${encodeURIComponent(address)}`)
  if (Number(answer?.status) === 404) return null
  if (Number(answer?.status) !== 200) throw new Error(`XposedOrNot answered ${answer?.status}.`)
  const found = JSON.parse(String(answer.text || ''))
  const rows = Array.isArray(found?.breaches) ? found.breaches.flat() : []
  const names = rows.map((row) => clip(row, 80)).filter(Boolean)
  if (!names.length) return null
  return { total: names.length, names: names.slice(0, MAX_NAMES) }
}

/** The infostealer logs that named an account, or null when none did. */
async function stealersOf(account, targetType, request) {
  const query = targetType === 'email'
    ? `search-by-email?email=${encodeURIComponent(account)}`
    : `search-by-username?username=${encodeURIComponent(account)}`
  const answer = await request(`${HUDSON}/${query}`)
  if (Number(answer?.status) === 404) return null
  // A reserved domain is refused, not found empty: a skip, never "nothing".
  if (Number(answer?.status) === 400) throw new Error('Hudson Rock will not search a reserved domain.')
  if (Number(answer?.status) !== 200) throw new Error(`Hudson Rock answered ${answer?.status}.`)
  const found = JSON.parse(String(answer.text || ''))
  const rows = Array.isArray(found?.stealers) ? found.stealers : []
  if (!rows.length) return null
  return { total: rows.length }
}

/** What a handle posted to Hacker News: the stories only, never a comment. */
async function postsOf(account, request) {
  const query = new URLSearchParams({
    tags: `story,author_${account}`,
    hitsPerPage: String(MAX_POSTS + 2),
  })
  const answer = await request(`${HN}?${query.toString()}`)
  if (Number(answer?.status) !== 200) throw new Error(`Hacker News answered ${answer?.status}.`)
  const found = JSON.parse(String(answer.text || ''))
  const hits = Array.isArray(found?.hits) ? found.hits : []
  return hits.map((hit) => {
    const title = clip(hit?.title, 180)
    const id = clip(hit?.objectID, 30)
    if (!title || !id) return null
    return {
      title,
      url: `https://news.ycombinator.com/item?id=${encodeURIComponent(id)}`,
      at: clip(hit?.created_at, 40),
    }
  }).filter(Boolean).slice(0, MAX_POSTS)
}

/** The first captures of a site in the Wayback Machine, or null for none. */
async function archiveOf(domain, request) {
  const query = new URLSearchParams({ url: domain, output: 'json', limit: '20' })
  const answer = await request(`${CDX}?${query.toString()}`)
  if (Number(answer?.status) === 404) return null
  if (Number(answer?.status) !== 200) throw new Error(`The Wayback Machine answered ${answer?.status}.`)
  const rows = JSON.parse(String(answer.text || ''))
  // The first row names the columns the captures follow.
  const captures = (Array.isArray(rows) ? rows.slice(1) : [])
    .filter((row) => Array.isArray(row) && row[1])
  if (!captures.length) return null
  return {
    count: captures.length,
    firstAt: stamp(captures[0][1]),
    lastAt: stamp(captures[captures.length - 1][1]),
  }
}

/**
 * Every check for one target, each source on its own: a site or an API that
 * fails is recorded in `skipped` and the rest still answer.
 *
 * @param {object} options
 * @param {string} options.target  the handle, address or name that was searched
 * @param {string} options.targetType  'username', 'email' or 'name'
 * @param {function} options.request  one GET, answering `{ status, text }`
 * @param {number} [options.budgetMs]  how long the whole run may take
 * @param {number} [options.concurrency]  how many site checks at once
 * @returns {Promise<object>} `{ sites, skipped, breaches, stealers, posts, archive }`
 */
export async function runChecks({
  target = '',
  targetType = 'username',
  request,
  budgetMs = BUDGET_MS,
  concurrency = CONCURRENCY,
} = {}) {
  if (typeof request !== 'function') throw new Error('A check needs one request(url).')
  const account = clip(target, 160)
  const deadline = Date.now() + Math.max(1, Number(budgetMs) || BUDGET_MS)
  const skipped = []
  const sites = []
  const ask = async (name, run) => {
    if (Date.now() >= deadline) {
      skipped.push({ name, reason: 'Out of time.' })
      return null
    }
    try {
      return await run()
    } catch (error) {
      skipped.push({ name, reason: clip(error?.message || error, 120) })
      return null
    }
  }

  // A site answers for a handle: an address or a name is not one. The four
  // APIs below answer for what they alone know, so they are asked instead.
  if (account && targetType === 'username') {
    const data = await ask('WhatsMyName', async () => {
      const answer = await request(WMN_DATA)
      if (Number(answer?.status) !== 200) throw new Error(`WhatsMyName answered ${answer?.status}.`)
      try {
        return JSON.parse(String(answer.text || ''))
      } catch {
        throw new Error('WhatsMyName answered a body that is not its JSON.')
      }
    })
    const entries = withBuiltins(data ? siteEntries(data) : [])
    // Each check files its own answer by its place in the list, so the found
    // sites stay in the order they were asked however the requests finish.
    const answered = new Array(entries.length)
    await forEachLimited(entries, concurrency, async (site, index) => {
      if (Date.now() >= deadline) {
        skipped.push({ name: site.name, reason: 'Out of time.' })
        return
      }
      const asked = accountFor(site, account)
      const uri = siteUri(site, asked)
      const url = siteUrl(site, asked)
      if (!uri || !url) {
        skipped.push({ name: site.name, reason: 'No page to check.' })
        return
      }
      try {
        const answer = await request(uri)
        const said = verdict(site, {
          status: Number(answer?.status),
          text: String(answer?.text == null ? '' : answer.text).slice(0, MAX_BODY),
        })
        if (said === 'unknown') {
          skipped.push({ name: site.name, reason: `Answered ${answer?.status}, which is neither a page nor a miss.` })
          return
        }
        answered[index] = {
          name: site.name,
          label: labelOf(site),
          url,
          found: said === 'found',
        }
      } catch (error) {
        skipped.push({ name: site.name, reason: clip(error?.message || error, 120) })
      }
    })
    sites.push(...answered.filter(Boolean))
  }

  const breaches = account.includes('@')
    ? await ask('XposedOrNot', () => breachesOf(account, request))
    : null
  const stealers = targetType === 'username' || targetType === 'email'
    ? await ask('Hudson Rock', () => stealersOf(account, targetType, request))
    : null
  const posts = targetType === 'username'
    ? ((await ask('Hacker News', () => postsOf(account, request))) || [])
    : []
  const archive = targetType !== 'name' && looksLikeDomain(account)
    ? await ask('Wayback', () => archiveOf(account, request))
    : null

  return { sites, skipped, breaches, stealers, posts, archive }
}
