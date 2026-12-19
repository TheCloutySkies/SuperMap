/**
 * ThielBot routes.
 *
 * /context returns the retrieved material and its source ids without calling a
 * model, so the iPhone can answer with Apple's on-device or Private Cloud
 * models. /ask returns a full answer from the server model using the same
 * context. Both accept the signed-in user's own, already-public context from
 * the app; nothing is stored on the server.
 */
const express = require('express')
const router = express.Router()
const thielbot = require('../services/thielbot')

function questionOf(req) {
  return String(req.body?.question ?? req.body?.q ?? '').trim().slice(0, 1000)
}

function clientOf(req) {
  const client = req.body?.client
  if (!client || typeof client !== 'object' || Array.isArray(client)) return null
  // Keep the request bounded: the app sends a trimmed snapshot, and this is
  // the second gate before the context builder reads it.
  try {
    return JSON.parse(JSON.stringify(client).slice(0, 120000))
  } catch (_) {
    return null
  }
}

router.post('/context', async (req, res) => {
  const question = questionOf(req)
  if (!question) return res.status(400).json({ error: 'Ask a question first.' })
  try {
    const request = await thielbot.buildContext(question, {
      client: clientOf(req),
      compact: req.body?.compact !== false,
      includeWeb: req.body?.includeWeb !== false,
    })
    res.set('Cache-Control', 'no-store')
    return res.json({
      ok: true,
      question: request.question,
      context: request.context,
      blocks: request.blocks,
      sources: request.sources,
      web: request.web,
      personal: Boolean(request.personal),
      lore: request.lore || '',
      generatedAt: request.generatedAt,
    })
  } catch (err) {
    console.error('[API /thielbot/context]', err.message)
    return res.status(500).json({ error: 'ThielBot could not read the records just now.' })
  }
})

router.post('/ask', async (req, res) => {
  const question = questionOf(req)
  if (!question) return res.status(400).json({ error: 'Ask a question first.' })
  try {
    const result = await thielbot.ask(question, {
      client: clientOf(req),
      includeWeb: req.body?.includeWeb !== false,
    })
    res.set('Cache-Control', 'no-store')
    return res.json(result)
  } catch (err) {
    console.error('[API /thielbot/ask]', err.message)
    if (err.code === 'BAD_REQUEST') return res.status(400).json({ error: err.message })
    return res.status(500).json({ error: 'ThielBot could not answer that just now.' })
  }
})

module.exports = router
