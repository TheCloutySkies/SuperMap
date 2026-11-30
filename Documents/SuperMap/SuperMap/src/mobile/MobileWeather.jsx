/**
 * Weather on a phone: the hour we are in, the next day of hours, then the week.
 * It reads the same forecast endpoint the desk reads, at the phone's location,
 * and keeps the location in the desk's own session key so the two agree.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import WmoIcon from '../components/WmoIcon'
import { compassFromDeg, wmoLabel } from '../components/weatherWmo'
import { getApiBase } from '../lib/homeBootstrap'
import { geocodePlaceQuery } from '../lib/placeGeocoding'

const API_BASE = getApiBase()
const LOCATION_KEY = 'supermap-weather-location'

async function getJson(path) {
  const res = await fetch(`${API_BASE}${path}`)
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new Error(body.error || `${path} → ${res.status}`)
  }
  return res.json()
}

function canLocate() {
  return typeof navigator !== 'undefined' && Boolean(navigator.geolocation)
}

function readStoredLocation() {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(LOCATION_KEY) || 'null')
    if (!Number.isFinite(parsed?.lat) || !Number.isFinite(parsed?.lon)) return null
    return { lat: Number(parsed.lat), lon: Number(parsed.lon), label: String(parsed.label || '') }
  } catch {
    return null
  }
}

function storeLocation(lat, lon, label = '') {
  try {
    sessionStorage.setItem(LOCATION_KEY, JSON.stringify({ lat, lon, label }))
  } catch {
    /* private mode */
  }
}

/** °C in, the unit on screen out. */
function temp(value, unit) {
  if (value == null || Number.isNaN(Number(value))) return '—'
  const n = Number(value)
  return `${Math.round(unit === 'F' ? (n * 9) / 5 + 32 : n)}°`
}

function windLabel(kmh) {
  if (kmh == null || Number.isNaN(Number(kmh))) return '—'
  return `${Math.round(Number(kmh) * 0.621371)} mph`
}

function humidityLabel(value) {
  if (value == null || Number.isNaN(Number(value))) return '—'
  return `${Math.round(Number(value))}%`
}

function hourLabel(iso) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString(undefined, { hour: 'numeric' })
}

function dayLabel(iso, index) {
  if (index === 0) return 'Today'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString(undefined, { weekday: 'short' })
}

/** The next 24 hourly points, starting at the hour we are in. */
function nextHours(hourly, count = 24) {
  const times = Array.isArray(hourly?.time) ? hourly.time : []
  const from = Date.now() - 60 * 60 * 1000
  let start = times.findIndex((iso) => new Date(iso).getTime() >= from)
  if (start < 0) start = 0
  return times.slice(start, start + count).map((iso, offset) => ({
    time: iso,
    temp: hourly.temperature_2m?.[start + offset],
    code: hourly.weather_code?.[start + offset],
  }))
}

export default function MobileWeather() {
  const [loc, setLoc] = useState(() => readStoredLocation())
  const [geo, setGeo] = useState(() => {
    if (loc) return 'ready'
    return canLocate() ? 'asking' : 'unsupported'
  })
  const [unit, setUnit] = useState('F')
  const [forecast, setForecast] = useState(null)
  const [alerts, setAlerts] = useState([])
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [placeQuery, setPlaceQuery] = useState('')
  const [placeRows, setPlaceRows] = useState([])
  const [searching, setSearching] = useState(false)

  const applyLocation = useCallback((lat, lon, label = '') => {
    storeLocation(lat, lon, label)
    setLoc({ lat, lon, label })
    setForecast(null)
    setAlerts([])
    setError('')
    setGeo('ready')
  }, [])

  // Location can be refused, blocked or still asking; a city search is the way
  // out of all three, and it reuses the desk's own place geocoding.
  async function searchPlace(event) {
    event.preventDefault()
    const q = placeQuery.trim()
    if (!q || searching) return
    setSearching(true)
    const rows = await geocodePlaceQuery(q, { count: 5 }).catch(() => [])
    setSearching(false)
    setPlaceRows(Array.isArray(rows) ? rows : [])
  }

  useEffect(() => {
    if (loc || geo !== 'asking' || !canLocate()) return undefined
    let cancelled = false
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (cancelled) return
        applyLocation(position.coords.latitude, position.coords.longitude)
      },
      (failure) => {
        if (cancelled) return
        setGeo(failure?.code === 1 ? 'denied' : 'error')
      },
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 },
    )
    return () => { cancelled = true }
  }, [geo, loc, applyLocation])

  useEffect(() => {
    if (!loc) return undefined
    let cancelled = false
    const query = `lat=${loc.lat}&lon=${loc.lon}`
    Promise.all([
      getJson(`/api/weather/forecast?${query}&days=7`),
      getJson(`/api/weather/alerts?${query}`).catch(() => null),
    ])
      .then(([next, warnings]) => {
        if (cancelled) return
        setForecast(next)
        setAlerts(Array.isArray(warnings?.alerts?.features) ? warnings.alerts.features.slice(0, 4) : [])
      })
      .catch((failure) => {
        if (!cancelled) setError(failure.message || 'The forecast did not load.')
      })
      .finally(() => {
        if (!cancelled) setRefreshing(false)
      })
    return () => { cancelled = true }
  }, [loc, reload])

  const om = forecast?.openMeteo || null
  const current = om?.current || null
  const hours = useMemo(() => nextHours(om?.hourly), [om])
  const days = useMemo(() => {
    const daily = om?.daily
    const times = Array.isArray(daily?.time) ? daily.time : []
    return times.map((iso, index) => ({
      time: iso,
      code: daily.weather_code?.[index],
      high: daily.temperature_2m_max?.[index],
      low: daily.temperature_2m_min?.[index],
    }))
  }, [om])

  const loading = Boolean(loc) && !forecast && !error

  function refresh() {
    setError('')
    setRefreshing(true)
    setReload((count) => count + 1)
  }

  if (!loc) {
    const message = geo === 'denied'
      ? 'The forecast needs a place. Allow location for this site, search a city below, or open Weather on the desktop.'
      : geo === 'unsupported'
        ? 'This browser has no location to read. Search a city below instead.'
        : geo === 'error'
          ? 'The location read did not finish. Try once more, or search a city below.'
          : 'Asking the phone where it is. A city below works just as well.'
    return (
      <div className="mob-stack">
        <section className="mob-card">
          <p className="mob-card-kicker">Weather</p>
          <h2 className="mob-card-title">{geo === 'asking' ? 'Locating…' : 'Location needed'}</h2>
          <p className="mob-card-text">{message}</p>
          {/* Always tappable: a second ask is how a blocked permission is retried. */}
          <button
            type="button"
            className="mob-action"
            onClick={() => { setError(''); setGeo(canLocate() ? 'asking' : 'unsupported') }}
          >
            Use my location
          </button>

          <form className="mob-field" onSubmit={searchPlace}>
            <input
              type="search"
              value={placeQuery}
              onChange={(event) => setPlaceQuery(event.target.value)}
              placeholder="Or search a city"
              aria-label="Search a city"
            />
            <button type="submit" className="mob-action" disabled={searching || !placeQuery.trim()}>
              {searching ? 'Searching…' : 'Find a city'}
            </button>
          </form>

          {placeRows.length ? (
            <ul className="mob-list">
              {placeRows.map((row) => (
                <li key={row.id}>
                  <button
                    type="button"
                    className="mob-row"
                    onClick={() => {
                      applyLocation(row.lat, row.lon, row.display_name || row.name)
                      setPlaceRows([])
                      setPlaceQuery('')
                    }}
                  >
                    <span className="mob-row-title">{row.name}</span>
                    <span className="mob-row-meta">{row.display_name}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      </div>
    )
  }

  return (
    <div className="mob-stack">
      <div className="mob-chips" role="group" aria-label="Units">
        <button
          type="button"
          className={`mob-chip${unit === 'F' ? ' is-on' : ''}`}
          aria-pressed={unit === 'F'}
          onClick={() => setUnit('F')}
        >
          °F
        </button>
        <button
          type="button"
          className={`mob-chip${unit === 'C' ? ' is-on' : ''}`}
          aria-pressed={unit === 'C'}
          onClick={() => setUnit('C')}
        >
          °C
        </button>
        <button
          type="button"
          className="mob-chip mob-chip--action"
          onClick={refresh}
          disabled={refreshing}
        >
          {refreshing ? 'Updating…' : 'Refresh'}
        </button>
      </div>

      <section className="mob-card">
        <p className="mob-card-kicker">{loc.label || 'Your location'}</p>
        {loading ? (
          <p className="mob-card-text">Reading the forecast…</p>
        ) : error ? (
          <>
            <p className="mob-card-text">{error}</p>
            <button type="button" className="mob-action" onClick={refresh}>Try again</button>
          </>
        ) : current ? (
          <>
            <div className="mob-now">
              <p className="mob-now-temp">{temp(current.temperature_2m, unit)}</p>
              <div className="mob-now-side">
                <WmoIcon code={current.weather_code} size={40} />
                <span>{wmoLabel(current.weather_code)}</span>
                <span>{Number(loc.lat).toFixed(2)}, {Number(loc.lon).toFixed(2)}</span>
              </div>
            </div>
            <div className="mob-facts">
              <div className="mob-fact">
                <span className="mob-fact-label">Feels like</span>
                <span className="mob-fact-value">{temp(current.apparent_temperature, unit)}</span>
              </div>
              <div className="mob-fact">
                <span className="mob-fact-label">Wind</span>
                <span className="mob-fact-value">
                  {windLabel(current.wind_speed_10m)} {compassFromDeg(current.wind_direction_10m)}
                </span>
              </div>
              <div className="mob-fact">
                <span className="mob-fact-label">Humidity</span>
                <span className="mob-fact-value">{humidityLabel(current.relative_humidity_2m)}</span>
              </div>
            </div>
          </>
        ) : (
          <p className="mob-card-text">No forecast came back for this place.</p>
        )}
      </section>

      {alerts.length ? (
        <section className="mob-card">
          <p className="mob-card-kicker">Alerts</p>
          <ul className="mob-list">
            {alerts.map((alert, index) => (
              <li key={alert.id || index}>
                <a href={alert.properties?.url || '#'} target="_blank" rel="noopener noreferrer">
                  {alert.properties?.event || 'Weather alert'}
                </a>
                <span>{alert.properties?.headline || alert.properties?.areaDesc || ''}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {hours.length ? (
        <section className="mob-card">
          <p className="mob-card-kicker">Next 24 hours</p>
          <div className="mob-strip">
            {hours.map((row) => (
              <div className="mob-strip-cell" key={row.time}>
                <span className="mob-strip-time">{hourLabel(row.time)}</span>
                <WmoIcon code={row.code} size={22} />
                <span className="mob-strip-temp">{temp(row.temp, unit)}</span>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {days.length ? (
        <section className="mob-card">
          <p className="mob-card-kicker">7 days</p>
          <ul className="mob-days">
            {days.map((row, index) => (
              <li key={row.time}>
                <span className="mob-days-when">{dayLabel(row.time, index)}</span>
                <span className="mob-days-cond">{wmoLabel(row.code)}</span>
                <span className="mob-days-temps">{temp(row.low, unit)} / {temp(row.high, unit)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <p className="mob-foot">Forecast from Open-Meteo, at the location this screen was given.</p>
    </div>
  )
}
