/**
 * Crime on a phone: the national figures, then a state and its own numbers.
 * It reads the same three endpoints the crime desk reads; the map and the charts
 * stay on the desktop.
 */
import { useEffect, useMemo, useState } from 'react'
import { getApiBase } from '../lib/homeBootstrap'
import { useSheetBack } from '../lib/sheetBack'

const API_BASE = getApiBase()

const ORDERS = [
  { id: 'rate', label: 'By rate' },
  { id: 'name', label: 'A–Z' },
]

async function getJson(path) {
  const res = await fetch(`${API_BASE}${path}`)
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new Error(body.error || `${path} → ${res.status}`)
  }
  return res.json()
}

function num(value, digits = 0) {
  if (value == null || Number.isNaN(Number(value))) return '—'
  return Number(value).toLocaleString(undefined, {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  })
}

function signed(value, digits = 1) {
  if (value == null || Number.isNaN(Number(value))) return '—'
  const n = Number(value)
  return `${n > 0 ? '+' : ''}${n.toFixed(digits)}%`
}

/** YoY only when the feed sends it; a lone dash reads as a broken figure. */
function yoy(value) {
  return Number.isFinite(Number(value)) ? ` · YoY ${signed(Number(value))}` : ''
}

export default function MobileCrime() {
  const [stats, setStats] = useState(null)
  const [states, setStates] = useState([])
  const [error, setError] = useState('')
  const [order, setOrder] = useState('rate')
  const [sheet, setSheet] = useState(null)
  const { close: closeSheet } = useSheetBack(Boolean(sheet), () => setSheet(null))

  useEffect(() => {
    let cancelled = false
    Promise.all([getJson('/api/crime/stats'), getJson('/api/crime/states')])
      .then(([statsPayload, statePayload]) => {
        if (cancelled) return
        setStats(statsPayload.data || null)
        setStates(Array.isArray(statePayload.data) ? statePayload.data : [])
      })
      .catch((failure) => {
        if (!cancelled) setError(failure.message || 'The crime data did not load.')
      })
    return () => { cancelled = true }
  }, [])

  const rows = useMemo(() => {
    const list = [...states]
    if (order === 'rate') list.sort((a, b) => Number(b.violentRate || 0) - Number(a.violentRate || 0))
    else list.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
    return list.slice(0, 60)
  }, [states, order])

  const n2024 = stats?.national2024 || null
  const loading = !stats && !error

  function openState(row) {
    setSheet({ abbr: row.abbr, name: row.name, base: row, detail: null, error: '' })
    getJson(`/api/crime/states/${encodeURIComponent(row.abbr)}`)
      .then((payload) => {
        setSheet((cur) => (
          cur && cur.abbr === row.abbr ? { ...cur, detail: payload.data || null } : cur
        ))
      })
      .catch((failure) => {
        setSheet((cur) => (
          cur && cur.abbr === row.abbr ? { ...cur, error: failure.message || 'That state did not load.' } : cur
        ))
      })
  }

  const openRow = sheet ? { ...sheet.base, ...(sheet.detail || {}) } : null
  const years = useMemo(() => {
    const rowsIn = Array.isArray(sheet?.detail?.years) ? [...sheet.detail.years] : []
    return rowsIn
      .sort((a, b) => Number(b.year || 0) - Number(a.year || 0))
      .slice(0, 5)
  }, [sheet])

  return (
    <div className="mob-stack">
      <div className="mob-chips" role="group" aria-label="State order">
        {ORDERS.map((row) => (
          <button
            key={row.id}
            type="button"
            className={`mob-chip${order === row.id ? ' is-on' : ''}`}
            aria-pressed={order === row.id}
            onClick={() => setOrder(row.id)}
          >
            {row.label}
          </button>
        ))}
      </div>

      {error ? (
        <section className="mob-card">
          <p className="mob-card-text">{error}</p>
        </section>
      ) : null}

      <section className="mob-card">
        <p className="mob-card-kicker">National {n2024?.year || 'snapshot'}</p>
        {loading ? (
          <p className="mob-card-text">Reading the crime data…</p>
        ) : stats ? (
          <div className="mob-stats">
            <div className="mob-stat">
              <span className="mob-stat-label">Violent rate</span>
              <span className="mob-stat-value">{num(n2024?.violentRate, 1)}</span>
              <span className="mob-stat-hint">per 100k{yoy(stats?.trends?.violentYoY)}</span>
            </div>
            <div className="mob-stat">
              <span className="mob-stat-label">Homicide rate</span>
              <span className="mob-stat-value">{num(n2024?.homicideRate, 2)}</span>
              <span className="mob-stat-hint">{num(n2024?.homicide)} incidents</span>
            </div>
            <div className="mob-stat">
              <span className="mob-stat-label">Property rate</span>
              <span className="mob-stat-value">{num(n2024?.propertyRate, 1)}</span>
              <span className="mob-stat-hint">per 100k{yoy(stats?.trends?.propertyYoY)}</span>
            </div>
            <div className="mob-stat">
              <span className="mob-stat-label">Coverage</span>
              <span className="mob-stat-value">{num(stats?.totalCities)}</span>
              <span className="mob-stat-hint">cities · {num(stats?.totalStates)} states</span>
            </div>
          </div>
        ) : (
          <p className="mob-card-text">No figures came back.</p>
        )}
      </section>

      {rows.length ? (
        <section className="mob-card">
          <p className="mob-card-kicker">States</p>
          <p className="mob-card-meta">Violent rate per 100,000, with the year-on-year change.</p>
          <ul className="mob-list">
            {rows.map((row) => (
              <li key={row.abbr}>
                <button type="button" className="mob-crime-state" onClick={() => openState(row)}>
                  <span className="mob-row-title">{row.name}</span>
                  <span className="mob-row-meta">
                    {num(row.violentRate, 1)} · {signed(row.violentChange)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {sheet ? (
        <div className="mob-sheet-backdrop" role="presentation" onClick={closeSheet}>
          <div className="mob-sheet" role="dialog" aria-label={`${sheet.name} crime figures`} onClick={(event) => event.stopPropagation()}>
            <p className="mob-sheet-title">{sheet.name}</p>
            {openRow ? (
              <div className="mob-stats">
                <div className="mob-stat">
                  <span className="mob-stat-label">Violent</span>
                  <span className="mob-stat-value">{num(openRow.violentRate, 1)}</span>
                  <span className="mob-stat-hint">per 100k{yoy(openRow.violentChange)}</span>
                </div>
                <div className="mob-stat">
                  <span className="mob-stat-label">Homicide</span>
                  <span className="mob-stat-value">{num(openRow.homicideRate, 2)}</span>
                  <span className="mob-stat-hint">{num(openRow.homicide)} incidents</span>
                </div>
                <div className="mob-stat">
                  <span className="mob-stat-label">Property</span>
                  <span className="mob-stat-value">{num(openRow.propertyRate, 1)}</span>
                  <span className="mob-stat-hint">per 100k{yoy(openRow.propertyChange)}</span>
                </div>
                <div className="mob-stat">
                  <span className="mob-stat-label">Population</span>
                  <span className="mob-stat-value">{num(openRow.population)}</span>
                  <span className="mob-stat-hint">{openRow.year ? String(openRow.year) : 'latest year'}</span>
                </div>
              </div>
            ) : (
              <p className="mob-card-text">Reading the state…</p>
            )}

            {sheet.error ? <p className="mob-card-text">{sheet.error}</p> : null}

            {years.length ? (
              <>
                <p className="mob-card-kicker">Year · violent · homicide</p>
                <ul className="mob-days">
                  {years.map((row) => (
                    <li key={row.year}>
                      <span className="mob-days-when">{row.year}</span>
                      <span className="mob-days-cond">{num(row.violentRate, 1)}</span>
                      <span className="mob-days-temps">{num(row.homicideRate, 2)}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}

            <button type="button" className="mob-row mob-row--quiet" onClick={closeSheet}>Close</button>
          </div>
        </div>
      ) : null}

      <p className="mob-foot">FBI UCR, as the crime desk reads it. Rates are per 100,000 people.</p>
    </div>
  )
}
