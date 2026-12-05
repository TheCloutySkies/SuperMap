import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_EDGES, MAX_NODES, nodesFromPerson } from './person-map.mjs'

// Shapes trimmed from each service's own answer. No test here touches the
// network: an answer is only ever parsed.
const keybaseAnswer = {
  status: { code: 0, name: 'OK' },
  them: [{
    id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    basename: 'testperson',
    profile: {
      full_name: 'Test Person',
      bio: 'Investigates things',
      location: 'Toronto, Canada',
    },
    proofs_summary: {
      all: [
        { proof_type: 'github', namwith_domain: 'testperson@github', service_url: 'https://github.com/testperson', state: 1 },
        { proof_type: 'reddit', namwith_domain: 'testperson@reddit', service_url: 'https://www.reddit.com/user/testperson', state: 1 },
      ],
    },
  }],
}

const githubAnswer = {
  login: 'testperson',
  name: 'Test Person',
  html_url: 'https://github.com/testperson',
  company: 'Example Ltd',
  location: 'Toronto',
  created_at: '2012-03-04T05:06:07Z',
  public_repos: 12,
  followers: 34,
}

const redditAnswer = {
  kind: 't2',
  data: {
    name: 'testperson',
    link_karma: 100,
    comment_karma: 20,
    total_karma: 120,
    created_utc: 1500000000,
    public_description: 'Reads more than writes',
  },
}

test('four sources answer for one person, and only a proof is called the same', () => {
  const result = nodesFromPerson({
    keybase: keybaseAnswer,
    github: githubAnswer,
    githubOrgs: [{ login: 'example-org', html_url: 'https://github.com/example-org', description: 'An example' }],
    reddit: redditAnswer,
    redditRecent: {
      data: {
        children: [{
          data: { title: 'A post about a thing', subreddit: 'osint', permalink: '/r/osint/comments/abc/a_post/' },
        }],
      },
    },
    wikidata: { search: [{ id: 'Q42', label: 'Test Person', description: 'a fictional person' }] },
  }, 'testperson', 'username')

  assert.deepEqual(
    result.nodes.map((node) => node.kind),
    ['person', 'location', 'link', 'link', 'link', 'org', 'link', 'xpost', 'text'],
  )

  const person = result.nodes[0]
  assert.equal(person.id, 'pp-person')
  assert.equal(person.title, 'Test Person')
  assert.equal(person.data.handle, 'testperson')
  assert.equal(person.data.location, 'Toronto, Canada')
  assert.equal(person.data.profiles, 'Keybase, GitHub, Reddit, Wikidata')
  assert.equal(person.data.repos, '12')
  assert.equal(person.data.followers, '34')
  assert.equal(person.data.karma, '120')
  assert.equal(person.data.joined, '2012-03-04')
  assert.equal(person.confidence, 0.8)
  assert.equal(person.ref.url, 'https://keybase.io/testperson')

  // A profile place is a location with no position: the map places it later.
  const place = result.nodes.find((node) => node.id === 'pp-place')
  assert.equal(place.kind, 'location')
  assert.equal(place.lat, undefined)
  assert.equal(place.lon, undefined)

  // Both GitHub and Reddit are proved on Keybase, so both are 0.9 same-as.
  assert.equal(result.edges.find((edge) => edge.to === 'pp-github').confidence, 0.9)
  assert.equal(result.edges.find((edge) => edge.to === 'pp-reddit').confidence, 0.9)
  assert.equal(result.edges.filter((edge) => edge.type === 'same-as').length, 4)
  assert.equal(result.edges.find((edge) => edge.to === 'pp-gh-org-0').type, 'part-of')

  const post = result.nodes.find((node) => node.kind === 'xpost')
  assert.equal(post.title, 'A post about a thing')
  assert.equal(post.data.channel, 'r/osint')
  assert.equal(post.ref.url, 'https://www.reddit.com/r/osint/comments/abc/a_post/')

  // Wikidata is a name match: `related` at low confidence, never `same-as`.
  const wiki = result.nodes.find((node) => node.source === 'Wikidata · candidate')
  assert.equal(wiki.kind, 'text')
  assert.equal(wiki.ref.url, 'https://www.wikidata.org/wiki/Q42')
  assert.equal(result.edges.find((edge) => edge.to === wiki.id).type, 'related')
  assert.equal(result.edges.find((edge) => edge.to === wiki.id).confidence, 0.4)
})

test('the wider keyless sources add accounts and papers, and a name match stays related', () => {
  const result = nodesFromPerson({
    bluesky: {
      did: 'did:plc:testperson',
      handle: 'testperson.bsky.social',
      displayName: 'Test Person',
      description: 'Investigates things',
      followersCount: 12,
      createdAt: '2024-01-02T03:04:05Z',
    },
    mastodon: {
      id: '1',
      acct: 'testperson',
      username: 'testperson',
      display_name: 'Test Person',
      note: '<p>Investigates <b>things</b></p>',
      url: 'https://mastodon.social/@testperson',
      created_at: '2019-05-06T00:00:00Z',
      followers_count: 7,
    },
    gitlab: {
      username: 'testperson',
      name: 'Test Person',
      bio: 'Builds things',
      location: 'Montreal',
      web_url: 'https://gitlab.com/testperson',
      created_at: '2020-02-03T00:00:00Z',
    },
    // The keyserver answers an armored key; the map only reads that one exists.
    pgp: { found: true },
    openalex: {
      results: [{ id: 'https://openalex.org/A1', display_name: 'Test Person', works_count: 40, cited_by_count: 120 }],
    },
    crossref: {
      message: { items: [{ DOI: '10.1234/abc', title: ['A paper about a thing'], URL: 'https://doi.org/10.1234/abc' }] },
    },
    pubmed: {
      ids: ['12345678'],
      summary: { result: { 12345678: { title: 'A study of a thing', source: 'J Test', pubdate: '2022 Mar' } } },
    },
  }, 'testperson', 'username')

  assert.deepEqual(
    result.nodes.map((node) => node.kind),
    ['person', 'location', 'link', 'link', 'link', 'link', 'text', 'link', 'link'],
  )

  const person = result.nodes[0]
  assert.equal(person.title, 'Test Person')
  assert.equal(person.data.profiles, 'GitLab, Bluesky, Mastodon, OpenPGP, OpenAlex, Crossref, PubMed')
  assert.equal(person.data.location, 'Montreal')
  assert.equal(person.data.bio, 'Builds things')
  // The earliest join any profile states, not the one a source answered first.
  assert.equal(person.data.joined, '2020-02-03')

  const bluesky = result.nodes.find((node) => node.id === 'pp-bluesky')
  assert.equal(bluesky.ref.url, 'https://bsky.app/profile/testperson.bsky.social')
  assert.equal(bluesky.data.followers, '12')

  const mastodon = result.nodes.find((node) => node.id === 'pp-mastodon')
  // Mastodon's note arrives as HTML and is read as text.
  assert.equal(mastodon.data.summary, 'Investigates things')
  assert.equal(mastodon.data.followers, '7')
  assert.equal(mastodon.ref.url, 'https://mastodon.social/@testperson')

  const gitlab = result.nodes.find((node) => node.id === 'pp-gitlab')
  assert.equal(gitlab.ref.url, 'https://gitlab.com/testperson')

  const pgp = result.nodes.find((node) => node.id === 'pp-pgp')
  assert.equal(pgp.ref.url, 'https://keys.openpgp.org/search?q=testperson')

  const author = result.nodes.find((node) => node.id === 'pp-openalex-0')
  assert.equal(author.kind, 'text')
  assert.equal(author.ref.url, 'https://openalex.org/A1')
  assert.equal(author.data.works, '40')

  const paper = result.nodes.find((node) => node.id === 'pp-crossref-0')
  assert.equal(paper.title, 'A paper about a thing')
  assert.equal(paper.ref.url, 'https://doi.org/10.1234/abc')

  const study = result.nodes.find((node) => node.id === 'pp-pubmed-0')
  assert.equal(study.title, 'A study of a thing')
  assert.equal(study.data.journal, 'J Test')
  assert.equal(study.ref.url, 'https://pubmed.ncbi.nlm.nih.gov/12345678/')

  // None of these three is proved on Keybase, so each is the same handle
  // elsewhere at 0.6 — and no name match is ever a `same-as`.
  assert.equal(result.edges.filter((edge) => edge.type === 'same-as').length, 3)
  for (const id of ['pp-bluesky', 'pp-mastodon', 'pp-gitlab']) {
    const edge = result.edges.find((row) => row.to === id)
    assert.equal(edge.confidence, 0.6)
    assert.match(edge.note, /not proved/)
  }
  assert.equal(result.edges.filter((edge) => edge.type === 'related').length, 4)
})

test('without a proof the accounts are still linked, but as unproved', () => {
  const result = nodesFromPerson({
    github: { login: 'exampleuser', html_url: 'https://github.com/exampleuser' },
    wikidata: { search: [{ id: 'Q1', label: 'Example User' }] },
  }, 'exampleuser', 'username')

  const person = result.nodes[0]
  assert.equal(person.title, 'exampleuser')
  assert.equal(person.data.handle, 'exampleuser')
  assert.equal(person.data.profiles, 'GitHub, Wikidata')
  assert.equal(person.data.joined, undefined)
  assert.equal(person.confidence, 0.6)

  const githubEdge = result.edges.find((edge) => edge.to === 'pp-github')
  assert.equal(githubEdge.type, 'same-as')
  assert.equal(githubEdge.confidence, 0.6)
  assert.match(githubEdge.note, /not proved/)
  // Nothing unproved is ever presented as the same person.
  assert.equal(result.edges.filter((edge) => edge.type === 'same-as').length, 1)
})

test('no answer at all is an empty result; a refusal is a failed request', () => {
  assert.deepEqual(nodesFromPerson({}, 'nobody', 'username'), { nodes: [], edges: [] })
  assert.deepEqual(nodesFromPerson({ keybase: { status: { code: 205, name: 'NOT_FOUND' }, them: [] } }, 'nobody'), { nodes: [], edges: [] })
  assert.deepEqual(nodesFromPerson({ wikidata: { search: [] } }, 'nobody'), { nodes: [], edges: [] })

  assert.throws(
    () => nodesFromPerson({ keybase: { status: { code: 101, name: 'INPUT_ERROR' } } }, 'nobody'),
    /Keybase answered/,
  )
  assert.throws(
    () => nodesFromPerson({ github: { message: 'API rate limit exceeded for 1.2.3.4.' } }, 'nobody'),
    /GitHub answered/,
  )
  assert.throws(
    () => nodesFromPerson({ reddit: { message: 'Forbidden', error: 403 } }, 'nobody'),
    /Reddit answered/,
  )
  assert.throws(
    () => nodesFromPerson({ wikidata: { error: { code: 'badquery', info: 'The query is not valid' } } }, 'nobody'),
    /Wikidata answered/,
  )
  // Each of these answers 200 with a refusal body: a failed request, not a miss.
  assert.throws(
    () => nodesFromPerson({ bluesky: { error: 'InvalidRequest', message: 'username does not have a valid format' } }, 'nobody'),
    /Bluesky answered/,
  )
  assert.throws(
    () => nodesFromPerson({ mastodon: { error: 'Record not found' } }, 'nobody'),
    /Mastodon answered/,
  )
  assert.throws(
    () => nodesFromPerson({ gitlab: { message: '403 Forbidden' } }, 'nobody'),
    /GitLab answered/,
  )
  assert.throws(
    () => nodesFromPerson({ openalex: { error: 'Invalid query parameters error.' } }, 'nobody'),
    /OpenAlex answered/,
  )
})

test('a huge answer stays inside the caps and every link names a node it kept', () => {
  const result = nodesFromPerson({
    keybase: {
      status: { code: 0, name: 'OK' },
      them: [{
        basename: 'busy',
        profile: { full_name: 'Busy Person' },
        proofs_summary: {
          all: Array.from({ length: 40 }, (_, index) => ({
            proof_type: index % 2 ? 'github' : 'twitter',
            namwith_domain: `busy${index}@service`,
            service_url: `https://example.com/busy/${index}`,
          })),
        },
      }],
    },
    githubOrgs: Array.from({ length: 40 }, (_, index) => ({
      login: `org-${index}`,
      html_url: `https://github.com/org-${index}`,
    })),
    redditRecent: {
      data: {
        children: Array.from({ length: 40 }, (_, index) => ({
          data: { title: `Post ${index}`, subreddit: 'osint', permalink: `/r/osint/${index}` },
        })),
      },
    },
    openalex: {
      results: Array.from({ length: 40 }, (_, index) => ({ id: `https://openalex.org/A${index}`, display_name: `Author ${index}` })),
    },
    crossref: {
      message: {
        items: Array.from({ length: 40 }, (_, index) => ({ DOI: `10.1234/${index}`, title: [`Paper ${index}`] })),
      },
    },
    pubmed: {
      ids: Array.from({ length: 40 }, (_, index) => String(index)),
      summary: {
        result: Object.fromEntries(Array.from({ length: 40 }, (_, index) => [String(index), { title: `Study ${index}` }])),
      },
    },
    wikidata: { search: Array.from({ length: 300 }, (_, index) => ({ id: `Q${index}`, label: `Candidate ${index}` })) },
  }, 'busy', 'username')

  assert.ok(result.nodes.length <= MAX_NODES)
  assert.ok(result.edges.length <= MAX_EDGES)
  assert.equal(new Set(result.nodes.map((node) => node.id)).size, result.nodes.length)
  assert.equal(new Set(result.nodes.map((node) => node.title)).size, result.nodes.length)

  const ids = new Set(result.nodes.map((node) => node.id))
  for (const edge of result.edges) {
    assert.ok(ids.has(edge.from), `edge from ${edge.from} names no node`)
    assert.ok(ids.has(edge.to), `edge to ${edge.to} names no node`)
  }

  // Each source keeps its own share, so one huge answer cannot crowd the rest.
  assert.equal(result.nodes.filter((node) => node.source === 'Keybase · proof').length, 12)
  assert.equal(result.nodes.filter((node) => node.kind === 'org').length, 6)
  assert.equal(result.nodes.filter((node) => node.kind === 'xpost').length, 3)
  assert.equal(result.nodes.filter((node) => node.source === 'Wikidata · candidate').length, 3)
  assert.equal(result.nodes.filter((node) => node.source === 'OpenAlex · candidate').length, 3)
  assert.equal(result.nodes.filter((node) => node.source === 'Crossref · paper').length, 3)
  assert.equal(result.nodes.filter((node) => node.source === 'PubMed · paper').length, 3)
})


test('the site checks and the four keyless APIs add hints beside the person', () => {
  const result = nodesFromPerson({
    keybase: keybaseAnswer,
    checks: {
      sites: [
        { name: 'Codeberg', label: 'Codeberg', url: 'https://codeberg.org/testperson', found: true },
        { name: 'Dribbble', label: 'Dribbble', url: 'https://dribbble.com/testperson', found: false },
        { name: 'Speaker Deck', label: 'Speaker Deck', url: 'https://speakerdeck.com/testperson', found: true },
      ],
      skipped: [],
      breaches: { total: 3, names: ['LinkedIn', 'Xsplit'] },
      stealers: { total: 1 },
      posts: [{ title: 'A story about a thing', url: 'https://news.ycombinator.com/item?id=1', at: '2024-01-02T03:04:05Z' }],
      archive: { count: 2, firstAt: '2002-01-20', lastAt: '2002-03-28' },
    },
  }, 'testperson', 'username')

  const person = result.nodes[0]
  // Two of the three sites answered for the handle, and only those are filed.
  assert.equal(person.data.sites, '2 of 3')
  for (const source of ['Site checks', 'XposedOrNot', 'Hudson Rock', 'Hacker News', 'Wayback']) {
    assert.match(person.data.profiles, new RegExp(source))
  }

  const sites = result.nodes.filter((node) => node.source.startsWith('Site check ·'))
  assert.deepEqual(sites.map((node) => node.title), ['Codeberg: testperson', 'Speaker Deck: testperson'])
  assert.equal(sites[0].ref.url, 'https://codeberg.org/testperson')
  for (const node of sites) {
    // A site that answers the same handle is a hint: `related`, never `same-as`.
    const edge = result.edges.find((row) => row.to === node.id)
    assert.equal(edge.type, 'related')
    assert.equal(edge.confidence, 0.6)
    assert.match(edge.note, /not proved/)
  }
  assert.ok(!result.nodes.some((node) => node.title === 'Dribbble: testperson'))

  const breaches = result.nodes.find((node) => node.id === 'pp-breaches')
  assert.equal(breaches.kind, 'text')
  assert.equal(breaches.title, '3 breaches name this account')
  assert.equal(breaches.data.summary, 'LinkedIn, Xsplit')
  assert.equal(result.edges.find((edge) => edge.to === 'pp-breaches').confidence, 0.5)

  const stealers = result.nodes.find((node) => node.id === 'pp-stealers')
  assert.equal(stealers.title, '1 infostealer log names this login')
  assert.equal(stealers.ref.url, 'https://cavalier.hudsonrock.com/')

  const post = result.nodes.find((node) => node.id === 'pp-hn-post-0')
  assert.equal(post.kind, 'xpost')
  assert.equal(post.title, 'A story about a thing')
  assert.equal(post.ref.url, 'https://news.ycombinator.com/item?id=1')
  assert.equal(result.edges.find((edge) => edge.to === 'pp-hn-post-0').type, 'mentions')

  const archive = result.nodes.find((node) => node.id === 'pp-archive')
  assert.equal(archive.kind, 'text')
  assert.equal(archive.data.captures, '2')
  assert.equal(archive.ref.url, 'https://web.archive.org/web/*/testperson')
})
