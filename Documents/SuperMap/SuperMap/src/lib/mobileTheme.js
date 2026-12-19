/**
 * Which face the phone shell draws: the light Windows one or XP charcoal.
 *
 * Dark is the face the phone starts on, so the first load is dark. The choice
 * is per device, like the layout, and the toggle keeps light for whoever wants it.
 */
import { useEffect, useState } from 'react'

const KEY = 'supermap.mobile.theme.v2'
const DEFAULT_THEME = 'dark'

const listeners = new Set()
let pref = read()

function read() {
  if (typeof window === 'undefined') return DEFAULT_THEME
  try {
    const raw = window.localStorage.getItem(KEY)
    if (raw === 'light' || raw === 'dark') return raw
    window.localStorage.setItem(KEY, DEFAULT_THEME)
  } catch { /* private mode */ }
  return DEFAULT_THEME
}

export function getMobileTheme() {
  return pref
}

export function setMobileTheme(next) {
  pref = next === 'dark' ? 'dark' : 'light'
  try {
    window.localStorage.setItem(KEY, pref)
  } catch { /* private mode */ }
  for (const listener of listeners) listener(pref)
}

export function subscribeMobileTheme(listener) {
  // The reader starts from getMobileTheme(); this only hears about changes.
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useMobileTheme() {
  const [value, setValue] = useState(pref)
  useEffect(() => subscribeMobileTheme(setValue), [])
  return value
}
