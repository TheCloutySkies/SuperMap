/**
 * Hosts the native SwiftUI ThielBot page on the iPhone wrapper.
 *
 * The web app keeps the account, the vault and the public bulletin. This
 * component stays mounted behind the native conversation and hands ThielBot
 * the visitor's own records, never anyone else's private data.
 */
import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { registerPlugin } from '@capacitor/core'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import { useThielBotClient } from '../lib/thielbotClient'
import { getApiBase } from '../lib/homeBootstrap'
import { isNativeApp } from '../lib/nativePlatform'

const GoodPhone = registerPlugin('GoodPhone')

export default function MobileThielBotNative() {
  const navigate = useNavigate()
  const navigateRef = useRef(navigate)
  useEffect(() => {
    navigateRef.current = navigate
  }, [navigate])
  const account = useSuperMapAccount()
  const client = useThielBotClient(account)
  const clientRef = useRef(client)
  useEffect(() => {
    clientRef.current = client
  }, [client])

  useEffect(() => {
    if (!isNativeApp()) return undefined
    let alive = true
    let listener = null

    const handleAction = (event) => {
      if (!alive || !event) return
      if (event.type === 'close') {
        const back = String(event.returnPath || '')
        navigateRef.current(back || '/dashboard')
      }
    }

    GoodPhone.addListener('thielbotAction', handleAction)
      .then((handle) => {
        if (!alive) handle.remove()
        else listener = handle
      })
      .catch(() => {})

    GoodPhone.presentThielBot({ apiBase: getApiBase(), client: clientRef.current }).catch(() => {})

    return () => {
      alive = false
      if (listener) listener.remove()
      GoodPhone.dismissThielBot().catch(() => {})
    }
    // The page opens once for the route; the records follow the client ref.
  }, [])

  useEffect(() => {
    if (!isNativeApp()) return
    GoodPhone.updateThielBotContext({ client }).catch(() => {})
  }, [client])

  return null
}
