const Parser = require('rss-parser')
const axios = require('axios')
const { geotagArticles } = require('./geotagger')
const { normalizeToEvent, ingestEvent, eventToFeature } = require('./ingest')
const { assessItemsBatch } = require('./riskScoring')
const { isGlowieRelevant } = require('./glowieRelevance')
const { dedupeStories } = require('./storyDedupe')

/** Browser-like UA — many CDNs (GDACS, Google News) return 406 for bare bot UAs. */
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
const REQUEST_HEADERS = {
  'User-Agent': BROWSER_UA,
  Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
}
const parser = new Parser({ timeout: 8000, headers: REQUEST_HEADERS })

const GLOBAL_RSS_DENY = [
  // Sports / celebrity / tabloid noise
  'celebrity', 'hollywood', 'kardashian', 'royal family', 'red carpet', 'reality tv',
  'gossip', 'tabloid',
  'premier league', 'champions league', 'nfl', 'nba', 'mlb', 'nhl', 'ufc', 'formula 1', 'f1',
  'football', 'soccer', 'basketball', 'baseball', 'hockey', 'tennis', 'golf', 'cricket',
]

function isGloballyDeniedItem(item) {
  const text = `${item.title || ''} ${item.contentSnippet || ''}`.toLowerCase()
  return GLOBAL_RSS_DENY.some((k) => text.includes(k))
}

const GOOGLE_NEWS_ALLOW = [
  'war', 'conflict', 'invasion', 'strike', 'missile', 'drone', 'airstrike', 'shelling', 'frontline',
  'ceasefire', 'nato', 'sanction', 'embargo', 'coup', 'insurgent', 'terror', 'hostage',
  'election', 'parliament', 'congress', 'president', 'prime minister', 'diplomacy', 'treaty', 'summit',
  'ukraine', 'russia', 'israel', 'gaza', 'iran', 'china', 'taiwan', 'north korea', 'syria', 'yemen',
  'cyber', 'hack', 'ransomware', 'breach', 'malware', 'ddos', 'espionage', 'intel', 'osint',
  'ai', 'semiconductor', 'chip', 'satellite', 'space', 'defense', 'military', 'navy', 'air force',
]
const GOOGLE_NEWS_DENY = [
  'celebrity', 'hollywood', 'kardashian', 'royal family', 'red carpet', 'reality tv',
  'gossip', 'tabloid', 'fashion week',
  'premier league', 'champions league', 'nfl', 'nba', 'mlb', 'nhl', 'ufc', 'formula 1', 'f1',
  'football', 'soccer', 'basketball', 'baseball', 'hockey', 'tennis', 'golf', 'cricket',
]

const GOOGLE_NEWS_DISASTER = [
  'tornado', 'tornadoes', 'hurricane', 'typhoon', 'cyclone', 'storm', 'thunderstorm', 'hail',
  'earthquake', 'wildfire', 'flood', 'tsunami', 'landslide', 'blizzard', 'heatwave', 'weather',
]

const GOOGLE_NEWS_PRIMARY = [
  // Require one of these when disaster/weather terms appear.
  'war', 'conflict', 'invasion', 'strike', 'missile', 'drone', 'airstrike', 'shelling',
  'ceasefire', 'nato', 'sanction', 'embargo', 'coup', 'terror', 'hostage',
  'election', 'parliament', 'congress', 'president', 'prime minister', 'diplomacy', 'treaty', 'summit',
  'cyber', 'hack', 'ransomware', 'breach', 'malware', 'ddos', 'espionage', 'intel', 'osint',
  'defense', 'military',
  'ukraine', 'russia', 'israel', 'gaza', 'iran', 'china', 'taiwan', 'north korea', 'syria', 'yemen',
]

const WIKI_ALLOW = [
  // Conflict / geopolitics
  'war', 'conflict', 'invasion', 'strike', 'missile', 'drone', 'airstrike', 'ceasefire',
  'nato', 'sanction', 'embargo', 'treaty', 'diplomacy', 'summit',
  'ukraine', 'russia', 'israel', 'gaza', 'iran', 'china', 'taiwan', 'north korea', 'syria', 'yemen',
  // Politics / state
  'election', 'parliament', 'congress', 'president', 'prime minister', 'government', 'coup',
  // Cyber / intel / defense / tech
  'cyber', 'hack', 'ransomware', 'breach', 'malware', 'ddos', 'espionage', 'intelligence', 'osint',
  'defense', 'military', 'navy', 'air force',
  'satellite', 'space', 'semiconductor', 'chip', 'ai',
  // Infrastructure / energy (often relevant)
  'oil', 'gas', 'pipeline', 'grid', 'power', 'nuclear',
]

const WIKI_DENY = [
  // Celebrity / entertainment / sports / tabloid patterns
  'actor', 'actress', 'singer', 'album', 'song', 'film', 'movie', 'television', 'tv series',
  'celebrity', 'model', 'fashion', 'award', 'oscars', 'grammy',
  'football', 'soccer', 'basketball', 'baseball', 'hockey', 'tennis', 'golf', 'cricket',
]

function isRelevantWikiItem(item) {
  const text = `${item.title || ''} ${item.contentSnippet || ''}`.toLowerCase()
  const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const hit = (kw) => {
    const k = String(kw).toLowerCase()
    if (!k) return false
    if (k.length <= 5 && !k.includes(' ')) return new RegExp(`\\b${escapeRe(k)}\\b`, 'i').test(text)
    return text.includes(k)
  }
  const allowHit = WIKI_ALLOW.some(hit)
  const denyHit = WIKI_DENY.some(hit)
  if (denyHit && !allowHit) return false
  return allowHit
}

function isRelevantGoogleNewsItem(item) {
  const text = `${item.title || ''} ${item.contentSnippet || ''}`.toLowerCase()
  const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const hit = (kw) => {
    const k = String(kw).toLowerCase()
    if (!k) return false
    // For short single-word keywords, require word boundaries to avoid nonsense matches (e.g. "ai" in "thai").
    if (k.length <= 5 && !k.includes(' ')) {
      return new RegExp(`\\b${escapeRe(k)}\\b`, 'i').test(text)
    }
    return text.includes(k)
  }
  const denyHit = GOOGLE_NEWS_DENY.some(hit)
  const allowHit = GOOGLE_NEWS_ALLOW.some(hit)
  const disasterHit = GOOGLE_NEWS_DISASTER.some(hit)
  const primaryHit = GOOGLE_NEWS_PRIMARY.some(hit)
  // If it matches deny topics and doesn't match any allow topic, drop it.
  if (denyHit && !allowHit) return false
  // Drop disaster/weather items unless they're also clearly geopolitics/conflict/cyber/defense.
  if (disasterHit && !primaryHit) return false
  // Otherwise require at least one allow keyword to avoid "anything goes" RSS noise.
  return allowHit
}

function domainFavicon(url) {
  try {
    const u = new URL(url)
    const host = u.hostname
    if (!host) return null
    // Small, stable thumbnails without fetching article pages.
    return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`
  } catch {
    return null
  }
}

/**
 * A feed field as text. rss-parser hands an element with attributes back as
 * `{ _: 'text', $: {…} }` with no prototype, which `String()` refuses to
 * convert at all ("Cannot convert object to primitive value") — The Intercept's
 * `guid` is one — so the text is read from the shape instead.
 */
function feedText(value) {
  if (value == null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (typeof value === 'object' && typeof value._ === 'string') return value._
  return ''
}

/** Heuristic category for RSS items (MediaStack provides its own). */
function inferCategory(title = '', snippet = '', source = '') {
  const text = `${feedText(title)} ${feedText(snippet)} ${feedText(source)}`.toLowerCase()
  if (/\b(weather|storm|hurricane|typhoon|cyclone|tornado|earthquake|wildfire|flood|tsunami|blizzard)\b/.test(text)) return 'weather'
  if (/\b(cyber|hack|ransomware|breach|malware|chip|semiconductor|ai|tech)\b/.test(text)) return 'technology'
  if (/\b(health|hospital|vaccine|disease|outbreak|who|pandemic|covid)\b/.test(text)) return 'health'
  if (/\b(market|stock|oil|gas|economy|inflation|bank|trade|sanction)\b/.test(text)) return 'business'
  if (/\b(climate|space|nasa|scientist|research|study)\b/.test(text)) return 'science'
  if (/\b(election|congress|parliament|president|diplomacy|nato|war|conflict|military|missile)\b/.test(text)) return 'general'
  return 'general'
}

/**
 * The tags the desk links for one item: its source markers and its topic.
 *
 * The ingest step adds whatever the tagger read, so this is the floor an item
 * wears even on a path that never reaches the database (the MediaStack seed).
 */
function itemTags(item) {
  const tags = ['news']
  if (item && item.category) tags.push(`cat-${String(item.category).toLowerCase()}`)
  if (item && item.fromMediaStack) tags.push('mediastack')
  return [...new Set(tags.map((tag) => String(tag).trim()).filter(Boolean))]
}

function pickThumbnailFromItem(item) {
  if (!item || typeof item !== 'object') return null
  const encUrl = item.enclosure?.url
  if (typeof encUrl === 'string' && encUrl.startsWith('http')) return encUrl

  // Common RSS media extensions
  const mediaThumb = item['media:thumbnail']?.$.url || item['media:thumbnail']?.url
  if (typeof mediaThumb === 'string' && mediaThumb.startsWith('http')) return mediaThumb
  const mediaGroup = item['media:group']
  if (mediaGroup) {
    const groupThumb = mediaGroup['media:thumbnail']?.$.url || mediaGroup['media:thumbnail']?.url
      || (Array.isArray(mediaGroup['media:thumbnail']) && (mediaGroup['media:thumbnail'][0]?.$.url || mediaGroup['media:thumbnail'][0]?.url))
    if (typeof groupThumb === 'string' && groupThumb.startsWith('http')) return groupThumb
  }
  const mediaContent = item['media:content']?.$.url || item['media:content']?.url
  if (typeof mediaContent === 'string' && mediaContent.startsWith('http') && !/\.(mp4|webm|m3u8)(\?|$)/i.test(mediaContent)) return mediaContent
  const itunesImg = item['itunes:image']?.href || item['itunes:image']?.url
  if (typeof itunesImg === 'string' && itunesImg.startsWith('http')) return itunesImg

  // YouTube Atom: id is yt:video:VIDEO_ID
  const ytIdMatch = feedText(item.id || item.guid || item.link).match(/(?:yt:video:|(?:youtube\.com\/watch\?v=|youtu\.be\/))([a-zA-Z0-9_-]{6,})/i)
  if (ytIdMatch) return `https://i.ytimg.com/vi/${ytIdMatch[1]}/hqdefault.jpg`

  // Fallback: parse first image from HTML content
  const html = feedText(item.content || item['content:encoded']).trim()
  const m = html.match(/<img[^>]+src=["']([^"']+)["']/i)
  if (m && m[1] && String(m[1]).startsWith('http')) return m[1]
  return null
}

/** Pick video URL from item: enclosure (type video), media:content video, or link if youtube/vimeo. */
function pickVideoUrlFromItem(item) {
  if (!item || typeof item !== 'object') return null
  const link = feedText(item.link || item.guid).trim()
  if (/youtube\.com|youtu\.be|vimeo\.com/i.test(link)) return link
  const enc = item.enclosure || item.enclosures
  if (enc) {
    const list = Array.isArray(enc) ? enc : [enc]
    for (const e of list) {
      const url = e.url || (e.$ && e.$.url)
      const type = (e.type || (e.$ && e.$.type) || '').toLowerCase()
      if (type.startsWith('video/') || /video/.test(type)) return url
      if (url && /\.(mp4|webm|ogg)(\?|$)/i.test(url)) return url
    }
  }
  const mediaContent = item['media:content']
  const mcUrl = mediaContent?.$?.url || mediaContent?.url
  const mcType = (mediaContent?.$?.type || mediaContent?.type || '').toLowerCase()
  if (mcUrl && (mcType.startsWith('video/') || /video/.test(mcType))) return mcUrl
  return null
}

// RSS feeds (with parser) — only free, no-key sources that respond without auth
const FEEDS = [
  { url: 'https://feeds.bbci.co.uk/news/world/rss.xml', name: 'BBC World' },
  { url: 'https://news.google.com/rss/search?q=(war+OR+military+OR+missile+OR+ukraine+OR+gaza+OR+nato)+when:2d&hl=en-US&gl=US&ceid=US:en', name: 'Google News — conflict' },
  { url: 'https://news.google.com/rss/search?q=(hurricane+OR+earthquake+OR+wildfire+OR+flood+OR+tornado)+when:2d&hl=en-US&gl=US&ceid=US:en', name: 'Google News — weather' },
  { url: 'https://news.google.com/rss/search?q=(election+OR+congress+OR+sanctions+OR+diplomacy)+when:2d&hl=en-US&gl=US&ceid=US:en', name: 'Google News — politics' },
  { url: 'https://news.google.com/rss/search?q=(cyber+OR+semiconductor+OR+%22artificial+intelligence%22+OR+satellite)+when:2d&hl=en-US&gl=US&ceid=US:en', name: 'Google News — tech' },
  { url: 'https://news.google.com/rss/search?q=(%22stock+market%22+OR+%22federal+reserve%22+OR+inflation+OR+%22oil+prices%22)+when:2d&hl=en-US&gl=US&ceid=US:en', name: 'Google News — markets' },
  { url: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml', name: 'NYT World' },
  { url: 'https://feeds.npr.org/1001/rss.xml', name: 'NPR' },
  { url: 'https://www.theguardian.com/world/rss', name: 'The Guardian' },
  { url: 'https://feeds.bbci.co.uk/news/rss.xml', name: 'BBC' },
  // Higher-signal geopolitics / security sources
  { url: 'https://www.aljazeera.com/xml/rss/all.xml', name: 'Al Jazeera' },
  // POLITICO (rss.politico.com) removed: ENOTFOUND / DNS unreachable
  { url: 'https://www.foreignaffairs.com/rss.xml', name: 'Foreign Affairs' },
  { url: 'https://www.crisisgroup.org/rss', name: 'International Crisis Group' },
  // Additional free no-setup feeds (verified reachable)
  { url: 'https://news.un.org/feed/subscribe/en/news/all/rss.xml', name: 'UN News' },
  { url: 'https://www.hrw.org/rss/news', name: 'Human Rights Watch' },
  { url: 'https://www.france24.com/en/rss', name: 'France 24' },
  { url: 'https://www.euronews.com/rss?format=mrss&level=vertical&name=news', name: 'Euronews' },
  { url: 'https://theintercept.com/feed/?rss', name: 'The Intercept' },
  { url: 'https://www.occrp.org/en/feed', name: 'OCCRP' },
  { url: 'https://www.atlanticcouncil.org/feed/', name: 'Atlantic Council' },
  // Official hazard and advisory wires. Each answered 200 in
  // scripts/probe-report.json, and each is a feed rss-parser already reads, so
  // no new fetcher and no key: MeteoAlarm's European warning Atom feeds, the
  // Navy's tropical warnings and the State Department's travel levels.
  { url: 'https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-germany', name: 'MeteoAlarm — Germany', category: 'weather' },
  { url: 'https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-france', name: 'MeteoAlarm — France', category: 'weather' },
  { url: 'https://www.metoc.navy.mil/jtwc/rss/jtwc.rss', name: 'JTWC', category: 'weather' },
  { url: 'https://travel.state.gov/_res/rss/TAsTWs.xml', name: 'State Dept advisories', category: 'politics' },
  // Reuters blocks direct RSS; Google News site: filter is free and stable
  { url: 'https://news.google.com/rss/search?q=site:reuters.com+when:2d&hl=en-US&gl=US&ceid=US:en', name: 'Reuters (Google News)' },
]

/**
 * Curated geopolitics / news YouTube channels for Recent Videos (keyless Innertube).
 * RSS URL kept as optional fallback when Innertube fails.
 */
const VIDEO_FEEDS = [
  { channelId: 'UCNye-wNBqNL5ZzHSJj3l8Bg', name: 'Al Jazeera English' },
  { channelId: 'UCknLrEdhRCp1aegoMqRaCZg', name: 'DW News' },
  { channelId: 'UC16niRr50-MSBwiO3YDb3RA', name: 'BBC News' },
  { channelId: 'UChqUTb7kYRX8-EiaN3XFrSQ', name: 'Reuters' },
  { channelId: 'UCCCPCZNChQdGa9EkATeye4g', name: 'France 24' },
  { channelId: 'UCoMdktPbSTixAyNGwb-UYkQ', name: 'Sky News' },
  { channelId: 'UC52X5wxOL_s5yw0dQk7NtgA', name: 'Associated Press' },
  { channelId: 'UCSrZ3UV4jOidv8ppoVuvW9Q', name: 'Euronews' },
  { channelId: 'UC6ZFN9Tx6xh-skXCuRHCDpQ', name: 'PBS NewsHour' },
  { channelId: 'UCeY0bbntWzzVIaj2z3QigXg', name: 'NBC News' },
  { channelId: 'UCMP0Q2QwxSnSIR83a8QA_yA', name: 'Breaking Defense' },
  { channelId: 'UCIPk0zLKy4O0Z7s5TNQBadA', name: 'The War Zone' },
].map((f) => ({
  ...f,
  url: `https://www.youtube.com/feeds/videos.xml?channel_id=${f.channelId}`,
}))

const YOUTUBE_BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'

/** Approximate relative YouTube labels ("3 hours ago") to an ISO timestamp. */
function parseRelativePublished(label) {
  if (!label || typeof label !== 'string') return new Date().toISOString()
  const s = label.toLowerCase().trim()
  const now = Date.now()
  const m = s.match(/(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago/)
  if (!m) return new Date().toISOString()
  const n = Number(m[1]) || 1
  const unit = m[2]
  const mult = {
    second: 1000,
    minute: 60 * 1000,
    hour: 3600 * 1000,
    day: 86400 * 1000,
    week: 7 * 86400 * 1000,
    month: 30 * 86400 * 1000,
    year: 365 * 86400 * 1000,
  }[unit] || 3600 * 1000
  return new Date(now - n * mult).toISOString()
}

function extractYoutubeLockup(lockup) {
  if (!lockup || typeof lockup !== 'object') return null
  const str = JSON.stringify(lockup)
  const idMatch =
    str.match(/\/vi\/([a-zA-Z0-9_-]{11})\//) ||
    str.match(/"videoId":"([a-zA-Z0-9_-]{11})"/) ||
    str.match(/watch\?v=([a-zA-Z0-9_-]{11})/)
  const videoId = idMatch && idMatch[1]
  if (!videoId) return null
  const title =
    lockup.metadata?.lockupMetadataViewModel?.title?.content ||
    lockup.metadata?.title?.content ||
    lockup.title?.content ||
    null
  const publishedLabel =
    (lockup.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows || [])
      .flatMap((r) => r.metadataParts || [])
      .map((p) => p.text?.content)
      .filter(Boolean)
      .slice(-1)[0] || null
  const thumbs = lockup.contentImage?.thumbnailViewModel?.image?.sources || []
  const thumbnail = thumbs.slice(-1)[0]?.url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
  return { videoId, title, publishedLabel, thumbnail }
}

/** Keyless YouTube channel videos via Innertube browse (WEB client). */
async function fetchYoutubeChannelInnertube(feed) {
  const channelId = feed.channelId
  if (!channelId) return []
  try {
    const res = await axios.post(
      'https://www.youtube.com/youtubei/v1/browse?prettyPrint=false',
      {
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: '2.20240101.00.00',
            hl: 'en',
            gl: 'US',
          },
        },
        browseId: channelId,
        params: 'EgZ2aWRlb3PyBgQKAjoA', // Videos tab
      },
      {
        timeout: 18000,
        headers: {
          'User-Agent': YOUTUBE_BROWSER_UA,
          'Content-Type': 'application/json',
          'X-Youtube-Client-Name': '1',
          'X-Youtube-Client-Version': '2.20240101.00.00',
          Origin: 'https://www.youtube.com',
          Referer: `https://www.youtube.com/channel/${channelId}/videos`,
        },
        validateStatus: (s) => s >= 200 && s < 300,
      },
    )
    const tabs = res.data?.contents?.twoColumnBrowseResultsRenderer?.tabs || []
    const tab = tabs.find((t) => t.tabRenderer?.selected) || tabs.find((t) => /videos/i.test(t.tabRenderer?.title || ''))
    const contents = tab?.tabRenderer?.content?.richGridRenderer?.contents || []
    const items = []
    for (const row of contents) {
      const lockup = row?.richItemRenderer?.content?.lockupViewModel
      const vr = row?.richItemRenderer?.content?.videoRenderer
      let parsed = extractYoutubeLockup(lockup)
      if (!parsed && vr?.videoId) {
        const titleRuns = vr.title?.runs || []
        parsed = {
          videoId: vr.videoId,
          title: titleRuns.map((r) => r.text).join('') || vr.title?.simpleText || '',
          publishedLabel: vr.publishedTimeText?.simpleText || null,
          thumbnail: (vr.thumbnail?.thumbnails || []).slice(-1)[0]?.url || `https://i.ytimg.com/vi/${vr.videoId}/hqdefault.jpg`,
        }
      }
      if (!parsed?.videoId || !parsed.title) continue
      const watch = `https://www.youtube.com/watch?v=${parsed.videoId}`
      items.push({
        title: parsed.title,
        link: watch,
        guid: `yt:video:${parsed.videoId}`,
        pubDate: parseRelativePublished(parsed.publishedLabel),
        source: feed.name,
        contentSnippet: '',
        thumbnail: parsed.thumbnail,
        videoUrl: watch,
        curated: true,
        category: 'general',
      })
    }
    return items
  } catch (err) {
    console.warn(`[news] YouTube Innertube ${feed.name}:`, err.message)
    return []
  }
}

async function parseFeedXml(xml) {
  return parser.parseString(xml)
}

async function fetchFeed(feed) {
  try {
    // Prefer axios so gzip / redirects (e.g. UN News) decompress cleanly for rss-parser.
    // Per-feed failures must not abort the rest of the batch (allSettled at caller).
    let result
    const isYouTube = /youtube\.com\/feeds\/videos\.xml/i.test(feed.url || '')
    const headers = {
      ...REQUEST_HEADERS,
      ...(isYouTube ? { 'User-Agent': YOUTUBE_BROWSER_UA } : {}),
    }
    try {
      const res = await axios.get(feed.url, {
        timeout: isYouTube ? 15000 : 10000,
        headers,
        responseType: 'text',
        decompress: true,
        // Accept 406 body when present — some hosts mislabel but still return XML
        validateStatus: (s) => (s >= 200 && s < 300) || s === 406,
      })
      if (res.status === 406 && (!res.data || String(res.data).length < 40)) {
        throw new Error(`HTTP 406 from ${feed.name}`)
      }
      const body = typeof res.data === 'string' ? res.data : String(res.data || '')
      if (isYouTube && !/<feed[\s>]/i.test(body) && !/<rss[\s>]/i.test(body)) {
        throw new Error('YouTube RSS returned non-feed body')
      }
      result = await parseFeedXml(body)
    } catch (axiosErr) {
      if (isYouTube) throw axiosErr
      // Retry once with SuperMap-branded UA (some hosts invert preferences)
      try {
        const res2 = await axios.get(feed.url, {
          timeout: 10000,
          headers: {
            'User-Agent': 'SuperMap/1.0 (OSINT dashboard; +https://github.com/TheCloutySkies/SuperMap)',
            Accept: REQUEST_HEADERS.Accept,
            'Accept-Language': 'en-US,en;q=0.9',
          },
          responseType: 'text',
          decompress: true,
          validateStatus: (s) => s >= 200 && s < 300,
        })
        result = await parseFeedXml(typeof res2.data === 'string' ? res2.data : String(res2.data || ''))
      } catch (_) {
        result = await parser.parseURL(feed.url)
      }
    }
    const rows = (result.items || []).map((item) => {
      const link = feedText(item.link || item.guid)
      const videoUrl = pickVideoUrlFromItem(item)
      const title = feedText(item.title)
      const contentSnippet = feedText(item.contentSnippet || item.content).replace(/<[^>]+>/g, ' ').slice(0, 500)
      const ytId = youtubeVideoId(link) || youtubeVideoId(item.id) || youtubeVideoId(item.guid)
      const resolvedLink = ytId ? `https://www.youtube.com/watch?v=${ytId}` : link
      return {
        title,
        link: resolvedLink,
        guid: feedText(item.guid) || feedText(item.id),
        pubDate: feedText(item.pubDate || item.isoDate || item.published),
        source: feed.name,
        contentSnippet,
        thumbnail: pickThumbnailFromItem(item) || (ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : null) || domainFavicon(resolvedLink || ''),
        videoUrl: videoUrl || (ytId ? `https://www.youtube.com/watch?v=${ytId}` : undefined),
        // A feed that publishes one desk (a weather warning, a travel advisory)
        // names it, so its items are never dropped for want of a topic word.
        category: feed.category || inferCategory(title, contentSnippet, feed.name),
      }
    })
    return rows.filter(isGlowieRelevant)
  } catch (err) {
    console.warn(`[news] Failed to fetch ${feed.name}:`, err.message)
    return []
  }
}

/** Fetch curated YouTube channels via Innertube (RSS fallback per channel). */
async function fetchVideoFeedsLimited(feeds, concurrency = 3) {
  const out = []
  for (let i = 0; i < feeds.length; i += concurrency) {
    const batch = feeds.slice(i, i + concurrency)
    const settled = await Promise.allSettled(
      batch.map(async (feed) => {
        const viaApi = await fetchYoutubeChannelInnertube(feed)
        if (viaApi.length) return viaApi
        return fetchFeed(feed)
      }),
    )
    for (const r of settled) {
      if (r.status === 'fulfilled') out.push(...r.value)
    }
    if (i + concurrency < feeds.length) {
      await new Promise((r) => setTimeout(r, 200))
    }
  }
  return out
}

/** Wikipedia featured content – no API key, stable JSON. See https://api.wikimedia.org/wiki/Feed_API */
async function fetchWikipediaFeatured() {
  const items = []
  const d = new Date()
  const dates = [
    [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')],
    [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate() - 1).padStart(2, '0')],
  ]
  for (const [y, m, day] of dates) {
    try {
      const url = `https://api.wikimedia.org/feed/v1/wikipedia/en/featured/${y}/${m}/${day}`
      const res = await axios.get(url, { timeout: 8000, headers: REQUEST_HEADERS })
      const data = res.data || {}
      if (data.tfa && data.tfa.title) {
        const title = (data.tfa.titles && data.tfa.titles.display) || String(data.tfa.title).replace(/_/g, ' ')
        const row = {
          title: `Featured: ${title}`,
          link: `https://en.wikipedia.org/wiki/${encodeURIComponent(String(data.tfa.title).replace(/ /g, '_'))}`,
          pubDate: new Date().toISOString(),
          source: 'Wikipedia',
          contentSnippet: (data.tfa.extract || '').slice(0, 500),
          thumbnail: data.tfa.thumbnail?.source || null,
        }
        if (isRelevantWikiItem(row)) items.push(row)
      }
      const list = Array.isArray(data.mostread?.articles) ? data.mostread.articles : []
      list.slice(0, 10).forEach((a) => {
        const title = (a.title && a.title.replace(/_/g, ' ')) || a.title || ''
        if (!title) return
        const link = a.url ? `https://en.wikipedia.org${a.url}` : `https://en.wikipedia.org/wiki/${encodeURIComponent(String(a.title || '').replace(/ /g, '_'))}`
        const row = {
          title,
          link,
          pubDate: new Date().toISOString(),
          source: 'Wikipedia',
          contentSnippet: (a.extract || '').slice(0, 500),
          thumbnail: a.thumbnail?.source || null,
        }
        if (isRelevantWikiItem(row)) items.push(row)
      })
      if (items.length > 0) break
    } catch (err) {
      if (items.length === 0) console.warn('[news] Wikipedia featured:', err.message)
    }
  }
  return items
}

let cachedNews = null
let newsFetchedAt = null

const apiResultCache = require('./apiResultCache')
const NEWS_CACHE_NS = 'news'
const NEWS_CACHE_KEY = 'feature-collection'
const NEWS_TTL_SEC = apiResultCache.TTL.DAILY
const NEWS_STALE_SEC = apiResultCache.TTL.WEEKLY

function persistNewsCache(result) {
  if (!result || !Array.isArray(result.features) || result.features.length === 0) return
  // Never shrink richer in-memory / disk last-good with a thin rebuild
  // (ephemeral free-tier mid-catch-up can return a small MediaStack-only slice).
  const nextN = result.features.length
  const memN = cachedNews?.features?.length || 0
  let diskN = 0
  try {
    const existing = apiResultCache.getStale(NEWS_CACHE_NS, NEWS_CACHE_KEY, NEWS_STALE_SEC)
    diskN = existing?.value?.payload?.features?.length || 0
  } catch (_) { /* optional */ }
  const prevN = Math.max(memN, diskN)
  if (prevN > 20 && nextN > 0 && nextN < prevN * 0.6) {
    console.log('[news] keep richer last-good (prev=', prevN, 'next=', nextN, ')')
    // Still refresh memory pointer to the richer set if disk wins
    if (diskN > memN) {
      try {
        const hit = apiResultCache.getStale(NEWS_CACHE_NS, NEWS_CACHE_KEY, NEWS_STALE_SEC)
        if (hit?.value?.payload?.features?.length) {
          cachedNews = hit.value.payload
          newsFetchedAt = hit.value.fetchedAt || hit.fetchedAt || newsFetchedAt
        }
      } catch (_) { /* optional */ }
    }
    return
  }
  cachedNews = result
  newsFetchedAt = Date.now()
  try {
    apiResultCache.set(
      NEWS_CACHE_NS,
      NEWS_CACHE_KEY,
      { payload: result, fetchedAt: newsFetchedAt },
      NEWS_TTL_SEC,
    )
  } catch (err) {
    console.warn('[news] persist cache:', err.message)
  }
}

function loadNewsCacheFromDisk() {
  try {
    const hit = apiResultCache.getStale(NEWS_CACHE_NS, NEWS_CACHE_KEY, NEWS_STALE_SEC)
    if (hit?.value?.payload && Array.isArray(hit.value.payload.features) && hit.value.payload.features.length > 0) {
      cachedNews = hit.value.payload
      newsFetchedAt = hit.value.fetchedAt || hit.fetchedAt || null
      return cachedNews
    }
  } catch (err) {
    console.warn('[news] load cache:', err.message)
  }
  return null
}

/** Merge MediaStack disk cache (publisher source + image). No MediaStack chip — use publisher name. */
function getMediaStackItems() {
  try {
    const mediastack = require('./mediastack')
    return (mediastack.getCachedArticles() || []).filter(isGlowieRelevant)
  } catch (_) {
    return []
  }
}

/**
 * Build a FeatureCollection from MediaStack last-pull only (sync, no RSS).
 * Used when news last-good is missing after ephemeral deploy but Glowie cache survived
 * (or is still in memory) — keeps /api/home and /api/news non-empty.
 */
function synthesizeNewsFromMediaStack() {
  const items = getMediaStackItems()
  if (!items.length) return null
  const features = []
  for (const item of items.slice(0, 100)) {
    try {
      const event = normalizeToEvent(
        {
          ...item,
          coordinates: item.coordinates,
          lat: item.coordinates?.[1],
          lon: item.coordinates?.[0],
        },
        'news',
        item.source || 'mediastack',
      )
      // A cached MediaStack row is built without the ingest step, so it wears
      // the source markers that step would have linked.
      event.tags = itemTags({ ...item, fromMediaStack: true })
      features.push(eventToFeature(event))
    } catch (_) { /* skip bad row */ }
  }
  if (!features.length) return null
  let mediastackMeta = { quotaExhausted: false, fetchedAt: null, articleCount: items.length }
  try {
    const mediastack = require('./mediastack')
    mediastackMeta = mediastack.getStatus()
  } catch (_) { /* optional */ }
  return {
    type: 'FeatureCollection',
    features,
    meta: {
      mediastack: {
        quotaExhausted: !!mediastackMeta.quotaExhausted,
        fetchedAt: mediastackMeta.fetchedAt || null,
        articleCount: mediastackMeta.articleCount || items.length,
      },
      fromMediaStackOnly: true,
      fetchedAt: mediastackMeta.fetchedAt || new Date().toISOString(),
    },
  }
}

async function getNews() {
  // Prefer already-cached MediaStack while RSS catch-up runs (cold deploy resilience)
  const mediaStackSeed = synthesizeNewsFromMediaStack()

  const rssResults = await Promise.allSettled(FEEDS.map(fetchFeed))
  let items = rssResults
    .filter((r) => r.status === 'fulfilled')
    .flatMap((r) => r.value)
  // MediaStack cache (filled only at 08:00 / 15:00 ET scheduled pulls)
  items = items.concat(getMediaStackItems())
  // One story, one row: Google News mirrors, BBC + BBC World and MediaStack all
  // carry the same articles, so the desk would otherwise show a story four times.
  const beforeDedupe = items.length
  items = dedupeStories(items)
  if (items.length !== beforeDedupe) {
    console.log(`[news] collapsed ${beforeDedupe - items.length} repeat copies of ${beforeDedupe} items`)
  }
  // Keep feed diversity: cap per-source and reserve a few newest items per source
  // so prolific feeds don't crowd out everything else.
  const PER_SOURCE_CAP = 25
  const PER_SOURCE_RESERVE = 6
  const bySource = new Map()
  for (const it of items) {
    const src = String(it?.source || '—')
    const list = bySource.get(src) || []
    if (list.length < PER_SOURCE_CAP) list.push(it)
    bySource.set(src, list)
  }
  const reserved = []
  const reservedKeys = new Set()
  for (const [, list] of bySource) {
    const sorted = [...list].sort((a, b) => new Date(b.pubDate || 0) - new Date(a.pubDate || 0))
    for (const it of sorted.slice(0, PER_SOURCE_RESERVE)) {
      const k = `${it.source}|${it.link || ''}|${it.title || ''}|${it.pubDate || ''}`
      if (reservedKeys.has(k)) continue
      reservedKeys.add(k)
      reserved.push(it)
    }
  }
  const pool = Array.from(bySource.values()).flat().filter((it) => {
    const k = `${it.source}|${it.link || ''}|${it.title || ''}|${it.pubDate || ''}`
    return !reservedKeys.has(k)
  })
  pool.sort((a, b) => new Date(b.pubDate || 0) - new Date(a.pubDate || 0))
  items = reserved.concat(pool)
  // Prefer real article images (MediaStack + RSS enclosures) so the news desk hero stays visual
  const hasRealImage = (it) => {
    const u = it?.image || it?.thumbnail
    return typeof u === 'string' && u.startsWith('http') && !u.includes('google.com/s2/favicons')
  }
  items.sort((a, b) => {
    const imgDelta = (hasRealImage(b) ? 1 : 0) - (hasRealImage(a) ? 1 : 0)
    if (imgDelta !== 0) return imgDelta
    return new Date(b.pubDate || 0) - new Date(a.pubDate || 0)
  })
  items = items.slice(0, 120)

  // If every RSS feed failed but MediaStack has articles, return that seed immediately
  // (still persist) rather than walking geotag/AI on an empty list.
  if (!items.length && mediaStackSeed?.features?.length) {
    persistNewsCache(mediaStackSeed)
    return mediaStackSeed
  }

  let geotagged = items
  try {
    const tagged = await Promise.race([
      geotagArticles(items),
      new Promise((_, reject) => setTimeout(() => reject(new Error('geotag_timeout')), 10000)),
    ])
    geotagged = tagged
  } catch (err) {
    if (err.message !== 'geotag_timeout') console.warn('[news] Geotag skipped:', err.message)
  }

  const events = []
  let assessments = []
  try {
    assessments = await assessItemsBatch(
      geotagged.map((item) => ({
        title: item.title,
        description: item.contentSnippet || item.content || '',
        source: item.source,
        score: item.score || item.ups,
      })),
      { preferAi: true, maxAiItems: 16 },
    )
  } catch (_) {
    assessments = []
  }

  for (let i = 0; i < geotagged.length; i++) {
    const item = geotagged[i]
    const event = normalizeToEvent(
      {
        ...item,
        coordinates: item.coordinates,
        lat: item.coordinates?.[1],
        lon: item.coordinates?.[0],
      },
      'news',
      item.source
    )
    if (event.lat == null && event.lon == null && item.coordinates?.length >= 2) {
      event.lon = item.coordinates[0]
      event.lat = item.coordinates[1]
    }
    const extraTags = itemTags(item)
    const outcome = ingestEvent(event, {
      extraTags,
      assessment: assessments[i] || undefined,
    })
    // The tagger's topics live in the database, not on the event: without this
    // the feature left the desk wearing only its source marker.
    event.tags = outcome && Array.isArray(outcome.tags) && outcome.tags.length
      ? outcome.tags
      : extraTags
    events.push(event)
  }

  const features = events.map(eventToFeature)
  let mediastackMeta = { quotaExhausted: false, fetchedAt: null, articleCount: 0 }
  try {
    const mediastack = require('./mediastack')
    mediastackMeta = mediastack.getStatus()
  } catch (_) { /* optional */ }
  let keywordTags = []
  try {
    const kt = require('./keywordTags')
    keywordTags = kt.getKeywordTags()?.tags || []
  } catch (_) { /* optional */ }

  const result = {
    type: 'FeatureCollection',
    features,
    meta: {
      mediastack: {
        quotaExhausted: !!mediastackMeta.quotaExhausted,
        fetchedAt: mediastackMeta.fetchedAt || null,
        articleCount: mediastackMeta.articleCount || 0,
      },
      keywordTags,
      fetchedAt: new Date().toISOString(),
    },
  }
  // Never blank last-good with an empty rebuild.
  if (result.features.length > 0) {
    persistNewsCache(result)
    return result
  }
  const prior = getNewsCached()
  if (prior?.features?.length) return prior
  if (mediaStackSeed?.features?.length) {
    persistNewsCache(mediaStackSeed)
    return mediaStackSeed
  }
  return result
}

function getNewsCached() {
  if (cachedNews && Array.isArray(cachedNews.features) && cachedNews.features.length > 0) {
    return cachedNews
  }
  const fromDisk = loadNewsCacheFromDisk()
  if (fromDisk) return fromDisk
  // Prefer MediaStack Glowie last-pull when RSS last-good is gone (ephemeral deploy)
  const fromMs = synthesizeNewsFromMediaStack()
  if (fromMs?.features?.length) {
    cachedNews = fromMs
    newsFetchedAt = Date.now()
    return fromMs
  }
  return null
}

function getNewsFetchedAt() {
  if (newsFetchedAt) return newsFetchedAt
  loadNewsCacheFromDisk()
  return newsFetchedAt
}

/** Reddit video subreddits. raw_json=1 gives unescaped preview image URLs for video-frame thumbnails. */
const REDDIT_VIDEO_SUBS = [
  { url: 'https://www.reddit.com/r/CombatFootage.json?raw_json=1&limit=50', name: 'Reddit r/CombatFootage' },
  { url: 'https://www.reddit.com/r/UkraineWarVideoReport.json?raw_json=1&limit=50', name: 'Reddit r/UkraineWarVideoReport' },
  { url: 'https://www.reddit.com/r/MilitaryGfys.json?raw_json=1&limit=25', name: 'Reddit r/MilitaryGfys' },
  { url: 'https://www.reddit.com/r/DestroyedTanks.json?raw_json=1&limit=25', name: 'Reddit r/DestroyedTanks' },
]

/** Pick best thumbnail for a Reddit video post: preview frame (preview.images[0]) then thumbnail URL. */
function redditVideoThumbnail(d, link) {
  const preview = d.preview
  if (preview && Array.isArray(preview.images) && preview.images.length > 0) {
    const img = preview.images[0]
    const source = img.source || (img.resolutions && img.resolutions[img.resolutions.length - 1])
    if (source && source.url) {
      let url = source.url
      if (typeof url === 'string' && (url.includes('&amp;') || url.includes('&quot;'))) {
        url = url.replace(/&amp;/g, '&').replace(/&quot;/g, '"')
      }
      if (/^https?:\/\//i.test(url)) return url
    }
  }
  if (d.thumbnail && /^https?:\/\//i.test(d.thumbnail)) return d.thumbnail
  return domainFavicon(link)
}

async function getRedditVideoItems() {
  const items = []
  const seen = new Set()
  for (const sub of REDDIT_VIDEO_SUBS) {
    try {
      const res = await axios.get(sub.url, {
        timeout: 12000,
        headers: REQUEST_HEADERS,
        maxRedirects: 2,
        validateStatus: (s) => s === 200,
      })
      const children = res.data?.data?.children || []
      const limit = sub.limit || 25
      children.slice(0, limit).forEach((p) => {
        const d = p.data
        if (!d || !d.title || !d.is_video) return
        const fallback = d.secure_media?.reddit_video?.fallback_url
        if (!fallback) return
        const link = d.url || `https://www.reddit.com${d.permalink || ''}`
        const key = `${d.id || link}`
        if (seen.has(key)) return
        seen.add(key)
        items.push({
          title: d.title,
          link,
          pubDate: d.created_utc ? new Date(d.created_utc * 1000).toISOString() : new Date().toISOString(),
          source: sub.name,
          contentSnippet: (d.selftext || '').slice(0, 300),
          thumbnail: redditVideoThumbnail(d, link),
          videoUrl: fallback,
        })
      })
    } catch (err) {
      console.warn('[news] Reddit video sub failed:', sub.name, err.message)
    }
  }
  return items.slice(0, 80)
}

/** Theme keywords for video filter: conflict, OSINT, defense, geopolitics. Only include items that match. */
const VIDEO_THEME_KEYWORDS = [
  'war', 'conflict', 'invasion', 'strike', 'drone', 'missile', 'military', 'defense', 'nato', 'frontline',
  'ukraine', 'russia', 'gaza', 'israel', 'iran', 'syria', 'yemen', 'taiwan', 'china', 'north korea',
  'osint', 'intel', 'combat', 'footage', 'shelling', 'airstrike', 'ceasefire', 'sanction', 'crisis',
  'geopolitic', 'analysis', 'investigation', 'bellingcat', 'refugee', 'humanitarian', 'weapon',
]
function isVideoThemeRelevant(title = '', source = '', description = '') {
  const text = `${title} ${source} ${description}`.toLowerCase()
  return VIDEO_THEME_KEYWORDS.some((kw) => text.includes(kw.toLowerCase()))
}

/** Extract YouTube video id from a watch / short / embed URL or yt:video: id. */
function youtubeVideoId(linkOrId) {
  const s = feedText(linkOrId)
  const m =
    s.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/)([a-zA-Z0-9_-]{6,})/i) ||
    s.match(/^yt:video:([a-zA-Z0-9_-]{6,})$/i) ||
    s.match(/[?&]v=([a-zA-Z0-9_-]{6,})/i)
  return m ? m[1] : null
}

function youtubeWatchUrl(id) {
  return id ? `https://www.youtube.com/watch?v=${id}` : null
}

function youtubeThumbUrl(id) {
  return id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : null
}

/**
 * Fetch curated YouTube channel videos (primary for Recent Videos).
 * Reddit is no longer the primary source. Items are marked curated so the
 * API can skip the keyword theme gate for these channel feeds.
 */
async function getVideoFeedItems() {
  const items = (await fetchVideoFeedsLimited(VIDEO_FEEDS, 3))
    .map((it) => {
      const ytId = youtubeVideoId(it.link) || youtubeVideoId(it.videoUrl) || youtubeVideoId(it.guid)
      const watch = youtubeWatchUrl(ytId) || it.link
      if (ytId) {
        it.link = watch
        it.videoUrl = watch
        if (!isRealHttpImage(it.thumbnail)) it.thumbnail = youtubeThumbUrl(ytId)
      }
      it.curated = true
      return it
    })
    .filter((it) => it.videoUrl || /youtube\.com|youtu\.be|vimeo\.com/i.test(it.link || ''))
    .filter((it) => !isGloballyDeniedItem(it))

  // Deduplicate by video id / URL
  const seen = new Set()
  const out = []
  for (const it of items) {
    const key = youtubeVideoId(it.videoUrl || it.link) || (it.videoUrl || it.link || '').split('&')[0]
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(it)
  }
  out.sort((a, b) => {
    const ta = a.pubDate ? new Date(a.pubDate).getTime() : 0
    const tb = b.pubDate ? new Date(b.pubDate).getTime() : 0
    return tb - ta
  })
  return out.slice(0, 80)
}

function isRealHttpImage(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url) && !url.includes('google.com/s2/favicons')
}

/** Build FeatureCollection for /api/feeds/videos (used by warm + request path). */
async function buildVideoFeatureCollection() {
  const videoItems = await getVideoFeedItems()
  const tagFromSource = (source) => {
    const s = (source || '').toLowerCase()
    if (s.includes('reddit')) return 'Reddit'
    if (s.includes('al jazeera') || s.includes('bbc') || s.includes('dw') || s.includes('reuters') || s.includes('sky') || s.includes('france') || s.includes('cnn') || s.includes('nbc') || s.includes('pbs') || s.includes('euronews') || s.includes('associated press') || s.includes('vice')) return 'News clip'
    if (s.includes('bellingcat') || s === 'x' || s.includes('osint')) return 'OSINT'
    if (s.includes('war') || s.includes('defense') || s.includes('combat')) return 'Combat / military'
    return 'News'
  }
  const tagFromTitle = (title) => {
    const t = (title || '').toLowerCase()
    if (/\b(combat|footage|strike|drone|missile|war|invasion|frontline)\b/.test(t)) return 'Combat / military'
    if (/\b(osint|intel|investigation)\b/.test(t)) return 'OSINT'
    return null
  }

  const fromVideoFeeds = videoItems.map((it, i) => ({
    type: 'Feature',
    id: `video-feed-${i}-${(it.link || '').slice(-12)}`,
    properties: {
      id: `video-feed-${i}`,
      title: it.title || 'Untitled',
      type: 'news',
      source: it.source,
      timestamp: it.pubDate ? new Date(it.pubDate).getTime() : null,
      link: it.link,
      description: it.contentSnippet,
      thumbnail: it.thumbnail,
      videoUrl: it.videoUrl || it.link,
      curated: !!it.curated,
      tags: ['News clip', tagFromSource(it.source), tagFromTitle(it.title)].filter(Boolean),
    },
    geometry: null,
  }))

  // Optional cheap merge: already-cached OSINT X clips (non-GIF)
  let osintXWithVideos = []
  try {
    const { getEvents } = require('../database')
    const osintXRows = getEvents(80, null, null, null, null, ['x'])
    const isXGifUrl = (url) => {
      if (!url || typeof url !== 'string') return false
      const u = url.toLowerCase()
      return /tweet_gif|\.gif(\?|$)|gif\/|gif\.twimg/i.test(u)
    }
    osintXWithVideos = osintXRows
      .map((r) => {
        let raw = {}
        try {
          raw = r.raw_data ? JSON.parse(r.raw_data) : {}
        } catch (_) {}
        const videos = Array.isArray(raw.videos) ? raw.videos : []
        if (videos.length === 0) return null
        const videoUrl = videos[0]
        if (isXGifUrl(videoUrl)) return null
        return {
          type: 'Feature',
          id: r.id,
          properties: {
            id: r.id,
            title: r.title,
            type: r.type,
            source: 'x',
            timestamp: r.timestamp,
            link: raw.link || raw.url,
            description: r.description,
            thumbnail: (raw.images && raw.images[0]) || null,
            videoUrl,
            tags: ['OSINT', 'X (Twitter)'],
          },
          geometry: null,
        }
      })
      .filter(Boolean)
  } catch (_) {
    osintXWithVideos = []
  }

  const all = [...fromVideoFeeds, ...osintXWithVideos]
  const themeRelevant = all.filter((f) => {
    const p = f.properties || {}
    if (p.curated) return true
    return isVideoThemeRelevant(p.title, p.source, p.description)
  })
  themeRelevant.sort((a, b) => (b.properties?.timestamp || 0) - (a.properties?.timestamp || 0))
  return { type: 'FeatureCollection', features: themeRelevant.slice(0, 100) }
}

const VIDEOS_CACHE_NS = 'feeds-videos'
const VIDEOS_CACHE_KEY = 'feature-collection'
const VIDEOS_TTL_SEC = apiResultCache.TTL.HOURLY
const VIDEOS_STALE_SEC = apiResultCache.TTL.DAILY

function setVideosCacheIfRicher(fc) {
  if (!fc?.features?.length) return false
  try {
    const existing = apiResultCache.getStale(VIDEOS_CACHE_NS, VIDEOS_CACHE_KEY, VIDEOS_STALE_SEC)
    const prevN = existing?.value?.features?.length || 0
    const nextN = fc.features.length
    if (prevN > 0 && nextN < 20 && nextN < prevN * 0.6) {
      console.log('[news] videos keep richer last-good (prev=', prevN, 'next=', nextN, ')')
      return false
    }
  } catch (_) { /* optional */ }
  apiResultCache.set(VIDEOS_CACHE_NS, VIDEOS_CACHE_KEY, fc, VIDEOS_TTL_SEC)
  return true
}

function scheduleVideosBackgroundFill(reason) {
  setImmediate(() => {
    buildVideoFeatureCollection()
      .then((fc) => {
        if (setVideosCacheIfRicher(fc)) {
          console.log('[news] videos', reason + ':', fc.features.length)
        }
      })
      .catch((e) => console.warn('[news] videos', reason + ':', e.message))
  })
}

async function getVideoFeatureCollectionCached({ force = false } = {}) {
  // Stale-while-revalidate: serve hourly/daily last-good IMMEDIATELY on TTL miss.
  // Live YouTube Innertube can take tens of seconds — never block Recent Videos paint.
  if (!force) {
    try {
      const fresh = apiResultCache.getFresh(VIDEOS_CACHE_NS, VIDEOS_CACHE_KEY)
      if (fresh?.value?.features?.length) {
        return { ...fresh.value, _fromCache: true, _stale: false }
      }
      const stale = apiResultCache.getStale(VIDEOS_CACHE_NS, VIDEOS_CACHE_KEY, VIDEOS_STALE_SEC)
      if (stale?.value?.features?.length) {
        scheduleVideosBackgroundFill('SWR refresh')
        return { ...stale.value, _fromCache: true, _stale: true }
      }
    } catch (err) {
      console.warn('[news] videos peek:', err.message)
    }
    // No last-good (Render Free ephemeral wipe): return empty immediately.
    // Do NOT fall through to getOrFetch — that awaits Innertube and can hang
    // /api/feeds/videos for 60–90s+ on cold boot. FE localStorage keeps the desk.
    scheduleVideosBackgroundFill('cold fill')
    return { type: 'FeatureCollection', features: [], _warming: true }
  }

  // force=true (boot warm / ?refresh=1): await a live rebuild, prefer richer last-good.
  try {
    const result = await apiResultCache.getOrFetch(
      VIDEOS_CACHE_NS,
      VIDEOS_CACHE_KEY,
      { ttlSec: VIDEOS_TTL_SEC, staleTtlSec: VIDEOS_STALE_SEC, force: true },
      async () => {
        const fc = await buildVideoFeatureCollection()
        if (!fc?.features?.length) return null
        try {
          const existing = apiResultCache.getStale(VIDEOS_CACHE_NS, VIDEOS_CACHE_KEY, VIDEOS_STALE_SEC)
          const prevN = existing?.value?.features?.length || 0
          if (prevN > 0 && fc.features.length < 20 && fc.features.length < prevN * 0.6) {
            return existing.value
          }
        } catch (_) { /* optional */ }
        return fc
      },
    )
    if (result?.value) return { ...result.value, _fromCache: !!result.fromCache, _stale: !!result.stale }
  } catch (err) {
    console.warn('[news] videos cache:', err.message)
  }
  try {
    const hit = apiResultCache.getStale(VIDEOS_CACHE_NS, VIDEOS_CACHE_KEY, VIDEOS_STALE_SEC)
    if (hit?.value?.features?.length) return { ...hit.value, _fromCache: true, _stale: true }
  } catch (_) { /* optional */ }
  return { type: 'FeatureCollection', features: [], _warming: true }
}

async function warmVideoFeedsCache() {
  try {
    const fc = await getVideoFeatureCollectionCached({ force: true })
    console.log('[news] videos warm:', fc?.features?.length || 0)
    return fc
  } catch (err) {
    console.warn('[news] videos warm failed:', err.message)
    return null
  }
}

function filterNewsPayload(payload) {
  if (!payload || !Array.isArray(payload.features)) return payload
  const features = payload.features.filter((feature) => isGlowieRelevant({
    title: feature.properties?.title,
    contentSnippet: feature.properties?.description || feature.properties?.contentSnippet || '',
    source: feature.properties?.source,
    category: feature.properties?.category,
  }))
  return { ...payload, features }
}

module.exports = {
  getNews,
  getNewsCached,
  filterNewsPayload,
  getNewsFetchedAt,
  getVideoFeedItems,
  getRedditVideoItems,
  getVideoFeatureCollectionCached,
  buildVideoFeatureCollection,
  warmVideoFeedsCache,
  VIDEO_FEEDS,
  isVideoThemeRelevant,
}
