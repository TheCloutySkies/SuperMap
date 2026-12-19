/**
 * Hosts the native Media Forensics page on the iPhone wrapper.
 *
 * The image and metadata tools are drawn by Swift. The audio bench opens the
 * web tool at /forensics?tab=audio in the in-app browser from there.
 */
import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { registerPlugin } from '@capacitor/core'
import { PUBLIC_SITE_ORIGIN } from '../lib/nativeActions'
import { isNativeApp } from '../lib/nativePlatform'

const GoodPhone = registerPlugin('GoodPhone')

export default function MobileForensicsNative() {
  const navigate = useNavigate()

  useEffect(() => {
    if (!isNativeApp()) return undefined
    let alive = true
    let listener = null

    const handleAction = (event) => {
      if (!alive || !event) return
      if (event.type === 'close') navigate('/dashboard')
    }

    GoodPhone.addListener('forensicsAction', handleAction)
      .then((handle) => {
        if (!alive) handle.remove()
        else listener = handle
      })
      .catch(() => {})

    GoodPhone.presentForensics({ audioBenchUrl: `${PUBLIC_SITE_ORIGIN}/forensics?tab=audio` }).catch(() => {})

    return () => {
      alive = false
      if (listener) listener.remove()
      GoodPhone.dismissForensics().catch(() => {})
    }
  }, [navigate])

  return null
}
