/**
 * The desk reads.
 *
 * `/index` is the canonical object index the collector publishes, `/related` is
 * a record's own neighbourhood in it, and `/ask` is ThielBot Analysis answering
 * from the same rows. None of them reaches upstream: the index is built from the
 * sources the collector already publishes, and a build or an answer that fails
 * hands back what the desk can still say rather than an error a visitor reads.
 */
const express = require('express')
const deskIndex = require('../services/deskIndex')
const deskAsk = require('../services/deskAsk')

const router = express.Router()

const DISPLAY_CACHE = 'public, max-age=300, stale-while-revalidate=3600'

/** One client's questions per minute: the same budget `/api/ask` keeps. */
const ASK_WINDOW_MS = 60 * 1000
const ASK_MAX = 10
const askHits = new Map()

function allowAsk(req) {
  const key = String(req.ip || req.headers['x-forwarded-for'] || 'unknown')
  const now = Date.now()
  const recent = (askHits.get(key) || []).filter((at) => now - at < ASK_WINDOW_MS)
  if (recent.length >= ASK_MAX) {
    askHits.set(key, recent)
    return false
  }
  recent.push(now)
  askHits.set(key, recent)
  // A busy desk would otherwise keep an entry for every visitor it ever saw.
  if (askHits.size > 5000) {
    for (const [client, times] of askHits) {
      if (!times.length || now - times[times.length - 1] > ASK_WINDOW_MS) askHits.delete(client)
    }
  }
  return true
}

router.get('/index', async (_req, res) => {
  try {
    const index = await deskIndex.getIndex()
    res.set('Cache-Control', DISPLAY_CACHE)
    res.set('X-Desk-Records', String(index.records.length))
    return res.json({ ok: true, ...index })
  } catch (err) {
    res.set('Cache-Control', 'no-store')
    return res.status(503).json({ ok: false, error: err.message })
  }
})

router.get('/related', async (req, res) => {
  const id = String(req.query?.id || '').trim()
  if (!id) return res.status(400).json({ ok: false, error: 'id is required' })
  const limit = Math.min(20, Math.max(1, Number(req.query?.limit) || 6))
  try {
    const index = await deskIndex.getIndex()
    const rows = deskIndex.related(index, id, limit)
    res.set('Cache-Control', DISPLAY_CACHE)
    return res.json({ ok: true, id, rows })
  } catch (err) {
    res.set('Cache-Control', 'no-store')
    return res.status(503).json({ ok: false, error: err.message })
  }
})

router.post('/ask', async (req, res) => {
  if (!allowAsk(req)) {
    return res.status(429).json({ ok: false, error: 'Ten questions a minute is the cap. Try again shortly.' })
  }
  const question = String(req.body?.question ?? '').trim()
  if (!question) return res.status(400).json({ ok: false, error: 'Ask a question first.' })
  const k = Math.min(20, Math.max(3, Number(req.body?.k) || 10))
  res.set('Cache-Control', 'no-store')
  try {
    const result = await deskAsk.answer(question, { k })
    return res.json({ ok: true, ...result })
  } catch (err) {
    if (err?.code === 'BAD_REQUEST') return res.status(400).json({ ok: false, error: err.message })
    // A question never fails: what the desk can say without a model is still an
    // answer, and the panel says where it came from.
    return res.json({
      ok: true,
      question,
      answer: 'The desk could not answer that just now. Try again in a moment.',
      provider: 'retrieval',
      cited: [],
      records: [],
      tokens: { prompt: 0, answer: 0 },
      cached: false,
      error: err?.message || null,
    })
  }
})

module.exports = router
