/**
 * Batman Mode on a phone: Overview, Cases, Case reports, ThielBot Analysis and
 * the New case form. It reads the same discovery index and case store as the
 * desktop; only the presentation is phone-sized. The open view lives in the
 * URL, so the header title and the Back button agree with the screen.
 */
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { localCases, createCase, requestOpenCase, subscribeCases } from '../features/batman/caseStore'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import ReportsPanelView from '../features/batman/ReportsPanel'
import ThielBotAnalysis from '../features/desk/ThielBotAnalysis'
import MobileOverview from './MobileOverview'
import MobileCases from './MobileCases'
import { AI_ASSISTANT_NAME } from '../constants'
import '../features/batman/batman.css'

/** Every view of the mode, so no Batman address falls back to another screen. */
const VIEWS = [
  { id: 'overview', view: 'batman-overview', path: '/batman/investigate', chip: 'Investigate' },
  { id: 'cases', view: 'batman-cases', path: '/batman/cases', chip: 'Cases' },
  { id: 'reports', view: 'batman-reports', path: '/batman/reports', chip: 'Reports' },
  { id: 'ask', view: 'thielbot', path: '/thielbot', chip: AI_ASSISTANT_NAME },
]

function viewIdOf(view) {
  return VIEWS.find((row) => row.view === view)?.id || 'overview'
}

export default function MobileBatman({ view }) {
  const navigate = useNavigate()
  const { user } = useSuperMapAccount()
  const owner = user?.uid || 'local'
  const tab = viewIdOf(view)
  const [cases, setCases] = useState(() => localCases(owner))
  const [creating, setCreating] = useState(false)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')

  useEffect(() => subscribeCases(owner, setCases), [owner])

  async function newCase(event) {
    event.preventDefault()
    if (!title.trim() || busy) return
    setBusy(true)
    setStatus('')
    const result = await createCase({ ownerUid: owner, title: title.trim(), description: description.trim() })
    setBusy(false)
    if (!result.ok) {
      setStatus(result.error || 'Could not create the case.')
      return
    }
    setTitle('')
    setDescription('')
    setCreating(false)
    setStatus('')
    // Open the new case's workspace right away, from any tab.
    requestOpenCase(result.caseDoc.id)
    navigate('/batman/cases')
  }

  return (
    <div className="mob-stack">
      <div className="mob-chips mob-chips--wrap" role="tablist" aria-label="Batman Mode views">
        {VIEWS.map((row) => (
          <button
            key={row.id}
            type="button"
            role="tab"
            aria-selected={tab === row.id}
            className={`mob-chip${tab === row.id ? ' is-on' : ''}`}
            onClick={() => navigate(row.path)}
          >
            {row.id === 'cases' ? `${row.chip} (${cases.length})` : row.chip}
          </button>
        ))}
        <button type="button" className="mob-chip mob-chip--action" onClick={() => setCreating((open) => !open)}>
          {creating ? 'Cancel' : 'New case'}
        </button>
      </div>

      {creating ? (
        <form className="mob-card" onSubmit={newCase}>
          <p className="mob-card-kicker">New case</p>
          <label className="mob-case-field">
            Name
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="What are you investigating?"
              maxLength={120}
            />
          </label>
          <label className="mob-case-field">
            Description (optional)
            <textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              rows={2}
              maxLength={600}
            />
          </label>
          <button type="submit" className="mob-action" disabled={busy || !title.trim()}>
            {busy ? 'Creating…' : 'Create case'}
          </button>
          {status ? <p className="mob-card-text">{status}</p> : null}
        </form>
      ) : null}

      {tab === 'overview' ? <MobileOverview />
        : tab === 'cases' ? <MobileCases />
          : tab === 'reports' ? <ReportsPanelView />
            : <ThielBotAnalysis embedded />}
    </div>
  )
}
