/**
 * Batman Mode on a phone: Overview, Cases, and one New case form.
 * It reuses the desktop's discovery view and case store; only the shell is
 * phone-sized, so the board and timeline stay on the desktop.
 */
import { useEffect, useState } from 'react'
import { localCases, createCase, subscribeCases } from '../features/batman/caseStore'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import OverviewView from '../features/batman/overview/OverviewView'
import MobileCases from './MobileCases'

export default function MobileBatman({ view }) {
  const { user } = useSuperMapAccount()
  const owner = user?.uid || 'local'
  const [tab, setTab] = useState(() => (view === 'batman-cases' ? 'cases' : 'overview'))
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
    setTab('cases')
  }

  return (
    <div className="mob-stack">
      <div className="mob-chips" role="tablist" aria-label="Batman Mode views">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'overview'}
          className={`mob-chip${tab === 'overview' ? ' is-on' : ''}`}
          onClick={() => setTab('overview')}
        >
          Overview
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'cases'}
          className={`mob-chip${tab === 'cases' ? ' is-on' : ''}`}
          onClick={() => setTab('cases')}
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

      {tab === 'overview' ? <OverviewView onGoCases={() => setTab('cases')} /> : <MobileCases />}
    </div>
  )
}
