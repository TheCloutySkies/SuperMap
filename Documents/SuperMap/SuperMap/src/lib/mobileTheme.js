/**
 * Which face the phone shell draws: the light Windows one or XP charcoal.
 *
 * The first read takes the phone's own setting once and writes it, so a later
 * system change does not move it. The choice is per device, like the layout.
 */
import { useEffect, useState } from 'react'

const KEY = 'supermap.mobile.theme.v1'
const DARK_QUERY = '(prefers-color-scheme: dark)'

const listeners = new Set()
let pref = read()

function systemTheme() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'light'
  return window.matchMedia(DARK_QUERY).matches ? 'dark' : 'light'
}

function read() {
  if (typeof window === 'undefined') return 'light'
  try {
    const raw = window.localStorage.getItem(KEY)
    if (raw === 'light' || raw === 'dark') return raw
  } catch {
    return systemTheme()
  }
  const seeded = systemTheme()
  try {
    window.localStorage.setItem(KEY, seeded)
  } catch { /* private mode */ }
  return seeded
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
