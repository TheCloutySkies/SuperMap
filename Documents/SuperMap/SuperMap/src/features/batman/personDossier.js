/**
 * "Read this person" from the case: one dossier for the person in the card.
 *
 * The API answers with the model when one is configured and with the filed
 * record read back when it is not. This page answers the same way when the API
 * cannot be reached, so the button never leaves the reader with nothing — and
 * the model is only ever sent the fields the card already shows.
 */
import { apiPostJson } from '../../lib/homeBootstrap'

const FACT_LABELS = {
  handle: 'Handle',
  location: 'Location',
  joined: 'Joined',
  repos: 'Public repos',
  followers: 'Followers',
  karma: 'Reddit karma',
  sites: 'Sites',
}
const FACT_ORDER = Object.keys(FACT_LABELS)
const NO_PROFILE = 'No public profile is linked to this person yet.'

/** Only an http(s) profile is sent: a `javascript:` link is never cited. */
function profilesOf(links) {
  return (Array.isArray(links) ? links : [])
    .filter((link) => link?.ref?.url && /^https?:\/\//i.test(link.ref.url))
    .slice(0, 8)
    .map((link) => ({
      source: link.ref.source || link.kind || '',
      title: link.title || link.ref.url,
      url: link.ref.url,
    }))
}

function filedFacts(facts) {
  return FACT_ORDER
    .filter((key) => facts[key])
    .map((key) => ({ key: FACT_LABELS[key], value: String(facts[key]) }))
}

function localDossier(node, profiles) {
  const name = String(node.title || '').trim()
  const filed = filedFacts(node.data || {})
  const narrative = [
    `${name}${filed.length ? ` — ${filed.map((row) => `${row.key}: ${row.value}`).join(', ')}` : ''}.`,
    profiles.length
      ? `${profiles.length} public profile${profiles.length === 1 ? '' : 's'} answer for this person.`
      : NO_PROFILE,
    'The desk API did not answer, so this is the filed record read back, with nothing inferred.',
  ].join(' ')
  return {
    name,
    narrative,
    facts: filed,
    gaps: profiles.length ? [] : [NO_PROFILE],
    confidence: node.confidence ?? 0.3,
    source: 'facts',
    local: true,
  }
}

export async function readPerson(node, links = []) {
  if (!node) return null
  const name = String(node.title || '').trim()
  if (!name) return null
  const profiles = profilesOf(links)
  const local = localDossier(node, profiles)
  try {
    const { data } = await apiPostJson(
      '/api/batman/person',
      { name, facts: node.data || {}, profiles },
      { timeoutMs: 25000 },
    )
    if (!data || !data.narrative) return local
    return {
      name: data.name || name,
      narrative: String(data.narrative),
      facts: Array.isArray(data.facts) ? data.facts : [],
      gaps: Array.isArray(data.gaps) ? data.gaps : [],
      confidence: Number.isFinite(Number(data.confidence)) ? Number(data.confidence) : local.confidence,
      source: data.source === 'model' ? 'model' : 'facts',
      local: false,
    }
  } catch {
    // The API is not reachable (or not deployed yet): the record still answers.
    return local
  }
}
