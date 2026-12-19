/**
 * Hosts the native SwiftUI dashboard on the iPhone wrapper.
 *
 * The web app keeps the home store, the case files and the account. This
 * component stays mounted behind the native view, hands it a plain snapshot
 * and runs each action it sends through the same stores the page uses.
 */
import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { registerPlugin } from '@capacitor/core'
import { readHomeSnapshot, HOME_STATE, getApiBase } from '../lib/homeBootstrap'
import { getHomeState, refreshHomeNow, startHomePolling, subscribeHome } from '../lib/homeStore'
import { localCases } from '../features/batman/caseStore'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import { isNativeApp } from '../lib/nativePlatform'
import { setMobileTheme } from '../lib/mobileTheme'
import { useThielBotClient } from '../lib/thielbotClient'
import MobileHome from './MobileHome'

const GoodPhone = registerPlugin('GoodPhone')

function msOf(stamp) {
  if (typeof stamp === 'number' && Number.isFinite(stamp)) return stamp
  const parsed = Date.parse(String(stamp || ''))
  return Number.isFinite(parsed) ? parsed : null
}

function quakeMag(quake) {
  const value = quake?.magnitude ?? quake?.mag ?? quake?.properties?.mag ?? quake?.properties?.magnitude
  return value == null || value === '' || Number.isNaN(Number(value)) ? null : Number(value)
}

function quakePlace(quake) {
  return quake?.place || quake?.properties?.place || quake?.title || quake?.properties?.title || 'Earthquake'
}

function quakeTime(quake) {
  return Number(quake?.time ?? quake?.properties?.time ?? quake?.timestamp ?? 0)
}

function plainHeadlines(home) {
  const news = home?.news?.features || []
  return news.slice(0, 6).map((feature, index) => ({
    id: String(feature?.properties?.id ?? feature?.id ?? `headline-${index}`),
    title: feature?.properties?.title || 'Untitled',
    source: feature?.properties?.source || 'GPN',
    url: feature?.properties?.link || '',
    timeMs: msOf(feature?.properties?.timestamp),
  }))
}

function plainHazards(home) {
  const quakes = home?.earthquakes?.events || []
  return quakes.slice(0, 6).map((quake, index) => ({
    id: String(quake?.id || quake?.properties?.id || `hazard-${index}`),
    title: quakePlace(quake),
    magnitude: quakeMag(quake),
    timeMs: quakeTime(quake) || null,
  }))
}

function plainWebSources(threat) {
  const rows = threat?.webSources
  if (!Array.isArray(rows)) return []
  return rows.slice(0, 6).map((row, index) => ({
    id: String(row?.id ?? `web-${index}`),
    title: String(row?.title || ''),
    source: String(row?.source || ''),
    url: String(row?.url || ''),
    snippet: String(row?.snippet || ''),
  })).filter((row) => row.title)
}

function plainDoomsdayClock(home, threat) {
  const clock = threat?.doomsdayClock || home?.doomsdayClock
  if (!clock || !Number.isFinite(Number(clock.secondsToMidnight))) return null
  return {
    secondsToMidnight: Number(clock.secondsToMidnight),
    setDateText: clock.setDateText || '',
    setDate: clock.setDate || '',
    nextAnnouncementText: clock.nextAnnouncementText || '',
    source: clock.source || '',
    sourceUrl: clock.sourceUrl || '',
  }
}

function plainEconomy(home, threat) {
  const economy = threat?.economy || home?.economy
  if (!economy || !economy.ok || !Array.isArray(economy.indicators)) return null
  return {
    ok: true,
    indicators: economy.indicators.map((row) => ({
      id: String(row?.id || ''),
      label: String(row?.label || ''),
      display: String(row?.display || ''),
      date: String(row?.date || ''),
    })).filter((row) => row.label && row.display),
    source: economy.source || '',
    sourceUrl: economy.sourceUrl || '',
    updatedAt: economy.updatedAt || '',
  }
}

function plainMarkets(home) {
  const rows = home?.stocks?.current
  if (!Array.isArray(rows)) return []
  return rows.slice(0, 5).map((row) => {
    const change = String(row?.change ?? '').trim()
    const pct = Number.parseFloat(change.replace(/[^0-9.+-]/g, ''))
    return {
      symbol: String(row?.symbol || ''),
      price: String(row?.value ?? ''),
      change: change === '—' ? '' : change,
      changePercent: Number.isFinite(pct) ? pct : 0,
    }
  }).filter((row) => row.symbol && row.price && row.price !== '—')
}

function plainGas(home) {
  const gas = home?.gasPrices
  if (!gas) return null
  const national = Number(gas.gasoline?.national ?? gas.national)
  if (!Number.isFinite(national) || national <= 0) return null
  return {
    national,
    weekEnding: gas.gasoline?.weekEnding || gas.weekEnding || '',
  }
}

function plainHome(home, status, counts) {
  const threat = home?.threatSummary || null
  return {
    threat: threat ? {
      level: threat.threat_level || '',
      narrative: threat.narrative || threat.summary || '',
      average: Number(threat.average_score || 0),
      highRisk: Number(threat.high_risk_count || 0),
      webSources: plainWebSources(threat),
    } : {},
    doomsdayClock: plainDoomsdayClock(home, threat),
    economy: plainEconomy(home, threat),
    markets: plainMarkets(home),
    gas: plainGas(home),
    counts,
    headlines: plainHeadlines(home),
    hazards: plainHazards(home),
    updatedMs: msOf(home?.updatedAt) ?? Date.now(),
    state: status || HOME_STATE.SEED,
  }
}

export default function MobileHomeNative() {
  const navigate = useNavigate()
  const account = useSuperMapAccount()
  const { user, vault, unread, openMessages } = account
  const thielBotClient = useThielBotClient({ user, vault })
  const clientRef = useRef(thielBotClient)
  useEffect(() => {
    clientRef.current = thielBotClient
  }, [thielBotClient])
  const owner = user?.uid || 'local'
  const signedIn = Boolean(user)
  const saved = Array.isArray(vault) ? vault.length : 0
  // The counts move on their own; the host below reads them from here so a
  // new unread number never tears the native screen down and back up.
  const live = useRef({ saved, unread, snapshot: null, status: HOME_STATE.SEED, signedIn: false })
  live.current.saved = saved
  live.current.unread = unread
  live.current.signedIn = signedIn

  useEffect(() => {
    if (!isNativeApp()) return undefined
    let alive = true
    let listener = null

    const push = (payload) => {
      if (!alive) return
      GoodPhone.updateHome({ data: payload }).catch(() => {})
    }

    const handleAction = async (action) => {
      if (!alive || !action) return
      const type = action.type
      if (type === 'refresh') {
        await refreshHomeNow({ force: true }).catch(() => {})
        return
      }
      if (type === 'messages') {
        // Signed out, openMessages sends the visitor to the native Settings
        // sign-in; the pending Messenger opens when Settings closes.
        openMessages()
        return
      }
      if (type === 'theme') {
        if (action.theme === 'light' || action.theme === 'dark') setMobileTheme(action.theme)
        return
      }
      if (type === 'thielbot') {
        GoodPhone.presentThielBot({ apiBase: getApiBase(), client: clientRef.current }).catch(() => {})
        return
      }
      if (type === 'tools') {
        navigate('/tools')
        return
      }
      if (type === 'search') {
        navigate('/search')
        return
      }
      if (type === 'go' && action.path) {
        navigate(String(action.path))
      }
    }

    let started = false
    const snapshot = readHomeSnapshot() || null
    const initialStatus = getHomeState()?.status || HOME_STATE.SEED
    const counts = () => ({ cases: localCases(owner).length, saved: live.current.saved, unread: live.current.unread })
    live.current.snapshot = snapshot
    live.current.status = initialStatus

    const stopHome = subscribeHome((store) => {
      if (!alive) return
      const status = store.status || live.current.status
      live.current.snapshot = store.payload || live.current.snapshot
      live.current.status = status
      const next = plainHome(live.current.snapshot, status, counts())
      if (!started) {
        started = true
        GoodPhone.presentHome({ data: next }).catch(() => {})
      } else {
        push(next)
      }
    })

    // A store that already holds its snapshot still gets one native frame.
    if (!started) {
      started = true
      GoodPhone.presentHome({ data: plainHome(snapshot, initialStatus, counts()) }).catch(() => {})
    }

    startHomePolling()

    GoodPhone.addListener('homeAction', handleAction)
      .then((handle) => {
        if (!alive) handle.remove()
        else listener = handle
      })
      .catch(() => {})

    return () => {
      alive = false
      if (listener) listener.remove()
      stopHome?.()
      GoodPhone.dismissHome().catch(() => {})
    }
    // The owner is what the case count follows; it is the one thing that
    // rebuilds the subscriptions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner])

  // A new unread or saved count reaches the native cards without a reload.
  useEffect(() => {
    if (!isNativeApp()) return
    const counts = { cases: localCases(owner).length, saved, unread }
    GoodPhone.updateHome({ data: plainHome(live.current.snapshot, live.current.status, counts) }).catch(() => {})
  }, [owner, saved, unread])

  // The signed-in records reach a ThielBot conversation that is already open.
  useEffect(() => {
    if (!isNativeApp()) return
    GoodPhone.updateThielBotContext({ client: thielBotClient }).catch(() => {})
  }, [thielBotClient])

  // The web home stays mounted behind the native one, so the page is never
  // empty while the native view steps aside.
  return <MobileHome onOpen={(path) => navigate(path)} />
}
