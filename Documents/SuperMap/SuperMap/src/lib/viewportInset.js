/**
 * How much of the phone screen the soft keyboard covers.
 *
 * While a field is focused, this watches visualViewport and writes the
 * keyboard's height as --kb-inset on <html>, so the shell and any open sheet
 * lift clear of it. On blur the inset goes back to 0. Where visualViewport is
 * missing the inset is always 0 and the layout is exactly as it was.
 */
import { useEffect } from 'react'

const INSET = '--kb-inset'
const FIELD = 'input, textarea, select, [contenteditable="true"]'

function viewport() {
  return typeof window === 'undefined' ? null : window.visualViewport || null
}

/** Read the current inset, for callers that only need a one-off value. */
export function keyboardInset() {
  const view = viewport()
  if (!view) return 0
  return Math.max(0, window.innerHeight - view.height - view.offsetTop)
}

/**
 * Keep --kb-inset up to date while a field has focus. `active` lets a screen
 * turn the watcher off entirely.
 */
export function useKeyboardInset(active = true) {
  useEffect(() => {
    const root = document.documentElement
    const view = viewport()
    root.style.setProperty(INSET, '0px')
    if (!active || !view) return undefined

    let watching = false
    const update = () => {
      root.style.setProperty(INSET, `${Math.round(keyboardInset())}px`)
    }
    const clear = () => {
      watching = false
      root.style.setProperty(INSET, '0px')
    }
    const focusIn = (event) => {
      if (!event.target?.matches?.(FIELD) || watching) return
      watching = true
      update()
    }
    const focusOut = () => {
      // A focus move between two fields must not drop the inset in between.
      window.requestAnimationFrame(() => {
        if (!document.activeElement?.matches?.(FIELD)) clear()
      })
    }

    update()
    view.addEventListener('resize', update)
    view.addEventListener('scroll', update)
    document.addEventListener('focusin', focusIn)
    document.addEventListener('focusout', focusOut)
    return () => {
      view.removeEventListener('resize', update)
      view.removeEventListener('scroll', update)
      document.removeEventListener('focusin', focusIn)
      document.removeEventListener('focusout', focusOut)
      clear()
    }
  }, [active])
}
