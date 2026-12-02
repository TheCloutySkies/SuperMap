import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_NODES, nodesFromUrlhaus } from './urlhaus-map.mjs'

// Shapes from the abuse.ch v1 documentation, trimmed. No test here touches the
// network: an answer is only ever parsed.
const hostAnswer = {
  query_status: 'ok',
  urlhaus_reference: 'https://urlhaus.abuse.ch/host/203.0.113.4/',
  host: '203.0.113.4',
  firstseen: '2026-11-28 09:14:02 UTC',
  url_count: '2',
  blacklists: { spamhaus_dbl: 'not listed', surbl: 'not listed' },
  urls: [
    {
      id: '3700001',
      urlhaus_reference: 'https://urlhaus.abuse.ch/url/3700001/',
      url: 'http://203.0.113.4:8080/bin.sh',
      url_status: 'online',
      date_added: '2026-11-28 09:14:02 UTC',
      threat: 'malware_download',
      tags: ['elf', 'mozi'],
      reporter: 'abuse_ch',
    },
    {
      id: '3700002',
      urlhaus_reference: 'https://urlhaus.abuse.ch/url/3700002/',
      url: 'http://203.0.113.4:8080/bin.sh',
      url_status: 'offline',
      threat: 'malware_download',
    },
  ],
}

const urlAnswer = {
  query_status: 'ok',
  id: '3700001',
  urlhaus_reference: 'https://urlhaus.abuse.ch/url/3700001/',
  url: 'http://203.0.113.4:8080/bin.sh',
  url_status: 'online',
  date_added: '2026-11-28 09:14:02 UTC',
  threat: 'malware_download',
  tags: ['elf', 'mozi'],
  payloads: [{ filename: 'bin.sh', signature: 'ELF', response_size: '1024' }],
}

test('a host answer keeps the host and each reported URL once', () => {
  const nodes = nodesFromUrlhaus('host', hostAnswer, '203.0.113.4')
  assert.deepEqual(nodes.map((node) => node.kind), ['org', 'link'])
  const host = nodes[0]
  assert.equal(host.title, '203.0.113.4')
  assert.equal(host.source, 'URLhaus · host')
  assert.equal(host.ref.url, 'https://urlhaus.abuse.ch/host/203.0.113.4/')
  assert.equal(host.data.firstSeen, '2026-11-28 09:14:02 UTC')
  assert.equal(host.data.urlCount, '2')
  assert.match(host.data.blacklists, /spamhaus_dbl:not listed/)

  const url = nodes[1]
  assert.equal(url.kind, 'link')
  assert.equal(url.title, 'http://203.0.113.4:8080/bin.sh')
  assert.equal(url.data.status, 'online')
  assert.equal(url.data.threat, 'malware_download')
  assert.deepEqual(url.tags, ['elf', 'mozi'])
  // Two rows for one URL are one item, and it keeps its online status.
  assert.equal(nodes.filter((node) => node.kind === 'link').length, 1)
  assert.equal(url.confidence, 0.7)
})

test('a URL answer keeps the URL and its payloads', () => {
  const nodes = nodesFromUrlhaus('url', urlAnswer, 'http://203.0.113.4:8080/bin.sh')
  assert.deepEqual(nodes.map((node) => node.kind), ['link', 'text'])
  assert.equal(nodes[0].title, 'http://203.0.113.4:8080/bin.sh')
  assert.equal(nodes[0].ref.url, 'https://urlhaus.abuse.ch/url/3700001/')
  assert.equal(nodes[1].title, 'bin.sh')
  assert.equal(nodes[1].data.signature, 'ELF')
  assert.equal(nodes[1].data.size, '1024')
  assert.equal(nodes[1].source, 'URLhaus · url')
})

test('no_results is an answer; anything else is a failed request', () => {
  assert.deepEqual(nodesFromUrlhaus('host', { query_status: 'no_results' }, '203.0.113.9'), [])
  assert.deepEqual(nodesFromUrlhaus('host', null, '203.0.113.9'), [])
  assert.deepEqual(nodesFromUrlhaus('host', 'not json at all', '203.0.113.9'), [])
  // A refused key or an unsupported endpoint must fail the request, or the panel
  // would show a scan that answered "nothing" when it never ran.
  assert.throws(() => nodesFromUrlhaus('host', { query_status: 'illegal_authkey' }, '203.0.113.9'), /URLhaus answered/)
  assert.throws(() => nodesFromUrlhaus('host', {}, '203.0.113.9'), /URLhaus answered/)
})

test('the answer text parses, and a huge answer is capped', () => {
  const nodes = nodesFromUrlhaus('url', JSON.stringify(urlAnswer), 'http://203.0.113.4:8080/bin.sh')
  assert.ok(nodes.length > 0)

  const huge = {
    query_status: 'ok',
    host: '203.0.113.4',
    urls: Array.from({ length: 500 }, (_, index) => ({
      url: `http://203.0.113.4/${index}.sh`,
      url_status: 'online',
    })),
  }
  const capped = nodesFromUrlhaus('host', huge, '203.0.113.4')
  assert.equal(capped.length, MAX_NODES)
  assert.equal(new Set(capped.map((node) => node.title)).size, MAX_NODES)
})
