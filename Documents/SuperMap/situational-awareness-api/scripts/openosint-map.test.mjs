import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  kindForValue,
  mergeCommandNodes,
  nodesFromCommand,
} from './openosint-map.mjs'

// Shapes distilled from the CLI reference's examples and from what passive
// collectors usually return. No test here touches the network.
const dnsOutput = {
  command: 'dns',
  target: 'example.com',
  data: {
    records: {
      a: ['192.0.2.10', '192.0.2.11'],
      ns: ['ns1.example.net.', 'ns2.example.net.'],
      mx: ['mail.example.net'],
      txt: ['v=spf1 -all'],
    },
    spf: 'v=spf1 -all',
    dmarc: 'v=DMARC1; p=reject;',
    source: 'dns',
  },
}

const whoisOutput = [
  {
    registrar: 'Example Registrar, Inc.',
    domain_name: 'EXAMPLE.COM',
    name_servers: ['A.IANA-SERVERS.NET.', 'B.IANA-SERVERS.NET.'],
    emails: ['abuse@example.net', 'abuse@example.net'],
    updated_date: '2025-08-14T00:00:00Z',
  },
]

const ipOutput = {
  ip: '203.0.113.4',
  hostname: 'edge.example.net',
  city: 'Amsterdam',
  country: 'NL',
  org: 'AS64500 Example Transit',
  loc: '52.3676,4.9041',
  source_url: 'https://ipinfo.io/203.0.113.4',
}

const exposureOutput = {
  graded: false,
  checks: [
    { name: 'email', status: 'OK', mode: 'passive' },
    { name: 'registration', status: 'OK', mode: 'passive' },
  ],
  findings: [
    {
      id: 'dmarc_no_rua',
      severity: 'LOW',
      title: 'DMARC has no aggregate report address',
      fix: 'Add rua=mailto:dmarc@example.net so reports arrive.',
      url: 'https://dmarc.org/',
    },
  ],
}

const dorksOutput = [
  { name: 'Indexed pages', query: 'site:example.com', url: 'https://www.google.com/search?q=site%3Aexample.com' },
]

test('values become the kind a case can use', () => {
  assert.equal(kindForValue('person@example.com'), 'person')
  assert.equal(kindForValue('www.example.net.'), 'org')
  assert.equal(kindForValue('203.0.113.4'), 'org')
  assert.equal(kindForValue('999.999.999.999'), 'text')
  assert.equal(kindForValue('2001:db8::1'), 'org')
  assert.equal(kindForValue('https://example.net/report'), 'link')
  assert.equal(kindForValue('Amsterdam'), 'text')
})

test('dns leaves become deduped, source-labelled nodes', () => {
  const nodes = nodesFromCommand('dns', dnsOutput, 'example.com')
  assert.ok(nodes.length >= 6)
  assert.deepEqual(nodes.map((node) => node.title), [
    '192.0.2.10',
    '192.0.2.11',
    'ns1.example.net.',
    'ns2.example.net.',
    'mail.example.net',
    'v=spf1 -all',
    'v=DMARC1; p=reject;',
  ])
  assert.equal(nodes[0].kind, 'org')
  assert.equal(nodes[0].source, 'OpenOSINT · dns')
  assert.equal(nodes[0].data.command, 'dns')
  assert.equal(nodes[0].data.key, 'data.records.a[0]')
  assert.ok(nodes[0].id)
})

test('whois lists and emails survive, with no duplicate emails', () => {
  const nodes = nodesFromCommand('whois', whoisOutput, 'example.com')
  const email = nodes.filter((node) => node.kind === 'person')
  assert.equal(email.length, 1)
  assert.equal(email[0].title, 'abuse@example.net')
  assert.ok(nodes.some((node) => node.title === 'Example Registrar, Inc.'))
  assert.ok(nodes.some((node) => node.title === 'A.IANA-SERVERS.NET.'))
  assert.ok(nodes.every((node) => node.title.length <= 180))
})

test('an ip answer keeps its source url on the nodes it produced', () => {
  const nodes = nodesFromCommand('ip', ipOutput, '203.0.113.1')
  const hostname = nodes.find((node) => node.title === 'edge.example.net')
  assert.equal(hostname.kind, 'org')
  assert.equal(hostname.ref.url, 'https://ipinfo.io/203.0.113.4')
  const city = nodes.find((node) => node.title === 'Amsterdam')
  assert.equal(city.kind, 'text')
  assert.ok(!nodes.some((node) => node.title === '203.0.113.4')) // the target echo
})

// Captured from the CLI itself (openosint 2.38.2), trimmed: every answer is
// `{ tool, target, timestamp, results: [lines], error }`, and the lines carry
// the CLI's own markers.
const realDns = {
  tool: 'search_dns',
  target: 'example.com',
  timestamp: '2026-12-02T08:30:49.112774+00:00',
  results: [
    '[DNS] Domain: example.com',
    '[DNS] A: 172.66.147.243, 104.20.23.154',
    '[DNS] MX records:',
    '• 0 .',
    '[DNS] SPF: v=spf1 -all',
    '[DNS] DKIM not checked: selector probing is enumeration (needs --allow-active).',
  ],
  error: null,
}

const realRdap = {
  tool: 'search_rdap',
  target: 'example.com',
  timestamp: '2026-12-02T08:31:13.853842+00:00',
  results: [
    "RDAP registration data for 'example.com':",
    '[+] Registered: 1995-08-14T04:00:00Z',
    '[*] RDAP omits registrant contact details by design (ICANN redaction policy).',
  ],
  error: null,
}

const realExposure = {
  domain: 'example.com',
  checked_at: '2026-12-02T08:31:33+00:00',
  duration_ms: 1104,
  grade: null,
  score: null,
  checks: {
    email: {
      status: 'ok',
      noise: 'passive',
      dns_lookups: [{ name: '_dmarc.example.com', type: 'TXT', dns_source: 'authoritative', ns_ip: '108.162.195.228' }],
    },
  },
  findings: [
    {
      id: 'dmarc_no_rua',
      category: 'email',
      severity: 'low',
      title: 'DMARC has no aggregate report address',
      evidence: 'v=DMARC1;p=reject;sp=reject (found at _dmarc.example.com)',
    },
  ],
}

test('exposure findings and dork links are evidence too', () => {
  const nodes = nodesFromCommand('exposure', exposureOutput, 'example.com')
  const finding = nodes.find((node) => node.title === 'LOW: DMARC has no aggregate report address')
  assert.ok(finding)
  assert.equal(finding.ref.url, 'https://dmarc.org/')
  assert.equal(finding.data.command, 'exposure')
  assert.equal(finding.source, 'OpenOSINT · exposure')

  const dorks = nodesFromCommand('dorks', dorksOutput, 'example.com')
  const link = dorks.find((node) => node.kind === 'link')
  assert.ok(link)
  assert.match(link.title, /^https:\/\/www\.google\.com/)
})

test('the tool name, the run timestamp and the headings never become findings', () => {
  const titles = nodesFromCommand('dns', realDns, 'example.com').map((node) => node.title)
  assert.deepEqual(titles, [
    'Domain: example.com',
    'A: 172.66.147.243, 104.20.23.154',
    'SPF: v=spf1 -all',
    'DKIM not checked: selector probing is enumeration (needs --allow-active).',
  ])
  assert.ok(!titles.includes('search_dns'))
  assert.ok(!titles.some((title) => title.startsWith('2026-')))
  assert.ok(!titles.includes('MX records:'))
  assert.ok(!titles.includes('0 .'))
})

test("the CLI's notes are dropped and its field lines are kept", () => {
  const nodes = nodesFromCommand('rdap', realRdap, 'example.com')
  assert.deepEqual(nodes.map((node) => node.title), ['Registered: 1995-08-14T04:00:00Z'])
})

test('an exposure report yields its findings and none of its DNS plumbing', () => {
  const nodes = nodesFromCommand('exposure', realExposure, 'example.com')
  assert.deepEqual(nodes.map((node) => node.title), ['LOW: DMARC has no aggregate report address'])
  assert.equal(nodes[0].data.key, 'dmarc_no_rua')
  assert.match(nodes[0].data.evidence, /^v=DMARC1/)

  const bare = { ...realExposure, findings: [] }
  assert.deepEqual(nodesFromCommand('exposure', bare, 'example.com'), [])
})

test('raw stdout, junk and empty answers cannot crash a run', () => {
  assert.deepEqual(nodesFromCommand('dns', 'not json at all', 'example.com'), [])
  assert.deepEqual(nodesFromCommand('dns', null, 'example.com'), [])
  assert.deepEqual(nodesFromCommand('dns', { records: { a: [] } }, 'example.com'), [])
  const nodes = nodesFromCommand('dns', `[SCAN RESULTS]\n${JSON.stringify(dnsOutput)}`, 'example.com')
  assert.ok(nodes.length > 0)
})

test('commands are merged once per item and capped hard', () => {
  const merged = mergeCommandNodes([
    { command: 'dns', output: dnsOutput },
    { command: 'whois', output: whoisOutput },
    { command: 'rdap', output: whoisOutput },
  ], 'example.com')
  assert.ok(merged.length > 0)
  assert.ok(merged.length <= 120)
  assert.equal(new Set(merged.map((node) => node.id)).size, merged.length)
  assert.equal(merged.filter((node) => node.title === 'abuse@example.net').length, 1)
  assert.equal(merged[0].id, 'oo-0')

  const huge = mergeCommandNodes([
    { command: 'dns', output: { values: Array.from({ length: 500 }, (_, i) => `host-${i}.example.net`) } },
  ])
  assert.equal(huge.length, 120)
})


test('an ip answer places its coordinates as one location node', () => {
  const nodes = nodesFromCommand('ip', ipOutput, '203.0.113.1')
  const place = nodes.find((node) => node.kind === 'location')
  assert.ok(place)
  assert.equal(place.title, 'Amsterdam, NL')
  assert.equal(place.lat, 52.3676)
  assert.equal(place.lon, 4.9041)
  assert.equal(place.data.key, 'loc')
  assert.equal(place.data.city, 'Amsterdam')
  assert.equal(place.ref.url, 'https://ipinfo.io/203.0.113.4')
  // A case's map draws a node only with both coordinates, so they are numbers.
  assert.ok(Number.isFinite(place.lat) && Math.abs(place.lat) <= 90)
  assert.ok(Number.isFinite(place.lon) && Math.abs(place.lon) <= 180)
})

test('coordinates split in two fields place a node; a bad pair places none', () => {
  const split = nodesFromCommand('ip', { latitude: 52.3676, longitude: 4.9041 }, 'x')
  const place = split.find((node) => node.kind === 'location')
  assert.ok(place)
  assert.equal(place.lat, 52.3676)
  assert.equal(place.lon, 4.9041)

  const outOfRange = nodesFromCommand('ip', { loc: '999,4.9041' }, 'x')
  assert.ok(!outOfRange.some((node) => node.kind === 'location'))
  const notAPair = nodesFromCommand('ip', { city: 'Amsterdam', loc: 'Amsterdam' }, 'x')
  assert.ok(!notAPair.some((node) => node.kind === 'location'))
  // An answer without coordinates keeps every item, just none on the map.
  const bare = nodesFromCommand('dns', dnsOutput, 'example.com').filter((node) => node.kind === 'location')
  assert.deepEqual(bare, [])
})
