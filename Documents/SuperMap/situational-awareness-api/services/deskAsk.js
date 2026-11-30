/**
 * ThielBot Analysis: an answer about the desk, from the desk's own rows.
 *
 * The retrieval is the index's own search, so an answer and a search never
 * disagree about what the desk holds. The model sees one line per record with a
 * short handle (`R1`, `R2`, …), cites those handles, and is told to say what is
 * missing rather than fill it in. With no model configured — or no model answer
 * — the retrieval itself is served, marked `provider: 'retrieval'`, so a
 * question never fails and never pretends to have been reasoned over.
 */
const apiResultCache = require('./apiResultCache')
const deskIndex = require('./deskIndex')

const NAMESPACE = 'desk-ask'
const CACHE_TTL_SEC = apiResultCache.TTL.HOURLY
const MAX_QUESTION = 500
const TOP_K = 10
const MAX_CITED = 8

/** Fixed, so a question can rewrite neither the brief nor the prompt's size. */
const BRIEF = [
  'You are ThielBot Analysis. You answer from a desk index of published records.',
  'Each context line is: handle | kind | title | source | theater | date | confidence.',
  'Answer in at most four sentences of plain prose, without headings or lists.',
  'Cite the handle of every record you rely on, in square brackets, like [R2].',
  'If the lines do not carry the fact, say what is missing. Never invent a number, a date or a name.',
].join('\n')

/** Roughly four characters to a token: enough to say what a call will cost. */
function estimateTokens(text) {
  return Math.ceil(String(text || '').length / 4)
}

function handleLine(row, handle) {
  const when = row.t ? new Date(row.t).toISOString().slice(0, 10) : 'no date'
  const title = String(row.title || '').replace(/\s+/g, ' ').slice(0, 70)
  return `${handle} | ${row.kind} | ${title} | ${row.source || 'unknown'} | ${row.theater || 'global'} | ${when} | ${Math.round((row.confidence || 0) * 100)}%`
}

/** What a cited row carries back to the panel, so a chip needs no lookup. */
function citationOf(row) {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    source: row.source || null,
    theater: row.theater || 'global',
    t: row.t || null,
    url: row.url || null,
    confidence: row.confidence,
  }
}

/** The handles a model actually used, in the order it used them. */
function citedFrom(text, byHandle) {
  const out = []
  const seen = new Set()
  for (const match of String(text || '').matchAll(/\bR(\d{1,2})\b/g)) {
    const row = byHandle.get(`R${Number(match[1])}`)
    if (!row || seen.has(row.id)) continue
    seen.add(row.id)
    out.push(citationOf(row))
    if (out.length >= MAX_CITED) break
  }
  return out
}

/** What the desk can say with no model: the rows, and where each came from. */
function retrievalAnswer(question, rows) {
  if (!rows.length) {
    return `No published record matches “${question}”. Try a place, a person, a source, or a shorter phrase.`
  }
  const lines = rows.slice(0, 4).map((row) => (
    `[${row.kind}] ${row.title} — ${row.source || 'unknown'}${row.theater && row.theater !== 'global' ? `, ${row.theater}` : ''}`
  ))
  return [
    `No model answered, so this is the retrieval itself: ${rows.length} published record${rows.length === 1 ? '' : 's'} match “${question}”.`,
    ...lines,
  ].join('\n')
}

async function answer(question, { k = TOP_K } = {}) {
  const q = String(question || '').trim().slice(0, MAX_QUESTION)
  if (!q) {
    const err = new Error('Ask a question first.')
    err.code = 'BAD_REQUEST'
    throw err
  }
  const limit = Math.max(3, Math.min(20, Number(k) || TOP_K))
  const index = await deskIndex.getIndex()
  const rows = deskIndex.search(index, q, { k: limit })
  const byHandle = new Map(rows.map((row, i) => [`R${i + 1}`, row]))

  const context = rows.length
    ? [...byHandle.entries()].map(([handle, row]) => handleLine(row, handle)).join('\n')
    : '(no record in the desk index matches this question)'
  const prompt = [BRIEF, '', 'Context:', context, '', `Question: ${q}`].join('\n')

  // One cached answer per question per index build: the same question asked
  // twice in the hour costs one model call, and a rebuilt index asks again.
  const key = JSON.stringify([q.toLowerCase(), limit, index.builtAt])
  const hit = await apiResultCache.getOrFetch(
    NAMESPACE,
    key,
    { ttlSec: CACHE_TTL_SEC },
    async () => {
      const { callCrimeModel, hasLlmConfigured } = require('./llmClient')
      // No model configured is not a failed call: say so instead of waiting on
      // an Ollama window that will never answer.
      if (!hasLlmConfigured()) return null
      const llm = await callCrimeModel(prompt, { maxTokens: 400 })
      if (!llm?.text) return null
      return { text: String(llm.text).slice(0, 4000), provider: llm.provider || 'model' }
    },
  ).catch(() => null)

  const modelText = hit?.value?.text || null
  const text = modelText || retrievalAnswer(q, rows)
  return {
    question: q,
    answer: text,
    provider: modelText ? (hit.value.provider || 'model') : 'retrieval',
    cited: modelText ? citedFrom(text, byHandle) : rows.slice(0, 4).map(citationOf),
    records: rows.map((row) => row.id),
    tokens: {
      prompt: estimateTokens(prompt),
      answer: estimateTokens(text),
    },
    cached: Boolean(modelText && hit?.fromCache),
    indexBuiltAt: index.builtAt,
  }
}

module.exports = { answer, MAX_QUESTION }
