import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { Analytics } from '@vercel/analytics/react'
import { wakeApiEarly } from './lib/homeBootstrap.js'
import 'xp.css/dist/XP.css'
// Base and legacy sheets first, XP last: the shell must win the cascade.
import './index.css'
import './theme-y2k.css'
import './styles/xp-overrides.css'
import './styles/xp-content.css'
// The desktop face is the dark one: it lands after the light sheets.
import './styles/xp-dark.css'
import App from './App.jsx'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import { AccountsOverlay, AccountsProvider } from './features/accounts/SuperMapAccounts.jsx'
import { MessengerOverlay } from './features/accounts/MsnMessenger.jsx'

// Overlap Render cold start with JS parse / React mount
wakeApiEarly()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      {/* The router is the outer shell: the account overlays and the messenger
          are dialogs over every page, so they need the router's hooks. */}
      <BrowserRouter>
        <AccountsProvider>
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
