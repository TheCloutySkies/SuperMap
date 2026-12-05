import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BUILTIN_SITES,
  SITE_NAMES,
  WMN_DATA,
  runChecks,
  siteEntries,
  siteUrl,
  siteVerdict,
} from './checks.mjs'

// Shapes trimmed from each source. No test here touches the network: `request`
// is a list of answers by address, read as if they had just arrived.
const wmnData = {
  sites: [
    {
      name: 'Bandcamp',
      uri_check: 'https://bandcamp.com/{account}',
      e_code: 200,
      e_string: ' collection | Bandcamp</title>',
      m_code: 404,
      m_string: '<h2>Sorry, that something is not available</h2>',
    },
    {
      name: 'carrd.co',
      uri_check: 'https://{account}.carrd.co/',
      e_code: 200,
      e_string: '( Made with Carrd )',
      m_code: 404,
      m_string: 'Sorry, the page you were looking for',
      strip_bad_char: '.',
    },
    {
      name: 'Speaker Deck',
      uri_check: 'https://speakerdeck.com/{account}/',
      uri_pretty: 'https://speakerdeck.com/{account}',
      e_code: 200,
      e_string: ') on Speaker Deck</title>',
      m_code: 404,
      m_string: 'User Not Found - Speaker Deck',
    },
    // Not curated, behind a wall, posting a form, or marked invalid: none of
    // these is asked, however its handle looks.
    { name: '35photo', uri_check: 'https://35photo.pro/{account}', e_code: 200, e_string: 'userNameBlock', m_code: 302, m_string: '' },
    { name: 'Ko-Fi', uri_check: 'https://ko-fi.com/{account}', e_code: 200, e_string: 'profile-header', m_code: 302, m_string: '', protection: ['cloudflare'] },
    { name: 'AniList', uri_check: 'https://anilist.co/user/{account}', post_body: '{}', e_code: 200, e_string: '"id":', m_code: 404, m_string: 'Not Found' },
    { name: 'Booth', uri_check: 'https://booth.pm/en/items?user={account}', valid: false, e_code: 200, e_string: 'x', m_code: 404, m_string: 'y' },
    // A curated name whose rule cannot take a handle is never asked either.
    { name: 'Etsy', uri_check: 'https://www.etsy.com/people', e_code: 200, e_string: 'favorite items', m_code: 404, m_string: 'Sorry' },
  ],
}

test('a site is asked only for a curated name, and its own rule says what the answer is', () => {
  assert.deepEqual(
    siteEntries(wmnData).map((site) => site.name),
    ['Bandcamp', 'carrd.co', 'Speaker Deck'],
  )
  // A wall, a form, an invalid rule and a fixed address are all left out.
  assert.deepEqual(siteEntries(wmnData, ['Ko-Fi', 'AniList', 'Booth', 'Etsy']), [])
  // A curated site the list does not carry is simply not asked.
  assert.deepEqual(siteEntries(wmnData, ['VK']), [])

  const speaker = wmnData.sites.find((site) => site.name === 'Speaker Deck')
  const bandcamp = wmnData.sites.find((site) => site.name === 'Bandcamp')
  const carrd = wmnData.sites.find((site) => site.name === 'carrd.co')

  // The pretty page when the site has one, with the handle encoded into it.
  assert.equal(siteUrl(speaker, 'test person'), 'https://speakerdeck.com/test%20person')
  assert.equal(siteUrl(bandcamp, 'testperson'), 'https://bandcamp.com/testperson')
  assert.equal(siteUrl({ uri_check: 'https://example.com/' }, 'testperson'), '')
  // An API checks the account and names the page a person can open.
  assert.equal(
    siteUrl(BUILTIN_SITES.find((site) => site.name === 'Docker Hub'), 'testperson'),
    'https://hub.docker.com/u/testperson',
  )

  assert.equal(siteVerdict(bandcamp, 200, 'a collection | Bandcamp</title>'), 'found')
  assert.equal(siteVerdict(bandcamp, 404, 'nothing here'), 'missing')
  assert.equal(siteVerdict(bandcamp, 200, 'nothing here'), 'unknown')
  // A miss served at 200 is a miss, not a profile.
  assert.equal(siteVerdict(carrd, 200, 'Sorry, the page you were looking for'), 'missing')
  // A site that answers 200 both ways decides on its body alone.
  const either = { e_code: 200, m_code: 200, e_string: '"ok":true', m_string: '"ok":false' }
  assert.equal(siteVerdict(either, 200, '{"ok":true}'), 'found')
  assert.equal(siteVerdict(either, 200, '{"ok":false}'), 'missing')
  assert.equal(siteVerdict(either, 200, '{}'), 'missing')

  // The curated names are unique and never repeat a verified site.
  assert.equal(new Set(SITE_NAMES.map((name) => name.toLowerCase())).size, SITE_NAMES.length)
  const builtins = new Set(BUILTIN_SITES.map((site) => site.name.toLowerCase()))
  assert.ok(SITE_NAMES.every((name) => !builtins.has(name.toLowerCase())))
  assert.ok(BUILTIN_SITES.every((site) => site.url.includes('{account}')))
})

test('a handle finds its other sites, its stealer logs and its posts, each a hint', async () => {
  const asked = []
  const pages = {
    [WMN_DATA]: { status: 200, text: JSON.stringify(wmnData) },
    'https://bandcamp.com/testperson': { status: 200, text: 'a collection | Bandcamp</title>' },
    'https://testperson.carrd.co/': { status: 404, text: 'Sorry, the page you were looking for' },
    'https://speakerdeck.com/testperson/': { status: 200, text: ') on Speaker Deck</title>' },
    'https://codeberg.org/testperson': { status: 200, text: '"id":1' },
    'https://api.bitbucket.org/2.0/workspaces/testperson': { status: 404, text: '{"error":{}}' },
    'https://scratch.mit.edu/users/testperson/': { status: 404, text: 'Not found' },
    'https://dribbble.com/testperson': { status: 200, text: ' | Dribbble' },
    'https://soundcloud.com/testperson': { status: 404, text: 'Not found' },
    'https://vimeo.com/testperson': { status: 404, text: 'VimeUhOh' },
    'https://lobste.rs/~testperson': { status: 200, text: 'Joined' },
    'https://hub.docker.com/v2/users/testperson/': { status: 404, text: '{}' },
    'https://dev.to/api/users/by_username?url=testperson': { status: 200, text: '{}' },
    'https://lichess.org/api/user/testperson': { status: 404, text: '{}' },
    'https://api.chess.com/pub/player/testperson': { status: 200, text: '{}' },
    'https://en.wikipedia.org/w/api.php?action=query&list=users&ususers=testperson&format=json': {
      status: 200,
      text: '{"query":{"users":[{"userid":1,"name":"Testperson"}]}}',
    },
    'https://cavalier.hudsonrock.com/api/json/v2/osint-tools/search-by-username?username=testperson': {
      status: 200,
      text: '{"stealers":[{},{}]}',
    },
    'https://hn.algolia.com/api/v1/search?tags=story%2Cauthor_testperson&hitsPerPage=7': {
      status: 200,
      text: '{"hits":[{"objectID":"1","title":"A story","created_at":"2024-01-02T03:04:05Z"}]}',
    },
  }
  const request = async (url) => {
    asked.push(url)
    if (!pages[url]) throw new Error(`No answer for ${url}`)
    return pages[url]
  }

  const result = await runChecks({ target: 'testperson', targetType: 'username', request })

  // Three curated sites and twelve verified ones answered, found or not.
  assert.equal(result.sites.length, 15)
  assert.deepEqual(
    result.sites.filter((site) => site.found).map((site) => site.name).sort(),
    ['Bandcamp', 'Chess.com', 'Codeberg', 'Dribbble', 'Lobsters', 'Speaker Deck', 'Wikipedia', 'dev.to'],
  )
  assert.equal(result.sites.find((site) => site.name === 'Codeberg').url, 'https://codeberg.org/testperson')
  // The API answers the check, and the page it links is the one a person opens.
  assert.equal(result.sites.find((site) => site.name === 'Docker Hub').url, 'https://hub.docker.com/u/testperson')
  assert.equal(result.sites.find((site) => site.name === 'Speaker Deck').url, 'https://speakerdeck.com/testperson')
  assert.equal(result.sites.find((site) => site.name === 'carrd.co').found, false)

  assert.deepEqual(result.skipped, [])
  assert.equal(result.breaches, null)
  assert.deepEqual(result.stealers, { total: 2 })
  assert.deepEqual(result.posts, [{
    title: 'A story',
    url: 'https://news.ycombinator.com/item?id=1',
    at: '2024-01-02T03:04:05Z',
  }])
  assert.equal(result.archive, null)

  // No site behind a wall, posting a form or outside the list is ever asked.
  assert.ok(!asked.some((url) => /ko-fi|anilist|booth|35photo|etsy/.test(url)))
})

test('an address is checked for breaches and stealer logs, and a name for nothing', async () => {
  const asked = []
  const request = async (url) => {
    asked.push(url)
    if (url === 'https://api.xposedornot.com/v1/check-email/test%40example.com') {
      return { status: 200, text: '{"breaches":[["Xsplit","LinkedIn"]],"email":"test@example.com","status":"success"}' }
    }
    if (url === 'https://cavalier.hudsonrock.com/api/json/v2/osint-tools/search-by-email?email=test%40example.com') {
      return { status: 200, text: '{"stealers":[{}]}' }
    }
    throw new Error(`No answer for ${url}`)
  }

  const result = await runChecks({ target: 'test@example.com', targetType: 'email', request })
  assert.deepEqual(result.sites, [])
  assert.deepEqual(result.breaches, { total: 2, names: ['Xsplit', 'LinkedIn'] })
  assert.deepEqual(result.stealers, { total: 1 })
  assert.deepEqual(result.posts, [])
  assert.equal(result.archive, null)
  assert.deepEqual(result.skipped, [])
  // A site check and a Hacker News search take a handle; an address is neither.
  assert.ok(!asked.some((url) => url.includes('hn.algolia.com') || url.includes('codeberg.org')))

  // A name is not a handle either: nothing is asked, and nothing is skipped.
  const named = []
  const nameResult = await runChecks({
    target: 'Test Person',
    targetType: 'name',
    request: async (url) => {
      named.push(url)
      throw new Error(`No answer for ${url}`)
    },
  })
  assert.deepEqual(nameResult, { sites: [], skipped: [], breaches: null, stealers: null, posts: [], archive: null })
  assert.deepEqual(named, [])
})

test('one refused site is skipped and the others still answer, and a lost list keeps the verified sites', async () => {
  const request = async (url) => {
    if (url === WMN_DATA) return { status: 500, text: 'An error occurred' }
    if (url === 'https://dribbble.com/testperson') throw new Error('offline')
    if (url === 'https://codeberg.org/testperson') return { status: 200, text: '"id":1' }
    if (url.includes('cavalier.hudsonrock.com')) return { status: 200, text: '{"stealers":[]}' }
    if (url.includes('hn.algolia.com')) return { status: 200, text: '{"hits":[]}' }
    return { status: 404, text: 'Not found' }
  }

  const result = await runChecks({ target: 'testperson', targetType: 'username', request })
  const skipped = new Map(result.skipped.map((row) => [row.name, row.reason]))
  assert.match(skipped.get('WhatsMyName'), /answered 500/)
  assert.match(skipped.get('Dribbble'), /offline/)
  // A 404 with no miss body says nothing: skipped, never counted as a miss.
  assert.match(skipped.get('Wikipedia'), /neither a page nor a miss/)

  // The lost list never loses the verified sites: Codeberg still answers.
  const names = result.sites.map((site) => site.name)
  assert.deepEqual(names, ['Codeberg', 'Bitbucket', 'Scratch', 'SoundCloud', 'Vimeo', 'Lobsters', 'Docker Hub', 'dev.to', 'Lichess', 'Chess.com'])
  assert.equal(result.sites.filter((site) => site.found).length, 1)
  assert.equal(result.stealers, null)
  assert.deepEqual(result.posts, [])
})

test('a domain finds its captures, and a spent budget leaves the rest unasked', async () => {
  const request = async (url) => {
    if (url === WMN_DATA) return { status: 200, text: '{"sites":[]}' }
    if (url.startsWith('https://web.archive.org/cdx/search/cdx?')) {
      return {
        status: 200,
        text: JSON.stringify([
          ['urlkey', 'timestamp', 'original', 'mimetype', 'statuscode', 'digest', 'length'],
          ['com,example)/', '20020120142510', 'http://example.com:80/', 'text/html', '200', 'H', '1792'],
          ['com,example)/', '20020328012821', 'http://www.example.com:80/', 'text/html', '200', 'U', '481'],
        ]),
      }
    }
    if (url.includes('hn.algolia.com')) return { status: 200, text: '{"hits":[]}' }
    if (url.includes('cavalier.hudsonrock.com')) return { status: 200, text: '{"stealers":[]}' }
    return { status: 404, text: 'Not found' }
  }

  const result = await runChecks({ target: 'example.com', targetType: 'username', request })
  assert.deepEqual(result.archive, { count: 2, firstAt: '2002-01-20', lastAt: '2002-03-28' })
  assert.deepEqual(result.posts, [])
  assert.equal(result.stealers, null)
  // Every site answered 404: checked, and not one of them a profile.
  assert.equal(result.sites.length, BUILTIN_SITES.length - 1)
  assert.equal(result.sites.filter((site) => site.found).length, 0)
  // Wikipedia answered 404 with no miss marker, so it is skipped, not a miss.
  assert.deepEqual(result.skipped.map((row) => row.name), ['Wikipedia'])

  // A budget spent while the list was still loading stops the rest, recorded.
  const spent = await runChecks({
    target: 'testperson',
    targetType: 'username',
    budgetMs: 50,
    request: async (url) => {
      if (url === WMN_DATA) {
        await new Promise((resolve) => setTimeout(resolve, 80))
        return { status: 200, text: '{"sites":[]}' }
      }
      return { status: 200, text: '{}' }
    },
  })
  assert.deepEqual(spent.sites, [])
  assert.ok(spent.skipped.length >= BUILTIN_SITES.length)
  assert.ok(spent.skipped.every((row) => row.reason === 'Out of time.'))
})
