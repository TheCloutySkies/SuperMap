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
})
