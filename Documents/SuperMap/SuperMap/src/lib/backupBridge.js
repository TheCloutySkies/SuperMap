/**
 * The web app's local keys for the phone backup file.
 *
 * The native Settings screen writes one JSON file with the phone layout, the
 * ThielBot history and these keys. Restoring writes them back and announces
 * the change so the phone screens read the restored data again.
 */
import { setMobileTheme } from './mobileTheme.js'

const PREFIXES = ['supermap', 'goodpalantir']
const EXCLUDED = [
  /^supermap\.batman\.cases/,
  /^supermap\.batman\.trash/,
  /^supermap\.batman\.draft/,
]

function allowedKey(key) {
  if (typeof key !== 'string' || !key) return false
  if (EXCLUDED.some((pattern) => pattern.test(key))) return false
  return PREFIXES.some((prefix) => (
    key === prefix
    || key.startsWith(`${prefix}.`)
    || key.startsWith(`${prefix}_`)
    || key.startsWith(`${prefix}:`)
  ))
}

export function exportLocal() {
  const out = {}
  try {
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index)
      if (!key || !allowedKey(key)) continue
      const value = window.localStorage.getItem(key)
      if (typeof value === 'string') out[key] = value
    }
  } catch { /* private mode */ }
  return out
}

export function importLocal(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return 0
  let written = 0
  try {
    for (const [key, value] of Object.entries(snapshot)) {
      if (!allowedKey(key) || typeof value !== 'string') continue
      window.localStorage.setItem(key, value)
      written += 1
    }
  } catch { /* private mode */ }
  const theme = snapshot['supermap.mobile.theme.v2']
  if (theme === 'light' || theme === 'dark') setMobileTheme(theme)
  try {
    window.dispatchEvent(new CustomEvent('supermap:backup-restored'))
  } catch { /* ignore */ }
  return written
}

export function installBackupBridge() {
  if (typeof window === 'undefined') return
  window.GoodBackup = { exportLocal, importLocal }
}
