/**
 * The way into Batman Mode this browser last chose.
 *
 * Investigate is a page of components, so its shared state lives here: a
 * component file exports components only, the way `caseStore` and `tourSteps`
 * keep theirs out of the components that read them.
 */

const FOCUS_KEY = 'supermap.batman.investigate.focus.v1'

export const FOCUS_IDS = ['people', 'events', 'news', 'web', 'everything']

/**
 * The kinds of record each way in is made of. The desktop and the phone read
 * the same map, so a way in narrows to the same records on both.
 */
const FOCUS_KINDS = {
  people: ['person', 'org'],
  events: ['event', 'signal'],
  news: ['article', 'xpost'],
}

/** The kinds a way in reads; empty means every kind, as "open everything". */
export function focusKinds(focus) {
  return FOCUS_KINDS[focus] || []
}

/** The way in this browser last chose, or everything when it never chose. */
export function readFocus() {
  try {
    const saved = localStorage.getItem(FOCUS_KEY)
    return FOCUS_IDS.includes(saved) ? saved : 'everything'
  } catch {
    return 'everything'
  }
}

export function writeFocus(focus) {
  try {
    localStorage.setItem(FOCUS_KEY, FOCUS_IDS.includes(focus) ? focus : 'everything')
  } catch { /* private mode */ }
}
