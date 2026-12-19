import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { Analytics } from '@vercel/analytics/react'
import { wakeApiEarly } from './lib/homeBootstrap.js'
import { isNativeApp } from './lib/nativePlatform.js'
import { installNativeGeolocation } from './lib/nativeGeolocation.js'
import { installBackupBridge } from './lib/backupBridge.js'
import NativeRouteBridge from './lib/nativeRouteBridge.jsx'
import 'xp.css/dist/XP.css'
// Base and legacy sheets first, XP last: the shell must win the cascade.
import './index.css'
import './theme-y2k.css'
import './styles/xp-overrides.css'
import './styles/xp-content.css'
// The desktop face is the dark one: it lands after the light sheets.
import './styles/xp-dark.css'
// Only applies under html.is-native, which the wrapper sets below.
import './native.css'
import App from './App.jsx'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import { AccountsOverlay, AccountsProvider } from './features/accounts/SuperMapAccounts.jsx'
import { MessengerOverlay } from './features/accounts/MsnMessenger.jsx'
// Shared final pass for reports, settings, Messenger and the phone pieces.
// Last on purpose: it must land after every component sheet, Messenger included.
import './styles/unified.css'
import { getMobileTheme } from './lib/mobileTheme.js'

// The phone face is dark until the visitor picks light. Set it before the first
// render so the first frame is already the dark one, with no light flash, and
// leave the desktop alone: only the phone shell reads this attribute.
const phoneBoot = isNativeApp()
  || (typeof window !== 'undefined' && (
    window.matchMedia('(max-width: 900px)').matches
    || window.matchMedia('(pointer: coarse)').matches
    || /Android|iPhone|iPad|iPod|webOS|Mobile|BlackBerry|IEMobile|Opera Mini/i.test(window.navigator?.userAgent || '')
  ))
if (phoneBoot) document.documentElement.dataset.mobTheme = getMobileTheme()

// The wrapper's WKWebView swaps in the native location prompt at boot, before
// any component asks where the visitor is.
if (isNativeApp()) {
  document.documentElement.classList.add('is-native')
  installNativeGeolocation()
}
installBackupBridge()

// Overlap Render cold start with JS parse / React mount
wakeApiEarly()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      {/* The router is the outer shell: the account overlays and the messenger
          are dialogs over every page, so they need the router's hooks. */}
      <BrowserRouter>
        <AccountsProvider>
          <NativeRouteBridge />
          <App />
          {/* Inside the router: the accounts overlay and the messenger use router hooks. */}
          <AccountsOverlay />
          {/* The messenger floats over whatever the visitor has open, as it did
              on Windows XP, so it hangs from the shell and not from a page. */}
          <MessengerOverlay />
        </AccountsProvider>
      </BrowserRouter>
      <Analytics />
    </ErrorBoundary>
  </StrictMode>,
)
