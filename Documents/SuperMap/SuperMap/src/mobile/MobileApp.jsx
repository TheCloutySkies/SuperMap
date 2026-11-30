/**
 * The phone app: five tabs, a stack that follows the route, and sheets for
 * anything that used to be a window. It reads the same stores as the desktop.
 */
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { viewFromPath, pathFromView, pathFromMode } from '../lib/appRoutes'
import { doorTitle } from '../lib/appRegistry'
import { visibleModes } from '../features/accounts/menuCatalog'
import { setLayoutPref } from '../lib/layoutPref'
import { setMobileTheme, useMobileTheme } from '../lib/mobileTheme'
import { useKeyboardInset } from '../lib/viewportInset'
import { useSheetBack } from '../lib/sheetBack'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import XpIcon from '../components/xp/XpIcon'
import { modeIcon } from '../components/xp/doorIcons'
import MobileHome from './MobileHome'
import MobileNews from './MobileNews'
import MobileWeather from './MobileWeather'
import MobileCrime from './MobileCrime'
import MobileBulletin from './MobileBulletin'
import MobileTools from './MobileTools'
import MobileResources from './MobileResources'
import MobileCases from './MobileCases'
import MobileBatman from './MobileBatman'
import MobileAccount from './MobileAccount'
import SharedCaseView from '../features/batman/SharedCaseView'
import './mobile.css'
import './mobile-dark.css'

const ForensicsBench = lazy(() => import('../components/ForensicsView'))
const MobileMaps = lazy(() => import('./MobileMaps'))

/** The header's toggle shows the face it switches to: a sun in dark, a moon in light. */
const THEME_GLYPH = { dark: '☼', light: '☾' }

const TABS = [
  { id: 'home', label: 'Home', icon: 'dashboard', path: '/dashboard', views: ['home', 'desktop'] },
  { id: 'maps', label: 'Maps', icon: 'maps', path: '/maps', views: ['community-map', 'osint-map', 'conflict-map', 'explore-map', 'geolocate-map', 'flock-map', 'live-webcams', 'print-map'] },
  { id: 'news', label: 'News', icon: 'news', path: '/news', views: ['news-feeds', 'recent-videos', 'osint-x', 'broadcasts'] },
  // Batman Mode opens where the desktop door opens (Overview) and holds every
  // view of the mode, so no Batman address lands on Home.
  { id: 'cases', label: 'Batman Mode', icon: 'batman', path: '/batman/overview', views: ['batman-overview', 'batman-cases', 'batman-reports', 'batman', 'thielbot'] },
  { id: 'account', label: 'Account', icon: 'accounts', path: '/accounts', views: ['accounts', 'settings', 'reports', 'search-results'] },
]

/** The header names the screen; the mode's own doors say what it is called. */
const BATMAN_VIEW_IDS = ['batman-overview', 'batman-cases', 'batman-reports', 'thielbot']

function tabFor(viewId) {
  return TABS.find((tab) => tab.views.includes(viewId)) || TABS[0]
}

export default function MobileApp() {
  const location = useLocation()
  const navigate = useNavigate()
  const route = useMemo(() => viewFromPath(location.pathname), [location.pathname])
  // A read-only case link is its own page on a phone too, not the Overview.
  const sharedCaseId = useMemo(() => {
    const match = /^\/batman\/shared\/([A-Za-z0-9_-]{4,})$/.exec(location.pathname || '')
    return match ? match[1] : null
  }, [location.pathname])
  const viewId = route.viewId === 'desktop' ? 'home' : route.viewId
  const tab = tabFor(viewId)
  // Secondary screens (Crime, Weather, Bulletin…) have no bottom-tab home.
  const tabHighlight = ['crime', 'weather', 'bulletin', 'tools', 'resources', 'forensics'].includes(viewId) ? null : tab.id
  const [menu, setMenu] = useState(false)
  const { close: closeMenu, dismiss: dismissMenu } = useSheetBack(menu, () => setMenu(false))
  const theme = useMobileTheme()
  const dark = theme === 'dark'
  const { setWorkspaceTab } = useSuperMapAccount()
  useKeyboardInset()

  // /settings is the account workspace with its Settings pane already open, not
  // the Profile pane it would otherwise land on.
  useEffect(() => {
    if (viewId === 'settings') setWorkspaceTab('settings')
  }, [viewId, setWorkspaceTab])

  // The sign-in card and the public profile render outside this shell, so the
  // theme goes on <html>, and it leaves with the shell on the way out.
  useEffect(() => {
    const root = document.documentElement
    root.dataset.mobTheme = theme
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#141618' : '#f7f7f5')
    return () => {
      root.removeAttribute('data-mob-theme')
      if (meta) meta.setAttribute('content', '#f7f7f5')
    }
  }, [theme])

  const title = useMemo(() => {
    if (viewId === 'home') return 'Good Palantir'
    if (BATMAN_VIEW_IDS.includes(viewId)) return doorTitle(viewId)
    const mode = visibleModes().find((row) => row.id.toLowerCase() === viewId)
    return mode?.label || {
      'community-map': 'Maps',
      'osint-map': 'Maps',
      'news-feeds': 'GPN',
      'recent-videos': 'Recent videos',
      'osint-x': 'X / OSINT',
      broadcasts: 'Broadcasts',
      'search-results': 'Search',
      accounts: 'Account',
      forensics: 'Media Forensics',
    }[viewId] || 'Good Palantir'
  }, [viewId])

  const atTabRoot = TABS.some((row) => row.id === tab.id && row.path === location.pathname)

  function screen() {
    if (viewId === 'weather') return <MobileWeather />
    if (viewId === 'crime') return <MobileCrime />
    if (viewId === 'bulletin') return <MobileBulletin />
    if (viewId === 'tools') return <MobileTools />
    if (viewId === 'resources') return <MobileResources />
    if (viewId === 'forensics') return <div className="mob-bench"><ForensicsBench /></div>
    if (viewId === 'news-feeds' || viewId === 'recent-videos') return <MobileNews />
    if (tab.id === 'maps') return <MobileMaps />
    if (tab.id === 'cases') return <MobileBatman view={viewId} />
    if (tab.id === 'account') return <MobileAccount />
    return <MobileHome onOpen={(path) => navigate(path)} />
  }

  if (sharedCaseId) {
    return (
      <div className="mob-app">
        <header className="mob-head">
          <button type="button" className="mob-back" aria-label="Back" onClick={() => navigate(-1)}>‹</button>
          <h1 className="mob-title">Shared case</h1>
        </header>
        <main className="mob-body">
          <SharedCaseView caseId={sharedCaseId} />
        </main>
      </div>
    )
  }

  return (
    <div className="mob-app">
      <header className="mob-head">
        {atTabRoot ? (
          <span className="mob-head-mark" aria-hidden="true">
            <span className="mob-head-blocks" />
          </span>
        ) : (
          <button type="button" className="mob-back" aria-label="Back" onClick={() => navigate(-1)}>‹</button>
        )}
        <h1 className="mob-title">{title}</h1>
        <button
          type="button"
          className="mob-theme-btn"
          aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
          aria-pressed={dark}
          title={dark ? 'Light mode' : 'Dark mode'}
          onClick={() => setMobileTheme(dark ? 'light' : 'dark')}
        >
          <span aria-hidden="true">{THEME_GLYPH[dark ? 'dark' : 'light']}</span>
        </button>
        <button type="button" className="mob-menu-btn" aria-label="All screens" aria-expanded={menu} onClick={() => setMenu((open) => !open)}>⋯</button>
      </header>

      <main className="mob-body" key={viewId}>
        <Suspense fallback={<div className="mob-stack"><p className="mob-card-text">Opening…</p></div>}>
          {screen()}
        </Suspense>
      </main>

      <nav className="mob-tabs" aria-label="Sections">
        {TABS.map((row) => (
          <button
            key={row.id}
            type="button"
            className={`mob-tab${row.id === tabHighlight ? ' is-on' : ''}`}
            aria-current={row.id === tabHighlight ? 'page' : undefined}
            onClick={() => navigate(row.path)}
          >
            <span className="mob-tab-icon" aria-hidden="true">
              <XpIcon name={row.icon} size={20} />
            </span>
            <span className="mob-tab-label">{row.label}</span>
          </button>
        ))}
      </nav>

      {menu ? (
        <div className="mob-sheet-backdrop" role="presentation" onClick={closeMenu}>
          <div className="mob-sheet" role="dialog" aria-label="All screens" onClick={(event) => event.stopPropagation()}>
            <p className="mob-sheet-title">All screens</p>
            <div className="mob-sheet-list">
              {visibleModes().map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  className="mob-row mob-row--icon"
                  onClick={() => {
                  // Leave the sheet's history entry behind before navigating,
                  // so its popstate cannot undo the destination.
                  const path = pathFromMode(mode.id) || pathFromView(mode.id)
                  // Replace the pushed sheet entry so it cannot swallow Back later.
                  dismissMenu()
                  navigate(path || '/dashboard', { replace: true })
                }}
                >
                  <span className="mob-row-icon" aria-hidden="true">
                    <XpIcon name={modeIcon(mode.id)} size={20} />
                  </span>
                  <span className="mob-row-title">{mode.label}</span>
                </button>
              ))}
            </div>
            <button type="button" className="mob-row" onClick={() => { setLayoutPref('desktop'); closeMenu() }}>
              Use the desktop layout
            </button>
            <button type="button" className="mob-row mob-row--quiet" onClick={closeMenu}>Close</button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
