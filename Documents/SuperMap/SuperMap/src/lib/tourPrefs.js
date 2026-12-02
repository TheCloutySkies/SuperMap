/**
 * Where a Batman Mode tour remembers that it has been seen.
 *
 * Device-level, like the welcome and layout preferences: a tour is about this
 * screen once, not about the account. A storage that cannot remember (private
 * mode, no storage at all) reports every tour as seen, so the tour is not shown
 * again on every reload.
 */
const PREFIX = 'supermap.batman.tour.'

export const TOUR_KEYS = ['case', 'overview']

function key(id) {
  return `${PREFIX}${id}.v1`
}

function store() {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage || null
  } catch {
    return null
  }
}

export function seenTour(id) {
  const storage = store()
  if (!storage) return true
  try {
    return storage.getItem(key(id)) === 'seen'
  } catch {
    return true
  }
}

export function rememberTour(id) {
  const storage = store()
  if (!storage) return
  try {
    storage.setItem(key(id), 'seen')
  } catch { /* private mode */ }
}

/** Forget both tours, so the next first case shows the case tour again. */
export function resetTours() {
  const storage = store()
  if (!storage) return
  for (const id of TOUR_KEYS) {
    try {
      storage.removeItem(key(id))
    } catch { /* private mode */ }
  }
}
