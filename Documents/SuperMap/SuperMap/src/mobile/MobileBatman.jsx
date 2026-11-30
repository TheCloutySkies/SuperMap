/**
 * Batman Mode on a phone: a dedicated Overview, Cases, and a New case form.
 * It reads the same discovery index and case store as the desktop; only the
 * presentation is phone-sized. The two views live in the URL, so the header
 * title and the Back button agree with the screen.
 */
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { localCases, createCase, subscribeCases } from '../features/batman/caseStore'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import MobileOverview from './MobileOverview'
import MobileCases from './MobileCases'

export default function MobileBatman({ view }) {
  const navigate = useNavigate()
  const { user } = useSuperMapAccount()
  const owner = user?.uid || 'local'
  const tab = view === 'batman-cases' ? 'cases' : 'overview'
  const [cases, setCases] = useState(() => localCases(owner))
  const [creating, setCreating] = useState(false)
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')

  useEffect(() => subscribeCases(owner, setCases), [owner])

  async function newCase(event) {
    event.preventDefault()
    if (!title.trim() || busy) return
    setBusy(true)
    const result = await createCase({ ownerUid: owner, title: title.trim() })
    setBusy(false)
    if (!result.ok) {
      setStatus(result.error || 'Could not create the case.')
      return
    }
    setTitle('')
    setCreating(false)
    setStatus('')
    // The store does not announce a create, so read it back for the counter.
    setCases(localCases(owner))
    navigate('/batman/cases')
  }

  return (
    <div className="mob-stack">
      <div className="mob-chips" role="tablist" aria-label="Batman Mode views">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'overview'}
          className={`mob-chip${tab === 'overview' ? ' is-on' : ''}`}
          onClick={() => navigate('/batman/overview')}
        >
          Overview
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'cases'}
          className={`mob-chip${tab === 'cases' ? ' is-on' : ''}`}
          onClick={() => navigate('/batman/cases')}
        >
          Cases ({cases.length})
        </button>
        <button type="button" className="mob-chip mob-chip--action" onClick={() => setCreating((open) => !open)}>
          {creating ? 'Cancel' : 'New case'}
        </button>
      </div>

      {creating ? (
        <form className="mob-card" onSubmit={newCase}>
          <p className="mob-card-kicker">New case</p>
          <label className="mob-field">
            Name
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="What are you investigating?"
              maxLength={80}
            />
          </label>
          <button type="submit" className="mob-action" disabled={busy || !title.trim()}>
            {busy ? 'Creating…' : 'Create case'}
          </button>
          {status ? <p className="mob-card-text">{status}</p> : null}
        </form>
      ) : null}

      {tab === 'overview' ? <MobileOverview /> : <MobileCases />}
    </div>
  )
}
