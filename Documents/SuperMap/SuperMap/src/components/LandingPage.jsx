/**
 * The first page a browser meets here: what Good Palantir is, what it gives you,
 * and the three ways in. It shows once per browser, then the desk opens.
 */
import { useNavigate } from 'react-router-dom'
import XpIcon from './xp/XpIcon'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import { rememberLanded } from '../lib/welcomePrefs'
import './landing.css'

const OFFERINGS = [
  {
    icon: 'system-properties',
    title: 'Situation',
    text: 'The day’s fronts, alerts and headline numbers on one page, every figure with the source it came from.',
  },
  {
    icon: 'my-network-places',
    title: 'Maps',
    text: 'Live mapping: OSINT and conflict lines, community pins, cameras on the ground, weather and a print desk.',
  },
  {
    icon: 'manage-your-server',
    title: 'Batman Mode',
    text: 'Gather what you find into a case, then read the case as a board, a timeline or a report.',
  },
  {
    icon: 'minesweeper',
    title: 'Crime',
    text: 'Crime intelligence by state and county, with the figures the dashboards are built from.',
  },
  {
    icon: 'display',
    title: 'Weather',
    text: 'Hour by hour and day by day for any point on the map, with the hazards desk beside it.',
  },
  {
    icon: 'internet-properties',
    title: 'GPN news',
    text: 'Good Palantir News: the wire, videos, broadcasts and X, de-duplicated so one story reads once.',
  },
  {
    icon: 'network-computers',
    title: 'Bulletin',
    text: 'Boards, threads and replies, with the people here answering in the open.',
  },
  {
    icon: 'folder-open',
    title: 'Tools',
    text: 'Media forensics, geolocation helpers and the small instruments that do one job well.',
  },
  {
    icon: 'my-profile-folder',
    title: 'Vault',
    text: 'Your own places, pins and notes, private until you hand them out.',
  },
  {
    icon: 'user-accounts',
    title: 'Pals',
    text: 'A profile, a presence, a list of pals, and privacy you set yourself.',
  },
]

export default function LandingPage() {
  const navigate = useNavigate()
  const { openAuth, signInAnonymous } = useSuperMapAccount()

  // Every door leaves the landing behind, so a Back from the desk never lands
  // here twice. The card opens on the form the door named: this page is the one
  // place that offers both, so it is the one that has to say which.
  function enter(kind) {
    rememberLanded()
    if (kind === 'guest') signInAnonymous().catch(() => {})
    else openAuth(kind)
    navigate('/dashboard')
  }

  return (
    <div className="land-page">
      <div className="land-window">
        <div className="land-title">
          <span className="land-title-mark" aria-hidden="true" />
          <h1 className="land-title-text">Good Palantir</h1>
        </div>
        <div className="land-body">
          <p className="land-kicker">A situational-awareness desk</p>
          <p className="land-lede">
            Good Palantir is a web experiment: one place to watch what is happening, read the
            sources behind every number, and keep what you find. It runs in the browser, it
            remembers your layout, and it asks for an account only when you want one.
          </p>

          <ul className="land-grid">
            {OFFERINGS.map((row) => (
              <li key={row.title} className="land-cell">
                <XpIcon name={row.icon} size={32} />
                <span className="land-cell-title">{row.title}</span>
                <span className="land-cell-text">{row.text}</span>
              </li>
            ))}
          </ul>

          <div className="land-actions">
            <button type="button" className="land-btn land-btn--primary" onClick={() => enter('signup')}>
              Create an account
            </button>
            <button type="button" className="land-btn" onClick={() => enter('signin')}>
              Sign in
            </button>
            <button type="button" className="land-btn land-btn--ghost" onClick={() => enter('guest')}>
              Continue as a guest
            </button>
          </div>
          <p className="land-note">
            As a guest the desk, the maps and the wire are all open. An account adds a name, a
            profile, pals and cases you can share.
          </p>
        </div>
      </div>
    </div>
  )
}
