/**
 * ThielBot Analysis — the desk's own door (`/thielbot`).
 *
 * The same assistant the overview carries, at full width: one question, the
 * answer, and the records it cited. The index is the overview's own, so an
 * answer and a search never disagree about what the desk holds.
 */
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Scale } from 'lucide-react'
import AskDesk from '../batman/AskDesk'
import { getDiscoveryIndex, startDiscoverySources } from '../batman/overview/discoveryIndex'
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
    navigate('/batman/overview')
  }

  return (
    <div className="batman-mode xp-dark-island thielbot">
      {/* On a phone the shell already says where you are, so the panel drops
          its own title rather than printing it twice. */}
      {embedded ? null : (
        <header className="batman-head">
          <div className="batman-title">
            <h1><Scale size={16} strokeWidth={1.5} aria-hidden /> ThielBot Analysis</h1>
            <p>
              Ask about what the desk publishes. Every answer cites the records it was read from —
              {' '}{index.records.length} indexed, all from published sources.
            </p>
          </div>
        </header>
      )}
      <div className="thielbot-body">
        <AskDesk index={index} onOpen={openRecord} seed={seed} />
      </div>
    </div>
  )
}
