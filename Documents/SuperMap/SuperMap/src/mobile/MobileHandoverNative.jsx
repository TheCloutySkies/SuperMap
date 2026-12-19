/**
 * Hosts the native Handover reader on the iPhone wrapper.
 *
 * The note ships inside the build; this hands its parsed blocks to SwiftUI so
 * the phone draws it as page text, with Download, Share and Back.
 */
import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { registerPlugin } from '@capacitor/core'
import handoverNotes from '../docs/handover.md?raw'
import { parseMarkdown } from '../lib/markdownBlocks'
import { isNativeApp } from '../lib/nativePlatform'

const GoodPhone = registerPlugin('GoodPhone')

export default function MobileHandoverNative() {
  const navigate = useNavigate()
  const navigateRef = useRef(navigate)
  useEffect(() => {
    navigateRef.current = navigate
  }, [navigate])

  useEffect(() => {
    if (!isNativeApp()) return undefined
    let alive = true
    let listener = null

    const handleAction = (event) => {
      if (!alive || !event) return
      if (event.type === 'close') navigateRef.current('/dashboard')
    }

    GoodPhone.addListener('handoverAction', handleAction)
      .then((handle) => {
        if (!alive) handle.remove()
        else listener = handle
      })
      .catch(() => {})

    GoodPhone.presentHandover({
      title: 'HANDOVER.MD',
      text: handoverNotes,
      blocks: parseMarkdown(handoverNotes),
    }).catch(() => {})

    return () => {
      alive = false
      if (listener) listener.remove()
      GoodPhone.dismissHandover().catch(() => {})
    }
  }, [])

  return null
}
