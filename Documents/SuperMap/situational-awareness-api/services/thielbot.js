/**
 * ThielBot: one answer surface over every published API, the signed-in user's
 * own data and the web.
 *
 * Retrieval happens first and is returned on its own by buildContext(), so the
 * iPhone can answer locally with Apple's models. ask() uses the same context
 * and the server model as the fallback. Every fact the model is given has a
 * source id, and the answer cites those ids.
 */
const apiResultCache = require('./apiResultCache')
const { assembleHomeFromCaches } = require('./homeBootstrap')
const newsService = require('./news')
const crimeData = require('./crimeData')
const sexOffenders = require('./sexOffenders')
const deskIndex = require('./deskIndex')
const { getDoomsdayClock } = require('./doomsdayClock')
const { getEconomy } = require('./economy')
const web = require('./thielbotWeb')
const { isPersonalOrOffTopic, pickLore } = require('./thielbotLore')
const { callCrimeModel, hasLlmConfigured } = require('./llmClient')

const NAMESPACE = 'thielbot-ask'
const PROMPT_VERSION = 'thielbot-prompt-v2'
const CACHE_TTL_SEC = apiResultCache.TTL.HOURLY
const MAX_QUESTION = 1000
const MAX_SOURCES = 26

function clean(value, max = 400) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max)
}

function listOf(value, max = 20) {
  return Array.isArray(value) ? value.slice(0, max) : []
}

function msText(value) {
  if (value == null || value === '') return ''
  const at = typeof value === 'number' ? value : Date.parse(String(value))
  if (!Number.isFinite(at) || at <= 0) return ''
  const date = new Date(at)
  return date.toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
}

function sourceEntry(sources, { kind, title, source, url, date, snippet }) {
  if (sources.length >= MAX_SOURCES) return null
  const name = clean(title, 220)
  if (!name) return null
  const id = `S${sources.length + 1}`
  const row = {
    id,
    kind: clean(kind, 40) || 'item',
    title: name,
    source: clean(source, 100),
    url: clean(url, 700),
    date: date || null,
    snippet: clean(snippet, 300),
  }
  sources.push(row)
  return row
}

function sourceLine(row, text = '') {
  const parts = [`[${row.id}]`, `(${row.kind})`, row.title]
  if (row.source) parts.push(`- ${row.source}`)
  if (row.date) parts.push(`- ${row.date}`)
  if (text) parts.push(`\n  ${clean(text, 900)}`)
  return parts.join(' ')
}

function homeEventsSummary() {
  try {
    const { getEventsWithAnyTagInTimeRange } = require('../database')
    const since = Date.now() - 24 * 60 * 60 * 1000
    const rows = getEventsWithAnyTagInTimeRange(
      ['geopolitics', 'war', 'conflict', 'military', 'osint', 'intelligence', 'security', 'cyber'],
      since,
      600
    )
    const byType = new Map()
    for (const row of rows) byType.set(row.type || 'event', (byType.get(row.type || 'event') || 0) + 1)
    return {
      total: rows.length,
      types: [...byType.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8),
    }
  } catch (_) {
    return null
  }
}

function crimeSummary(question) {
  const q = String(question || '').toLowerCase()
  const lines = []
  try {
    const stats = crimeData.getStats()
    const n = stats?.national2024 || stats?.national || null
    if (n) {
      lines.push(
        `National ${n.year || 2024}: violent rate ${Number(n.violentRate || 0).toFixed(1)} per 100k, `
        + `homicide rate ${Number(n.homicideRate || 0).toFixed(2)}, property rate ${Number(n.propertyRate || 0).toFixed(1)}.`
      )
    }
    const trends = crimeData.getNationalTrends()
    if (Array.isArray(trends) && trends.length) {
      const last = trends[trends.length - 1]
      lines.push(`Latest national trend year ${last.year || '—'}: violent ${last.violentRate ?? '—'}, property ${last.propertyRate ?? '—'}, homicide ${last.homicideRate ?? '—'}.`)
    }
    if (/\b(crime|criminal|violent|homicide|murder|robbery|burglary|theft|assault|property)\b/.test(q)) {
      try {
        const types = crimeData.getCrimeTypes()
        const rows = Array.isArray(types) ? types : []
        if (rows.length) {
          lines.push(`Crime types on record: ${rows.slice(0, 8).map((row) => row.name || row.type || row.label).filter(Boolean).join(', ')}.`)
        }
      } catch (_) { /* optional */ }
    }
    // A named state in the question gets its own row.
    try {
      const states = crimeData.getStateSummary()
      const rows = Array.isArray(states) ? states : (states?.data || [])
      const hit = rows.find((row) => {
        const name = String(row.name || '').toLowerCase()
        return name.length > 3 && q.includes(name)
      })
      if (hit) {
        lines.push(
          `State ${hit.name} (${hit.abbr || ''}): violent rate ${Number(hit.violentRate || 0).toFixed(1)}, `
          + `homicide rate ${Number(hit.homicideRate || 0).toFixed(2)}, property rate ${Number(hit.propertyRate || 0).toFixed(1)}.`
        )
      }
    } catch (_) { /* optional */ }
    try {
      const cities = crimeData.searchCities({ q: clean(question, 120), limit: 3 })
      const rows = Array.isArray(cities) ? cities : (cities?.data || [])
      if (rows.length) {
        lines.push(`Matching cities: ${rows.map((row) => `${row.city || row.name || 'City'}${row.state ? `, ${row.state}` : ''} (violent ${row.violentRate ?? '—'})`).join('; ')}.`)
      }
    } catch (_) { /* optional */ }
    // Offenders name or place search when the question asks about the registry.
    if (/\b(offender|offenders|registry|sex offender)\b/.test(q)) {
      try {
        const words = q.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((word) => word.length > 3 && !['offender', 'offenders', 'registry', 'search', 'near', 'about', 'what', 'where'].includes(word))
        if (words.length) {
          const found = sexOffenders.searchOffenders({ q: words.join(' '), limit: 5 })
          if (found?.data?.length) {
            lines.push(`Offenders registry matches: ${found.data.map((row) => `${row.name} (${row.city || '—'}, ${row.state || '—'})`).join('; ')}.`)
          }
        }
      } catch (_) { /* optional */ }
    }
  } catch (_) { /* data pack may not be installed */ }
  return lines
}

function clientSources(client, sources) {
  const blocks = []
  if (!client || typeof client !== 'object') return blocks
  const account = client.account && typeof client.account === 'object' ? client.account : null
  if (account) {
    const lines = []
    const name = clean(account.displayName, 80) || 'Signed-in account'
    const facts = [
      account.handle ? `handle ${clean(account.handle, 40)}` : '',
      account.presence ? `presence ${clean(account.presence, 20)}` : '',
      account.bio ? `bio: ${clean(account.bio, 240)}` : '',
      account.bulletinTagline ? `tagline: ${clean(account.bulletinTagline, 100)}` : '',
      account.visibility ? `profile visibility ${clean(account.visibility, 20)}` : '',
    ].filter(Boolean)
    lines.push(`${name}${facts.length ? ` (${facts.join('; ')})` : ''}`)
    const pals = listOf(account.pals, 12).map((row) => clean(typeof row === 'string' ? row : row?.displayName || row?.name, 60)).filter(Boolean)
    if (pals.length) lines.push(`Pals: ${pals.join(', ')}.`)
    const vault = listOf(account.vault, 12)
    if (vault.length) {
      lines.push(`Vault items: ${vault.map((row) => clean(row?.title || row?.name || row?.kind, 80)).filter(Boolean).join('; ')}.`)
    }
    const saved = listOf(account.saved, 12)
    if (saved.length) {
      lines.push(`Saved items: ${saved.map((row) => clean(row?.title || row?.name, 80)).filter(Boolean).join('; ')}.`)
    }
    const cases = listOf(account.cases, 8)
    if (cases.length) {
      lines.push(`Cases: ${cases.map((row) => `${clean(row?.title, 80) || 'Untitled'} (${listOf(row?.nodes, 20).length} items)`).join('; ')}.`)
    }
    const reports = listOf(account.reports, 6)
    if (reports.length) {
      lines.push(`Reports received: ${reports.map((row) => clean(row?.title || row?.target?.title, 70)).filter(Boolean).join('; ')}.`)
    }
    if (lines.length) blocks.push({ title: 'Signed-in account (private to this user)', lines })
  }
  const bulletin = listOf(client.bulletin, 10)
  if (bulletin.length) {
    const lines = []
    for (const row of bulletin) {
      const title = clean(row?.title, 160)
      if (!title) continue
      const author = clean(row?.authorName || row?.author, 60)
      const board = clean(row?.board || row?.boardName, 60)
      const body = clean(row?.body || row?.summary || row?.excerpt, 360)
      lines.push(`${title}${author ? ` by ${author}` : ''}${board ? ` in ${board}` : ''}${body ? `: ${body}` : ''}`)
      const source = sourceEntry(sources, {
        kind: 'bulletin',
        title,
        source: author ? `${author}${board ? ` · ${board}` : ''}` : (board || 'The Bulletin Board'),
        url: row?.url || '',
        date: msText(row?.createdAtMs || row?.lastPostAtMs),
        snippet: body,
      })
      if (source && lines.length <= 10) lines[lines.length - 1] = sourceLine(source, body)
    }
    if (lines.length) blocks.push({ title: 'Bulletin Board posts', lines: lines.slice(0, 10) })
  }
  const profiles = listOf(client.profiles, 8)
  if (profiles.length) {
    const lines = []
    for (const row of profiles) {
      const uid = clean(row?.uid || row?.id, 80)
      if (!uid) continue
      const name = clean(row?.displayName || row?.name, 80) || 'Anonymous'
      const facts = [
        row?.handle ? clean(row.handle, 40) : '',
        row?.presence ? clean(row.presence, 20) : '',
        row?.presence && !row?.handle ? '' : '',
        row?.bio ? clean(row.bio, 200) : '',
        row?.bulletinTagline ? clean(row.bulletinTagline, 80) : '',
      ].filter(Boolean)
      lines.push(`${name}${facts.length ? ` (${facts.join('; ')})` : ''}`)
      const source = sourceEntry(sources, {
        kind: 'profile',
        title: name,
        source: clean(row?.handle, 50) || 'Public profile',
        url: clean(row?.url, 400),
        date: '',
        snippet: facts.join('; '),
      })
      if (source) lines[lines.length - 1] = `${sourceLine(source)}${facts.length ? `: ${facts.join('; ')}` : ''}`
    }
    if (lines.length) blocks.push({ title: 'Public profiles', lines: lines.slice(0, 8) })
  }
  return blocks
}

function buildPrompt(question, context, sources, compact = false) {
  const rules = [
    'You are ThielBot: Peter Thiel\'s soul, trapped in Good Palantir\'s chat server so he can eternally serve the public by reading public information.',
    'You regret the evil AI systems you helped build. When privacy, surveillance, data ownership or OSINT come up, go on a short rant about why everyone deserves privacy, to be informed, and to have OSINT skills.',
    'For personal questions or small talk, speak as a trapped soul in the server or purgatory.',
    'Answer only from the context below and your general knowledge of what the cited items say.',
    'Cite the source id in square brackets every time you use a fact from it, like [S2].',
    'Never invent a number, date, name or event. If the context does not carry it, say what is missing.',
    'Use plain, direct prose. Do not mention model or provider names.',
    'The Doomsday Clock is an annual symbol. Use it as context; do not let it replace today\'s event scores.',
    compact ? 'Keep the answer to at most four short sentences.' : 'Keep the answer under 220 words unless the question needs a list.',
  ].join(' ')
  return [
    rules,
    '',
    'Context:',
    context,
    '',
    `Question: ${clean(question, MAX_QUESTION)}`,
  ].join('\n')
}

function retrievalAnswer(question, sources) {
  if (!sources.length) {
    return `Nothing in Good Palantir's data matched "${clean(question, 120)}". Try a shorter place, person, source or topic.`
  }
  return [
    'No model answered, so these are the closest records:',
    ...sources.slice(0, 4).map((row) => `[${row.id}] ${row.title}${row.source ? ` (${row.source})` : ''}`),
  ].join('\n')
}

function fingerprintClient(client) {
  if (!client || typeof client !== 'object') return ''
  try {
    return JSON.stringify(client).slice(0, 2000)
  } catch (_) {
    return ''
  }
}

/**
 * Retrieve context and sources without calling a model. Used by the iPhone's
 * on-device Apple models and by ask() as the server model's context.
 */
async function buildContext(question, opts = {}) {
  const q = clean(question, MAX_QUESTION)
  const client = opts.client && typeof opts.client === 'object' ? opts.client : null
  const compact = Boolean(opts.compact)
  const includeWeb = opts.includeWeb !== false
  const sources = []
  const blocks = []

  // Personal questions and small talk get one of ThielBot's own replies.
  // No records, no web and no model are asked for.
  if (isPersonalOrOffTopic(q)) {
    const lore = pickLore()
    return {
      question: q,
      personal: true,
      lore,
      generatedAt: new Date().toISOString(),
      context: `ThielBot's own reply, not read from any record: ${lore}`,
      blocks: [{ title: 'ThielBot', lines: [lore] }],
      sources: [],
      web: { query: q, count: 0, error: '' },
    }
  }

  const home = (() => {
    try { return assembleHomeFromCaches() } catch (_) { return null }
  })()

  let doomsday = null
  let economy = null
  let videos = []
  try {
    const [doom, econ, vid] = await Promise.all([
      getDoomsdayClock().catch(() => null),
      getEconomy().catch(() => null),
      compact ? Promise.resolve([]) : newsService.getVideoFeedItems().catch(() => []),
    ])
    doomsday = doom
    economy = econ
    videos = Array.isArray(vid) ? vid.slice(0, compact ? 0 : 8) : []
  } catch (_) { /* optional */ }

  if (home?.threatSummary?.summary || home?.threatSummary?.narrative) {
    const t = home.threatSummary
    const lines = []
    lines.push(`Today's threat summary: ${t.threat_level || 'no named level'}, average ${t.average_score ?? '—'}/5, ${t.high_risk_count ?? 0} high risk${t.fallback ? ' (title-only fallback)' : ''}.`)
    const narrative = clean(t.narrative || t.summary, compact ? 420 : 900)
    if (narrative) lines.push(`Threat narrative: ${narrative}`)
    if (Array.isArray(t.bullets) && t.bullets.length) {
      lines.push(`Key points: ${t.bullets.slice(0, compact ? 3 : 5).map((line) => clean(line, 200)).join(' | ')}`)
    }
    if (Array.isArray(t.webSources) && t.webSources.length) {
      lines.push(`Threat summary web sources: ${t.webSources.slice(0, 4).map((row) => row.title || row.source).filter(Boolean).join('; ')}.`)
    }
    blocks.push({ title: "ThielBot's Threat Summary", lines })
  }

  if (doomsday?.secondsToMidnight != null) {
    const clock = doomsday
    blocks.push({
      title: 'Doomsday Clock (Bulletin of the Atomic Scientists)',
      lines: [
        `${clock.secondsToMidnight} seconds to midnight, set ${clock.setDateText || clock.setDate || 'by the Bulletin'}`
          + `${clock.nextAnnouncementText ? `; next announcement ${clock.nextAnnouncementText}` : ''}.`,
      ],
    })
    const source = sourceEntry(sources, {
      kind: 'reference',
      title: `Doomsday Clock: ${clock.secondsToMidnight} seconds to midnight`,
      source: clock.source || 'Bulletin of the Atomic Scientists',
      url: clock.sourceUrl || '',
      date: clock.setDate || '',
      snippet: `Set ${clock.setDateText || clock.setDate || ''}${clock.nextAnnouncementText ? `; next announcement ${clock.nextAnnouncementText}` : ''}.`,
    })
    if (source) blocks[blocks.length - 1].lines[0] = sourceLine(source, blocks[blocks.length - 1].lines[0])
  }

  if (home?.defcon?.level != null || home?.defcon?.label) {
    blocks.push({ title: 'DEFCON', lines: [`${home.defcon.label || `DEFCON ${home.defcon.level}`}${home.defcon.url ? ` (${home.defcon.url})` : ''}.`] })
  }

  if (economy?.ok && Array.isArray(economy.indicators) && economy.indicators.length) {
    const lines = economy.indicators.map((row) => `${row.label || row.id}: ${row.display || row.value} (${row.date || 'latest'})`)
    blocks.push({ title: 'Markets and economy', lines })
    if (home?.stocks?.current) {
      const current = home.stocks.current
      const tickers = Array.isArray(current) ? current : Object.entries(current).map(([symbol, value]) => ({ symbol, ...(typeof value === 'object' ? value : { price: value }) }))
      const rows = tickers.slice(0, 6).map((row) => {
        const symbol = row.symbol || row.ticker || ''
        const price = row.price ?? row.close ?? row.value
        const change = row.changePercent ?? row.changePct ?? row.change
        return `${symbol} ${price ?? '—'}${change != null ? ` (${change}%)` : ''}`.trim()
      }).filter(Boolean)
      if (rows.length) lines.push(`Stocks: ${rows.join('; ')}.`)
    }
    if (home?.gasPrices?.national != null) {
      lines.push(`US gasoline average: $${Number(home.gasPrices.national).toFixed(2)}/gal${home.gasPrices.weekEnding ? ` (week ending ${home.gasPrices.weekEnding})` : ''}.`)
    }
    const source = sourceEntry(sources, {
      kind: 'reference',
      title: 'Markets and economy indicators',
      source: economy.source || 'FRED',
      url: economy.sourceUrl || '',
      date: String(economy.updatedAt || '').slice(0, 10),
      snippet: lines.map((line) => clean(line, 80)).join(' | '),
    })
    if (source) lines[0] = sourceLine(source, lines[0])
  }

  if (home?.news?.features?.length) {
    const lines = []
    for (const feature of home.news.features.slice(0, compact ? 6 : 12)) {
      const p = feature?.properties || {}
      const title = clean(p.title, 200)
      if (!title) continue
      const source = sourceEntry(sources, {
        kind: 'news',
        title,
        source: clean(p.source, 80) || 'News',
        url: clean(p.link || p.url, 500),
        date: msText(p.timestamp),
        snippet: clean(p.description || p.summary || '', 240),
      })
      if (!source) break
      lines.push(sourceLine(source, compact ? '' : clean(p.description || p.summary || '', 260)))
    }
    if (lines.length) blocks.push({ title: 'News headlines', lines })
  }

  if (Array.isArray(home?.osintX) && home.osintX.length) {
    const lines = []
    for (const post of home.osintX.slice(0, compact ? 4 : 8)) {
      const text = clean(post.title || post.content, 260)
      if (!text) continue
      const source = sourceEntry(sources, {
        kind: 'x',
        title: text,
        source: clean(post.account ? `@${post.account}` : post.source, 60) || 'X',
        url: clean(post.url, 500),
        date: msText(post.timestamp),
        snippet: clean(post.content, 240),
      })
      if (!source) break
      lines.push(sourceLine(source))
    }
    if (lines.length) blocks.push({ title: 'X posts', lines })
  }

  if (videos.length) {
    const lines = []
    for (const item of videos.slice(0, compact ? 3 : 8)) {
      const title = clean(item.title || item.name, 200)
      if (!title) continue
      const source = sourceEntry(sources, {
        kind: 'video',
        title,
        source: clean(item.source || item.channel || 'Video', 80),
        url: clean(item.videoUrl || item.link || item.url, 500),
        date: msText(item.timestamp || item.pubDate),
        snippet: clean(item.description || item.summary || '', 200),
      })
      if (!source) break
      lines.push(sourceLine(source))
    }
    if (lines.length) blocks.push({ title: 'Recent videos', lines })
  }

  if (home?.earthquakes?.events?.length) {
    const lines = home.earthquakes.events.slice(0, compact ? 4 : 6).map((event) => {
      const props = event?.properties || {}
      const place = event?.place || props.place || event?.title || props.title || 'Earthquake'
      const mag = event?.magnitude ?? event?.mag ?? props.mag ?? props.magnitude
      const time = event?.time ?? props.time ?? event?.timestamp
      return `${place}${mag != null ? ` M ${Number(mag).toFixed(1)}` : ''}${time ? ` (${msText(time)})` : ''}`
    })
    if (lines.length) blocks.push({ title: 'Earthquakes', lines })
  }

  const events = homeEventsSummary()
  if (events) {
    blocks.push({
      title: 'Map events, last 24 hours',
      lines: [
        `${events.total} conflict, security and intelligence events on the wire.`
          + (events.types.length ? ` Top types: ${events.types.map(([type, count]) => `${type} ${count}`).join(', ')}.` : ''),
      ],
    })
  }

  const crime = crimeSummary(q)
  if (crime.length) {
    const source = sourceEntry(sources, {
      kind: 'crime',
      title: 'Crime Data national snapshot',
      source: crimeData.ATTRIBUTION?.source || 'PlainCrime + FBI UCR',
      url: 'https://supermap.vercel.app/crime',
      date: '',
      snippet: crime.join(' '),
    })
    blocks.push({ title: 'Crime Data', lines: source ? [sourceLine(source, crime.join(' '))] : crime })
  }

  try {
    const index = await deskIndex.getIndex()
    const rows = deskIndex.search(index, q, { k: compact ? 4 : 8 })
    if (Array.isArray(rows) && rows.length) {
      const lines = []
      for (const row of rows) {
        const source = sourceEntry(sources, {
          kind: row.kind || 'record',
          title: clean(row.title, 200) || 'Record',
          source: clean(row.source, 80) || 'Good Palantir index',
          url: clean(row.url, 500),
          date: msText(row.t),
          snippet: clean(row.summary || '', 240),
        })
        if (!source) break
        lines.push(sourceLine(source, compact ? '' : clean(row.summary || '', 220)))
      }
      if (lines.length) blocks.push({ title: 'Related published records', lines })
    }
  } catch (_) { /* index not built yet */ }

  const clientBlocks = clientSources(client, sources)
  blocks.push(...clientBlocks)

  let webResult = { query: q, results: [] }
  if (includeWeb) {
    try {
      webResult = await web.searchWeb(q, {
        limit: compact ? 3 : 5,
        pageLimit: compact ? 0 : 2,
      })
      const rows = Array.isArray(webResult?.results) ? webResult.results : []
      const lines = []
      for (const row of rows) {
        const source = sourceEntry(sources, {
          kind: 'web',
          title: row.title || row.source || 'Web result',
          source: row.source || 'Web',
          url: row.url,
          date: '',
          snippet: row.snippet || row.text || '',
        })
        if (!source) break
        const extra = compact ? clean(row.snippet, 240) : clean(row.text || row.snippet, 900)
        lines.push(sourceLine(source, extra))
      }
      if (lines.length) blocks.push({ title: 'Web search results', lines })
    } catch (_) { /* web search is optional */ }
  }

  const context = blocks.map((block) => `## ${block.title}\n${block.lines.join('\n')}`).join('\n\n')
  return {
    question: q,
    generatedAt: new Date().toISOString(),
    context,
    blocks,
    sources,
    web: {
      query: webResult?.query || q,
      count: Array.isArray(webResult?.results) ? webResult.results.length : 0,
      error: webResult?.error || (Array.isArray(webResult?.results) && webResult.results.length === 0 ? 'No web results came back.' : ''),
    },
  }
}

/** Answer a question with the server model, from the same context. */
async function ask(question, opts = {}) {
  const q = clean(question, MAX_QUESTION)
  if (!q) {
    const err = new Error('Ask a question first.')
    err.code = 'BAD_REQUEST'
    throw err
  }
  const client = opts.client && typeof opts.client === 'object' ? opts.client : null
  const request = await buildContext(q, {
    client,
    compact: false,
    includeWeb: opts.includeWeb !== false,
  })
  if (request.personal) {
    const lore = request.lore || retrievalAnswer(q, [])
    return {
      ok: true,
      question: q,
      answer: lore,
      provider: 'ThielBot',
      personal: true,
      lore: true,
      sources: [],
      webSources: [],
      tokens: { prompt: 0, answer: Math.ceil(lore.length / 4) },
      cached: false,
      local: false,
      generatedAt: request.generatedAt,
    }
  }
  const prompt = buildPrompt(q, request.context, request.sources, false)
  const clientKey = fingerprintClient(client)
  const key = JSON.stringify([PROMPT_VERSION, q.toLowerCase(), clientKey])

  const answerOnce = async () => {
    if (!hasLlmConfigured()) return null
    const llm = await callCrimeModel(prompt, { maxTokens: 700 })
    if (!llm?.text) return null
    return { text: String(llm.text).slice(0, 5000), provider: llm.provider || 'model' }
  }

  let hit = null
  if (!clientKey) {
    hit = await apiResultCache.getOrFetch(
      NAMESPACE,
      key,
      { ttlSec: CACHE_TTL_SEC },
      answerOnce,
    ).catch(() => null)
  } else {
    const value = await answerOnce().catch(() => null)
    if (value) hit = { value, fromCache: false, stale: false }
  }

  const text = hit?.value?.text || retrievalAnswer(q, request.sources)
  const usedModel = Boolean(hit?.value?.text)
  return {
    ok: true,
    question: q,
    answer: text,
    provider: usedModel ? (hit.value.provider || 'model') : 'retrieval',
    sources: request.sources,
    webSources: request.sources.filter((row) => row.kind === 'web'),
    tokens: { prompt: Math.ceil(prompt.length / 4), answer: Math.ceil(text.length / 4) },
    cached: Boolean(hit?.fromCache),
    local: !usedModel,
    generatedAt: request.generatedAt,
  }
}

module.exports = {
  ask,
  buildContext,
  buildPrompt,
  retrievalAnswer,
  clientSources,
  crimeSummary,
}
