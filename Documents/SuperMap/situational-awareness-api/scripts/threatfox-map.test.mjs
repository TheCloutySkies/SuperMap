import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_NODES, MAX_SAMPLES, nodesFromThreatFox } from './threatfox-map.mjs'

// Shapes from the abuse.ch v1 documentation, trimmed. No test here touches the
// network: an answer is only ever parsed.
const iocAnswer = {
  query_status: 'ok',
  data: [
    {
      id: '12',
      ioc: '203.0.113.4:443',
      threat_type: 'botnet_cc',
      threat_type_desc: 'Indicator that identifies a botnet command&control server (C&C)',
      ioc_type: 'ip:port',
      ioc_type_desc: 'ip:port combination that is used for botnet Command&control (C&C)',
      malware: 'win.cobalt_strike',
      malware_printable: 'Cobalt Strike',
      malware_alias: 'Agentemis,BEACON,CobaltStrike',
      malware_malpedia: 'https://malpedia.caad.fkie.fraunhofer.de/details/win.cobalt_strike',
      confidence_level: 75,
      first_seen: '2026-11-28 09:10:23 UTC',
      last_seen: null,
      reference: 'https://x.com/example/status/1',
      reporter: 'abuse_ch',
      tags: ['CobaltStrike', 'exe'],
      malware_samples: [
        {
          time_stamp: '2026-11-28 10:18:06 UTC',
          md5_hash: '5b7e82e051ade4b14d163eea2a17bf8b',
          sha256_hash: 'b325c92fa540edeb89b95dbfd4400c1cb33599c66859a87aead820e568a2ebe7',
          malware_bazaar: 'https://bazaar.abuse.ch/sample/b325c92fa540edeb89b95dbfd4400c1cb33599c66859a87aead820e568a2ebe7/',
        },
      ],
    },
  ],
}

const hashAnswer = {
  query_status: 'ok',
  data: [
    {
      id: '4726',
      ioc: 'http://harold.example:3606/is-ready',
      threat_type: 'botnet_cc',
      ioc_type: 'url',
      malware: 'win.houdini',
      malware_printable: 'Houdini',
      confidence_level: 100,
      first_seen: '2026-11-27 14:50:33 UTC',
      tags: ['WSHRAT'],
    },
    {
      id: '4727',
      ioc: 'harold.example',
      threat_type: 'botnet_cc',
      ioc_type: 'domain',
      malware: 'win.houdini',
      malware_printable: 'Houdini',
      confidence_level: 50,
      first_seen: '2026-11-26 14:50:35 UTC',
      last_seen: '2026-11-29 08:00:00 UTC',
    },
  ],
}

test('an indicator answer keeps the indicator, its malware family and its samples', () => {
  const nodes = nodesFromThreatFox(iocAnswer, '203.0.113.4:443')
  assert.deepEqual(nodes.map((node) => node.kind), ['org', 'signal', 'text'])

  const indicator = nodes[0]
  assert.equal(indicator.title, '203.0.113.4:443')
  assert.equal(indicator.data.iocType, 'ip:port')
  assert.equal(indicator.data.threatType, 'botnet_cc')
  assert.equal(indicator.data.malware, 'Cobalt Strike')
  assert.equal(indicator.data.confidence, '75')
  assert.equal(indicator.confidence, 0.75)
  assert.deepEqual(indicator.tags, ['CobaltStrike', 'exe'])
  assert.equal(indicator.ref.url, 'https://x.com/example/status/1')

  const family = nodes[1]
  assert.equal(family.title, 'Cobalt Strike')
  assert.equal(family.source, 'ThreatFox · malware')
  assert.equal(family.data.family, 'win.cobalt_strike')
  assert.match(family.data.alias, /BEACON/)
  assert.equal(family.data.indicators, '1')
  assert.equal(family.ref.url, 'https://malpedia.caad.fkie.fraunhofer.de/details/win.cobalt_strike')

  const sample = nodes[2]
  assert.equal(sample.kind, 'text')
  assert.equal(sample.title, 'b325c92fa540edeb89b95dbfd4400c1cb33599c66859a87aead820e568a2ebe7')
  assert.equal(sample.data.md5, '5b7e82e051ade4b14d163eea2a17bf8b')
  assert.equal(sample.ref.url, 'https://bazaar.abuse.ch/sample/b325c92fa540edeb89b95dbfd4400c1cb33599c66859a87aead820e568a2ebe7/')
})

test('a hash answer files each indicator as what it is, and one family for all of them', () => {
  const nodes = nodesFromThreatFox(hashAnswer, 'b325c92fa540edeb89b95dbfd4400c1cb33599c66859a87aead820e568a2ebe7')
  assert.deepEqual(nodes.map((node) => node.kind), ['link', 'org', 'signal'])
  assert.equal(nodes[0].title, 'http://harold.example:3606/is-ready')
  assert.equal(nodes[1].title, 'harold.example')
  assert.equal(nodes[1].confidence, 0.5)
  // Two rows, one family: the family keeps its indicators and their date range.
  const family = nodes[2]
  assert.equal(family.title, 'Houdini')
  assert.equal(family.data.indicators, '2')
  assert.equal(family.data.firstSeen, '2026-11-26 14:50:35 UTC')
  assert.equal(family.data.lastSeen, '2026-11-29 08:00:00 UTC')
  assert.equal(nodes.filter((node) => node.kind === 'signal').length, 1)
})

test('no_results is an answer; anything else is a failed request', () => {
  assert.deepEqual(nodesFromThreatFox({ query_status: 'no_results' }, '203.0.113.9'), [])
  assert.deepEqual(nodesFromThreatFox(null, '203.0.113.9'), [])
  assert.deepEqual(nodesFromThreatFox('not json at all', '203.0.113.9'), [])
  assert.deepEqual(nodesFromThreatFox({ query_status: 'ok' }, '203.0.113.9'), [])
  // A refused key or an unsupported query must fail the request, or the panel
  // would show a scan that answered "nothing" when it never ran.
  assert.throws(() => nodesFromThreatFox({ query_status: 'illegal_authkey' }, '203.0.113.9'), /ThreatFox answered/)
  assert.throws(() => nodesFromThreatFox({}, '203.0.113.9'), /ThreatFox answered/)
})

test('the answer text parses, and a huge answer is capped', () => {
  const parsedNode = nodesFromThreatFox(JSON.stringify(iocAnswer), '203.0.113.4:443')
  assert.ok(parsedNode.length > 0)

  const huge = {
    query_status: 'ok',
    data: Array.from({ length: 400 }, (_, index) => ({
      ioc: `203.0.113.${index}`,
      ioc_type: 'ip:port',
      malware: `win.family_${index}`,
      malware_printable: `Family ${index}`,
      confidence_level: 50,
      malware_samples: [{ sha256_hash: `sha256-${index}`.padEnd(64, '0') }],
    })),
  }
  const capped = nodesFromThreatFox(huge, '203.0.113.1')
  // Four hundred indicators fill the answer on their own, so the cap is what
  // stops it, and every item kept is a different one.
  assert.equal(capped.length, MAX_NODES)
  assert.equal(new Set(capped.map((node) => node.title)).size, MAX_NODES)

  const manySamples = {
    query_status: 'ok',
    data: [{
      ioc: 'harold.example',
      ioc_type: 'domain',
      malware: 'win.houdini',
      malware_printable: 'Houdini',
      malware_samples: Array.from({ length: 40 }, (_, index) => ({ sha256_hash: `sha-${index}`.padEnd(64, '0') })),
    }],
  }
  const sampled = nodesFromThreatFox(manySamples, 'harold.example')
  assert.equal(sampled.filter((node) => node.kind === 'text').length, MAX_SAMPLES)
})
