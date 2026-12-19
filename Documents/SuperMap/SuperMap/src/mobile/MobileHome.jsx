/**
 * The phone's home: one column of cards, each a door.
 * It reads the same snapshot the desktop dashboard reads.
 */
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { readHomeSnapshot, HOME_STATE } from '../lib/homeBootstrap'
import { subscribeHome, startHomePolling } from '../lib/homeStore'
import { useSheetBack } from '../lib/sheetBack'
import DataFreshness from '../components/DataFreshness'
import XpIcon from '../components/xp/XpIcon'

// The threat summary stamps itself as an ISO date, the news feed in
// milliseconds, so both shapes are read here.
function ago(stamp) {
  const ms = typeof stamp === 'number' ? stamp : Date.parse(String(stamp || ''))
  if (!Number.isFinite(ms) || !ms) return '—'
  const minutes = Math.round((Date.now() - ms) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  return `${Math.round(minutes / 60)}h ago`
}

function headlinesOf(home) {
  const news = home?.news?.features || []
  return news.slice(0, 5).map((feature) => ({
    id: feature.properties?.id || feature.id,
    title: feature.properties?.title || 'Untitled',
    source: feature.properties?.source || 'News',
    time: Number(feature.properties?.timestamp) || null,
    url: feature.properties?.link || '',
  }))
}

/** A quake arrives as a USGS feature or already flattened; read either. */
function quakeMag(quake) {
  const value = quake?.magnitude ?? quake?.mag ?? quake?.properties?.mag ?? quake?.properties?.magnitude
  return value == null || value === '' || Number.isNaN(Number(value)) ? null : Number(value)
}

function quakePlace(quake) {
  return quake?.place || quake?.properties?.place || quake?.title || quake?.properties?.title || 'Earthquake'
}

function quakeTime(quake) {
  return Number(quake?.time ?? quake?.properties?.time ?? quake?.timestamp ?? 0)
}

export default function MobileHome() {
  const navigate = useNavigate()
  const [home, setHome] = useState(() => readHomeSnapshot() || null)
  const [state, setState] = useState(HOME_STATE.SEED)
  const [hazardOpen, setHazardOpen] = useState(false)
  // The hook hands back both doors; a tap needs the one that closes.
  const { close: closeHazards } = useSheetBack(hazardOpen, () => setHazardOpen(false))

  useEffect(() => {
    startHomePolling()
    return subscribeHome((store) => {
      if (store.payload) setHome(store.payload)
      if (store.state) setState(store.state)
    })
  }, [])

  const threat = home?.threatSummary || null
  const headlines = headlinesOf(home)
  const quakes = home?.earthquakes?.events || []

  return (
    <div className="mob-stack">
      <section className="mob-card">
        <div className="mob-card-head">
          <XpIcon name="system-properties" size={20} />
          <p className="mob-card-kicker">ThielBot's Threat Summary</p>
        </div>
        <h2 className="mob-card-title">{threat?.threat_level || 'Waiting for the wire'}</h2>
        {threat ? (
          <>
            <p className="mob-card-text">{threat.narrative || threat.summary || ''}</p>
            <p className="mob-card-meta">
              {[
                `${Number(threat.average_score || 0).toFixed(1)}/5 average`,
                `${threat.high_risk_count ?? 0} high risk`,
                threat.timestamp ? ago(threat.timestamp) : '',
              ].filter(Boolean).join(' · ')}
            </p>
          </>
        ) : (
          <p className="mob-card-text">{state === HOME_STATE.WAKING ? 'Good Palantir is waking up.' : 'No summary yet. Refresh in a moment.'}</p>
        )}
        <button type="button" className="mob-action" onClick={() => navigate('/news')}>Read the news</button>
      </section>

      <section className="mob-card">
        <div className="mob-card-head">
          <XpIcon name="list-file" size={20} />
          <p className="mob-card-kicker">Headlines</p>
        </div>
        {headlines.length ? (
          <ul className="mob-list">
            {headlines.map((row) => (
              <li key={row.id}>
                <a href={row.url || '#'} target="_blank" rel="noopener noreferrer">{row.title}</a>
                <span>{row.source}{row.time ? ` · ${ago(row.time)}` : ''}</span>
              </li>
            ))}
          </ul>
        ) : <p className="mob-card-text">No headlines yet.</p>}
        <button type="button" className="mob-action" onClick={() => navigate('/news')}>All of GPN</button>
      </section>

      <section className="mob-card">
        <div className="mob-card-head">
          <XpIcon name="laptop" size={20} />
          <p className="mob-card-kicker">Earthquakes</p>
        </div>
        <p className="mob-card-text">
          Earthquakes, storms, wildfires and other warnings from the live feeds. {quakes.length
            ? `${quakes.length} on the wire, the strongest near ${quakePlace(quakes[0])}.`
            : 'Nothing on the wire right now.'}
        </p>
        <button type="button" className="mob-action" onClick={() => setHazardOpen(true)}>Hazard details</button>
      </section>

      <section className="mob-card">
        <div className="mob-card-head">
          <XpIcon name="folder-closed-alt" size={20} />
          <p className="mob-card-kicker">Cases</p>
        </div>
        <p className="mob-card-text">Gather what matters into a case, then read it as a board, a timeline or a report.</p>
        <button type="button" className="mob-action" onClick={() => navigate('/batman/cases')}>Open cases</button>
      </section>

      {hazardOpen ? (
        <div className="mob-sheet-backdrop" role="presentation" onClick={closeHazards}>
          <div className="mob-sheet" role="dialog" aria-label="Hazard details" onClick={(event) => event.stopPropagation()}>
            <p className="mob-sheet-title">Earthquakes on the wire</p>
            <p className="mob-card-text">
              Good Palantir watches earthquakes, storms, wildfires, airspace and advisories. A count means
              published events, not a warning for your location.
            </p>
            {quakes.length ? (
              <ul className="mob-list">
                {quakes.slice(0, 8).map((quake, index) => (
                  <li key={quake.id || quake.properties?.id || index}>
                    <span className="mob-row-title">{quakePlace(quake)}</span>
                    <span className="mob-row-meta">
                      {[
                        quakeMag(quake) != null ? `M ${quakeMag(quake).toFixed(1)}` : '',
                        ago(quakeTime(quake)),
                      ].filter(Boolean).join(' · ')}
                    </span>
                  </li>
                ))}
              </ul>
            ) : <p className="mob-card-text">No earthquake events in the current snapshot.</p>}
            <button type="button" className="mob-row mob-row--quiet" onClick={closeHazards}>Close</button>
          </div>
        </div>
      ) : null}

      <p className="mob-foot"><DataFreshness /></p>
    </div>
  )
}
