/**
 * The phone app: five tabs, a stack that follows the route, and sheets for
 * anything that used to be a window. It reads the same stores as the desktop.
 */
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { viewFromPath, pathFromView, pathFromMode } from '../lib/appRoutes'
import { doorTitle } from '../lib/appRegistry'
import { visibleModes } from '../features/accounts/menuCatalog'
import { isNativeApp } from '../lib/nativePlatform'
import { setMobileTheme, useMobileTheme } from '../lib/mobileTheme'
import { useKeyboardInset } from '../lib/viewportInset'
import { useSheetBack } from '../lib/sheetBack'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import XpIcon from '../components/xp/XpIcon'
import { BRAND_LOGO_ALT, BRAND_LOGO_SRC } from '../constants'
import { modeIcon } from '../components/xp/doorIcons'
import MobileHome from './MobileHome'
import MobileHomeNative from './MobileHomeNative'
import MobileNews from './MobileNews'
import MobileCrime from './MobileCrime'
import MobileBulletin from './MobileBulletin'
import MobileTools from './MobileTools'
import MobileToolsNative from './MobileToolsNative'
import MobileCases from './MobileCases'
import MobileBatman from './MobileBatman'
import MobileBatmanNative from './MobileBatmanNative'
import MobileThielBotNative from './MobileThielBotNative'
import MobileHandoverNative from './MobileHandoverNative'
import MobileNewsNative from './MobileNewsNative'
import MobileMapsNative from './MobileMapsNative'
import MobileCrimeNative from './MobileCrimeNative'
import MobileBulletinNative from './MobileBulletinNative'
import MobileSearchNative from './MobileSearchNative'
import MobileForensicsNative from './MobileForensicsNative'
import MobileAccount from './MobileAccount'
import MobileAccountNative from './MobileAccountNative'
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
  { id: 'cases', label: 'Batman Mode', icon: 'batman', path: '/batman/investigate', views: ['batman-overview', 'batman-cases', 'batman-reports', 'batman', 'thielbot'] },
  { id: 'account', label: 'Settings', icon: 'settings', path: '/settings', views: ['accounts', 'settings', 'reports', 'search-results'] },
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
  // Secondary screens (Crime, Bulletin…) have no bottom-tab home.
  const tabHighlight = ['crime', 'bulletin', 'tools', 'forensics'].includes(viewId) ? null : tab.id
  const [menu, setMenu] = useState(false)
  const { close: closeMenu, dismiss: dismissMenu } = useSheetBack(menu, () => setMenu(false))
  const theme = useMobileTheme()
  const dark = theme === 'dark'
  const {
    user, setWorkspaceTab, openMessages, unread, nativeSignIn,
  } = useSuperMapAccount()
  useKeyboardInset()
  const handledSignIn = useRef(0)

  // A signed-out Messages tap on the phone asks for the native Settings
  // sign-in. The pending Messenger opens when Settings closes.
  useEffect(() => {
    if (!isNativeApp() || !nativeSignIn || user) return
    if (handledSignIn.current === nativeSignIn) return
    handledSignIn.current = nativeSignIn
    navigate('/settings')
  }, [nativeSignIn, user, navigate])

  // /settings is the account workspace with its Settings pane already open, not
  // the Profile pane it would otherwise land on.
  useEffect(() => {
    if (viewId === 'settings') setWorkspaceTab('settings')
  }, [viewId, setWorkspaceTab])

  // The first-run setup and the account sync live in the native shell, so the
  // web view follows the look the phone remembers.
  useEffect(() => {
    if (!isNativeApp()) return undefined
    let alive = true
    let handle = null
    const apply = (layout) => {
      if (!alive || !layout) return
      if (layout.theme === 'light' || layout.theme === 'dark') setMobileTheme(layout.theme)
    }
    import('@capacitor/core')
      .then(({ registerPlugin }) => registerPlugin('GoodPhone').getPrefs())
      .then(apply)
      .catch(() => {})
    import('@capacitor/core')
      .then(({ registerPlugin }) => registerPlugin('GoodPhone').addListener('layoutAction', (event) => apply(event?.layout)))
      .then((listener) => {
        if (!alive) listener.remove()
        else handle = listener
      })
      .catch(() => {})
    return () => {
      alive = false
      if (handle) handle.remove()
    }
  }, [])

  // The sign-in card and the public profile render outside this shell, so the
  // theme goes on <html>, and it leaves with the shell on the way out.
  useEffect(() => {
    const root = document.documentElement
    root.dataset.mobTheme = theme
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#141618' : '#f7f7f5')
    // Inside the wrapper the status bar sits over the webview, so its text has
    // to follow the phone shell's face: light text on dark, dark text on light.
    if (isNativeApp()) {
      import('@capacitor/status-bar')
        .then(({ StatusBar, Style }) => StatusBar.setStyle({
          style: theme === 'dark' ? Style.Dark : Style.Light,
        }))
        .catch(() => {})
    }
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
      accounts: 'Settings',
      settings: 'Settings',
      forensics: 'Media Forensics',
    }[viewId] || 'Good Palantir'
  }, [viewId])

  const atTabRoot = TABS.some((row) => row.id === tab.id && row.path === location.pathname)

  function screen() {
    if (isNativeApp() && viewId === 'thielbot') return <MobileThielBotNative />
    if (isNativeApp() && viewId === 'handover') return <MobileHandoverNative />
    if (isNativeApp() && viewId === 'search-results') return <MobileSearchNative />
    if (isNativeApp() && tab.id === 'news') return <MobileNewsNative />
    if (isNativeApp() && tab.id === 'maps') return <MobileMapsNative />
    if (isNativeApp() && viewId === 'crime') return <MobileCrimeNative />
    if (isNativeApp() && viewId === 'bulletin') return <MobileBulletinNative />
    if (isNativeApp() && viewId === 'forensics') return <MobileForensicsNative />
    if (viewId === 'crime') return <MobileCrime />
    if (viewId === 'bulletin') return <MobileBulletin />
    if (viewId === 'tools') return isNativeApp() ? <MobileToolsNative /> : <MobileTools />
    if (viewId === 'forensics') return <div className="mob-bench mob-bench--dark"><ForensicsBench /></div>
    if (viewId === 'news-feeds' || viewId === 'recent-videos') return <MobileNews />
    if (tab.id === 'maps') return <MobileMaps />
    if (tab.id === 'cases') {
      return isNativeApp() ? <MobileBatmanNative view={viewId} /> : <MobileBatman view={viewId} />
    }
    if (tab.id === 'account') return isNativeApp() ? <MobileAccountNative /> : <MobileAccount />
    if (isNativeApp()) return <MobileHomeNative />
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
          <span className="mob-head-mark">
            <img className="mob-head-logo" src={BRAND_LOGO_SRC} alt={BRAND_LOGO_ALT} />
          </span>
        ) : (
          <button type="button" className="mob-back" aria-label="Back" onClick={() => navigate(-1)}>‹</button>
        )}
        <h1 className="mob-title">{title}</h1>
        <button
          type="button"
          className="mob-msg-btn"
          aria-label={unread > 0 ? `Messages, ${unread} unread` : 'Messages'}
          title="Messages"
          onClick={() => openMessages()}
        >
          <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true" focusable="false">
            <path d="M1.5 2.5h13v9h-6.2L4.6 14v-2.5H1.5z" fill="currentColor" />
          </svg>
          {unread > 0 ? <span className="mob-msg-badge" aria-hidden="true">{unread > 9 ? '9+' : unread}</span> : null}
        </button>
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
            <button type="button" className="mob-row mob-row--quiet" onClick={closeMenu}>Close</button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
