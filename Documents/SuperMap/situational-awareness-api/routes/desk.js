/**
 * The desk reads.
 *
 * `/index` is the canonical object index the collector publishes, and `/related`
 * is a record's own neighbourhood in it. Neither reaches upstream: the index is
 * built from the sources the collector already publishes, and a build that fails
 * hands back what was cached rather than an error a visitor has to read.
 */
const express = require('express')
const deskIndex = require('../services/deskIndex')

const router = express.Router()

const DISPLAY_CACHE = 'public, max-age=300, stale-while-revalidate=3600'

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

module.exports = router
