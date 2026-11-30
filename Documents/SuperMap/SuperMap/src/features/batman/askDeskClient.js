/**
 * ThielBot Analysis from the page: one question, one answer, and the records the
 * answer cited, resolved against the index already in memory.
 *
 * Nothing is written back to the desk, and a citation opens from the index the
 * overview already holds rather than a second fetch of it. With no API at all the
 * search itself is the answer, marked as retrieval, so a question still returns.
 */
import { apiPostJson } from '../../lib/homeBootstrap'
import { getDiscoveryIndex, searchIndex } from './overview/discoveryIndex'

const PROVIDER_LABELS = Object.freeze({
  genkit: 'Gemini',
  groq: 'Groq',
  ollama: 'Ollama',
  model: 'Model',
  retrieval: 'Retrieval only',
})

/** What a provider badge says: a reader should know what answered. */
export function providerLabel(provider) {
  return PROVIDER_LABELS[provider] || 'Model'
}

function citationOf(row) {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    source: row.source || null,
    theater: row.theater || 'global',
    t: row.t || null,
    url: row.url || null,
  }
}

/** The answer the page can still give with no API at all. */
function localAnswer(question, index) {
  const rows = index ? searchIndex(index, question, 4) : []
  const text = rows.length
    ? [
      `The desk API did not answer, so this is the search itself: ${rows.length} published record${rows.length === 1 ? '' : 's'} match “${question}”.`,
      ...rows.slice(0, 4).map((row) => `[${row.kind}] ${row.title}`),
    ].join('\n')
    : `The desk API did not answer, and nothing in the index matches “${question}”.`
  return {
    question,
    answer: text,
    provider: 'retrieval',
    cited: rows.map(citationOf),
    records: rows.slice(0, 4),
    tokens: { prompt: 0, answer: Math.ceil(text.length / 4) },
    cached: false,
    local: true,
  }
}

/**
 * Ask the desk. A cited row is replaced by the index's own record when it has
 * one, so a chip carries the coordinates, theater and source a panel shows.
 */
export async function askDesk(question, { index = null } = {}) {
  const q = String(question || '').trim()
  if (!q) return null
  const current = index || getDiscoveryIndex()
  const byId = new Map((current?.records || []).map((row) => [row.id, row]))
  try {
    const { data } = await apiPostJson('/api/desk/ask', { question: q, k: 10 }, { timeoutMs: 25000 })
    if (!data || !data.answer) return localAnswer(q, current)
    const cited = (Array.isArray(data.cited) ? data.cited : [])
      .map((row) => byId.get(row.id) || row)
    const answer = String(data.answer)
    return {
      question: data.question || q,
      answer,
      provider: data.provider || 'model',
      cited,
      records: cited.filter((row) => byId.has(row.id)),
      tokens: data.tokens || { prompt: 0, answer: Math.ceil(answer.length / 4) },
      cached: !!data.cached,
      local: false,
    }
  } catch {
    // The API is not reachable (or not deployed yet): the index still answers.
    return localAnswer(q, current)
  }
}
