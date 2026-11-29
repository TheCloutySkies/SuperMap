/**
 * A phone's Back button closes an open sheet before it leaves the page.
 *
 * Opening a sheet pushes one history entry. Back (or Android's system back)
 * fires popstate and closes the sheet; every other close route pops that same
 * entry, guarded so a double pop cannot walk out of the app. On a desktop this
 * does nothing, so the XP dialogs keep their Escape-only behaviour.
 */
import { useCallback, useEffect, useRef } from 'react'
import { isPhoneDevice } from './layoutPref'

const STATE = 'supermap-sheet'

export function useSheetBack(open, onClose) {
  const closeRef = useRef(onClose)
  const openRef = useRef(false)
  const depthRef = useRef(0)

  // The callback can change every render; keep the newest one for popstate.
  useEffect(() => {
    closeRef.current = onClose
  }, [onClose])

  // Close from a button or backdrop: pop our entry, then close the sheet.
  const close = useCallback(() => {
    if (openRef.current && depthRef.current > 0) {
      depthRef.current -= 1
      window.history.back()
    }
    openRef.current = false
    closeRef.current?.()
  }, [])

  // Dismiss for navigation: close the sheet but leave its history entry, so a
  // queued popstate cannot undo the navigate() this click is about to make.
  const dismiss = useCallback(() => {
    openRef.current = false
    closeRef.current?.()
  }, [])

  useEffect(() => {
    if (!isPhoneDevice()) return undefined
    if (open && !openRef.current) {
      openRef.current = true
      depthRef.current += 1
      window.history.pushState({ [STATE]: depthRef.current }, '')
    } else if (!open && openRef.current) {
      openRef.current = false
    }

    const onPop = () => {
      if (!openRef.current) return
      openRef.current = false
      if (depthRef.current > 0) depthRef.current -= 1
      closeRef.current?.()
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [open])

  return { close, dismiss }
}
