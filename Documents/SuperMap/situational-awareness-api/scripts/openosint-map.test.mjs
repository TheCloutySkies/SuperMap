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

test('exposure findings and dork links are evidence too', () => {
  const nodes = nodesFromCommand('exposure', exposureOutput, 'example.com')
  const finding = nodes.find((node) => node.title === 'DMARC has no aggregate report address')
  assert.ok(finding)
  assert.equal(finding.ref.url, 'https://dmarc.org/')
  assert.equal(finding.data.command, 'exposure')
  assert.equal(finding.source, 'OpenOSINT · exposure')

  const dorks = nodesFromCommand('dorks', dorksOutput, 'example.com')
  const link = dorks.find((node) => node.kind === 'link')
  assert.ok(link)
  assert.match(link.title, /^https:\/\/www\.google\.com/)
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
