/**
 * The taskbar: start button, the open windows, and the tray.
 *
 * The tray carries the freshness dot, the messenger button — the account's own
 * picture, or the empty one when there is none — four quick-launch icons and the
 * clock. The account lives at the top of the start menu, so there is no tray chip.
 */
import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Grid2X2, House, CloudSun, Vault, Settings } from 'lucide-react'
import { useSuperMapAccount } from '../../features/accounts/SuperMapAccounts'
import { HOME_STATE, getHomeState, subscribeHome } from '../../lib/homeStore'
import { presenceLabel, presenceValue } from '../../features/accounts/messageBits'
import { doorTitle } from '../../lib/appRegistry'
import { viewFromPath, modeFromView } from '../../lib/appRoutes'
import { modeIcon } from './doorIcons'
import XpIcon from './XpIcon'

function useClock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])
  return now
}

export default function Taskbar({
  title,
  minimized = [],
  startOpen,
  onToggleStart,
  onMinimize,
  onRestore,
  onSettings,
  onQuickLaunch,
}) {
  const now = useClock()
  const navigate = useNavigate()
  const location = useLocation()
  const { user, unread, vault, setOverlay, setWorkspaceTab, openMessages } = useSuperMapAccount()
  const presence = presenceValue(user?.presence)
  const presenceWord = user ? presenceLabel(user.presence) : 'Sign in'
  const badge = unread > 0 ? unread : vault.length > 0 ? vault.length : 0
  const [homeState, setHomeState] = useState(() => getHomeState()?.state || HOME_STATE.SEED)
  useEffect(() => subscribeHome((next) => setHomeState(next?.state || HOME_STATE.SEED)), [])
  const dot = homeState === HOME_STATE.FAILED ? 'is-error' : homeState === HOME_STATE.SEED ? 'is-stale' : ''
  // A window wears the picture of the door it belongs to, in the bar and in the
  // task buttons, so the two rows name the same screen the same way.
  const iconOf = (path) => modeIcon(modeFromView(viewFromPath(path).viewId))

  function openVault() {
    if (!user) {
      setOverlay('auth')
      return
    }
    setWorkspaceTab('vault')
    navigate('/accounts')
  }

  return (
    <footer className="xp-taskbar">
      <button
        type="button"
        className="xp-start-btn"
        aria-haspopup="menu"
        aria-expanded={startOpen}
        onClick={onToggleStart}
      >
        <Grid2X2 size={14} strokeWidth={2} aria-hidden />
        start
      </button>
      <div className="xp-tasks">
        {title ? (
          <button type="button" className="xp-task is-active" aria-pressed="true" onClick={onMinimize}>
            <span className="xp-task-icon" aria-hidden><XpIcon name={iconOf(location.pathname)} size={16} /></span>
            <span>{title}</span>
          </button>
        ) : null}
        {minimized.map((entry) => (
          <button key={entry.route} type="button" className="xp-task" aria-pressed="false" onClick={() => onRestore(entry)}>
            <span className="xp-task-icon" aria-hidden><XpIcon name={iconOf(entry.route)} size={16} /></span>
            <span>{entry.title}</span>
          </button>
        ))}
      </div>
      <div className="xp-tray">
        <span className={`xp-tray-dot ${dot}`} aria-hidden title="Data freshness" />
        <button
          type="button"
          className="xp-tray-messenger"
          data-presence={presence}
          title={`${presenceWord} — open the messenger`}
          aria-label={`${presenceWord}. Open the messenger`}
          onClick={() => openMessages()}
        >
          <span className="xp-tray-avatar" aria-hidden>
            <span className="xp-tray-avatar-fallback">
              {user?.emoji || (
                <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden focusable="false">
                  <circle cx="8" cy="5.2" r="2.7" fill="currentColor" />
                  <path d="M2.6 14.2c0-2.9 2.4-4.9 5.4-4.9s5.4 2 5.4 4.9z" fill="currentColor" />
                </svg>
              )}
            </span>
            {user?.photoURL ? (
              <img
                src={user.photoURL}
                alt=""
                referrerPolicy="no-referrer"
                loading="lazy"
                onError={(event) => { event.currentTarget.hidden = true }}
              />
            ) : null}
          </span>
          <i className="xp-tray-messenger-dot" aria-hidden />
        </button>
        <div className="xp-tray-quick" role="toolbar" aria-label="Quick launch">
          <button
            type="button"
            className="xp-tray-quick-btn"
            title={doorTitle('home')}
            aria-label={doorTitle('home')}
            onClick={() => onQuickLaunch?.('home')}
          >
            <House size={14} strokeWidth={1.9} aria-hidden />
          </button>
          <button
            type="button"
            className="xp-tray-quick-btn"
            title={doorTitle('weather')}
            aria-label={doorTitle('weather')}
            onClick={() => onQuickLaunch?.('weather')}
          >
            <CloudSun size={14} strokeWidth={1.9} aria-hidden />
          </button>
          <button
            type="button"
            className="xp-tray-quick-btn"
            title="My Vault"
            aria-label="My Vault"
            onClick={openVault}
          >
            <Vault size={14} strokeWidth={1.9} aria-hidden />
            {badge ? <b className="xp-tray-badge">{badge}</b> : null}
          </button>
          <button
            type="button"
            className="xp-tray-quick-btn"
            title={doorTitle('settings')}
            aria-label={doorTitle('settings')}
            onClick={() => onSettings?.()}
          >
            <Settings size={14} strokeWidth={1.9} aria-hidden />
          </button>
        </div>
        <time className="xp-tray-clock" dateTime={now.toISOString()} title={now.toLocaleString()}>
          {now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
        </time>
      </div>
    </footer>
  )
}
