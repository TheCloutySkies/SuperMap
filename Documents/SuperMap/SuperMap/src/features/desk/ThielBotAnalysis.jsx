/**
 * ThielBot Analysis — the desk's own door (`/thielbot`).
 *
 * The same assistant the overview carries, at full width: one question, the
 * answer, and the records it cited. The index is the overview's own, so an
 * answer and a search never disagree about what the desk holds.
 */
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import AskDesk from '../batman/AskDesk'
import { THIELBOT_BLURB, THIELBOT_LOGO_SRC } from '../../lib/thielbotCopy'
import { OBJECT_KINDS, getDiscoveryIndex, startDiscoverySources } from '../batman/overview/discoveryIndex'
import { subscribeHome, startHomePolling } from '../../lib/homeStore'
import { subscribeConsole, startConsole } from '../../lib/consoleStore'
import '../batman/batman.css'
import '../batman/overview/overview.css'
import './thielbot.css'

export default function ThielBotAnalysis({ embedded = false }) {
  const navigate = useNavigate()
  const [version, setVersion] = useState(0)
  const [seed, setSeed] = useState(null)

  useEffect(() => {
    startHomePolling()
    startConsole()
    const bump = () => setVersion((n) => n + 1)
    const stopHome = subscribeHome(bump)
    const stopConsole = subscribeConsole(bump)
    const stopDiscovery = startDiscoverySources()
    window.addEventListener('supermap:discovery-changed', bump)
    // A record's "Ask about this" arrives here as a question already written.
    const onAsk = (event) => setSeed(event.detail || null)
    window.addEventListener('supermap:ask-desk', onAsk)
    return () => {
      stopHome()
      stopConsole()
      stopDiscovery()
      window.removeEventListener('supermap:discovery-changed', bump)
      window.removeEventListener('supermap:ask-desk', onAsk)
    }
  }, [])

  const index = useMemo(
    () => getDiscoveryIndex({ force: version > 0 }),
    [version],
  )

  /**
   * What the desk can be asked about, counted by kind. The panel on the right
   * reads this rather than a fixed list, so it never promises a source the
   * index does not hold.
   */
  const heldKinds = useMemo(() => {
    const counts = new Map()
    for (const row of index.records) counts.set(row.kind, (counts.get(row.kind) || 0) + 1)
    return OBJECT_KINDS
      .map((kind) => ({ ...kind, count: counts.get(kind.id) || 0 }))
      .filter((kind) => kind.count > 0)
  }, [index])

  const examples = [
    'What changed in Ukraine this week?',
    'Which sources reported the latest strikes?',
    'Where is the highest risk place in the records?',
  ]

  // A cited record opens where it is read: on the map when it has coordinates,
  // and in the overview's browser when it does not.
  const openRecord = (row) => {
    if (!row) return
    if (row.lat != null && row.lon != null) {
      window.dispatchEvent(new CustomEvent('supermap:show-place', {
        detail: { lat: row.lat, lon: row.lon, title: row.title },
      }))
      navigate('/maps/osint')
      return
    }
    navigate('/batman/investigate')
  }

  return (
    <div className="batman-mode xp-dark-island thielbot">
      {/* On a phone the shell already says where you are, so the panel drops
          its own title rather than printing it twice. */}
      {embedded ? null : (
        <header className="batman-head">
          <div className="batman-title">
            <h1><img className="thielbot-logo thielbot-logo--head" src={THIELBOT_LOGO_SRC} alt="" /> ThielBot</h1>
            <p>{THIELBOT_BLURB}</p>
          </div>
        </header>
      )}
      <div className="thielbot-body">
        <div className="thielbot-ask">
          {embedded ? (
            <div className="thielbot-embedded-head">
              <img className="thielbot-logo thielbot-logo--head" src={THIELBOT_LOGO_SRC} alt="" />
              <p>{THIELBOT_BLURB}</p>
            </div>
          ) : null}
          <AskDesk index={index} onOpen={openRecord} seed={seed} />
        </div>
        <aside className="thielbot-holds" aria-label="What is on record">
          <h2>What is on record</h2>
          <p className="thielbot-holds-sub">
            Every answer is read from these {index.records.length} published records. Nothing
            else is searched, and nothing is invented.
          </p>
          {heldKinds.length ? (
            <ul className="thielbot-holds-list">
              {heldKinds.map((kind) => (
                <li key={kind.id}>
                  <span className="thielbot-holds-count">{kind.count}</span>
                  <span className="thielbot-holds-label">{kind.label}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="thielbot-holds-empty">The index is still filling. Ask again in a moment.</p>
          )}
          <div className="thielbot-holds-examples">
            <h3>Try</h3>
            {examples.map((text) => (
              <button
                key={text}
                type="button"
                className="thielbot-example"
                onClick={() => setSeed({ question: text, at: Date.now() })}
              >
                {text}
              </button>
            ))}
          </div>
        </aside>
      </div>
    </div>
  )
}
