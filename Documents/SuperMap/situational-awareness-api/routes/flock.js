/**
 * Flock / ALPR cameras for the phone map.
 *
 * GET /api/flock/cameras?minLat=&maxLat=&minLon=&maxLon=&zoom=&limit=
 * GET /api/flock/status
 *
 * Data: DeFlock / FlockHopper (OpenStreetMap contributors).
 */
const express = require('express')
const { flockCamerasInBox, getFlockStatus } = require('../services/flockCameras')

const router = express.Router()

function numOf(value) {
  if (value == null || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

router.get('/status', async (_req, res) => {
  try {
    const result = await getFlockStatus()
    res.set('Cache-Control', 'public, max-age=60')
    res.set('X-Flock-Cache', result.cacheHit ? 'HIT' : 'MISS')
    delete result.cacheHit
    res.json(result)
  } catch (err) {
    console.error('[API /flock/status]', err.message)
    res.status(503).json({ error: 'Flock cameras are not available right now.' })
  }
})

router.get('/cameras', async (req, res) => {
  const minLat = numOf(req.query.minLat)
  const maxLat = numOf(req.query.maxLat)
  const minLon = numOf(req.query.minLon)
  const maxLon = numOf(req.query.maxLon)
  if ([minLat, maxLat, minLon, maxLon].some((value) => value == null)) {
    return res.status(400).json({ error: 'Give minLat, maxLat, minLon and maxLon.' })
  }
  if (minLat < -90 || maxLat > 90 || minLon < -180 || maxLon > 180 || minLat >= maxLat || minLon >= maxLon) {
    return res.status(400).json({ error: 'The bounds are not a valid box.' })
  }
  try {
    const result = await flockCamerasInBox({
      minLat,
      maxLat,
      minLon,
      maxLon,
      zoom: numOf(req.query.zoom),
      limit: numOf(req.query.limit),
    })
    res.set('Cache-Control', 'public, max-age=300')
    res.set('X-Flock-Cache', result.cacheHit ? 'HIT' : 'MISS')
    res.set('X-Flock-Total', String(result.total))
    delete result.cacheHit
    return res.json(result)
  } catch (err) {
    console.error('[API /flock/cameras]', err.message)
    return res.status(503).json({ error: 'Flock cameras are not available right now.' })
  }
})

module.exports = router
