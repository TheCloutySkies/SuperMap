/**
 * What the two Batman Mode tours say, and where each step points.
 *
 * Plain data, so the steps can be checked without a browser: every anchor is a
 * `data-tour` attribute a component actually sets, and the test in
 * `scripts/test-tour-steps.mjs` fails when one is renamed. A step whose control
 * is not on screen (another tab, a narrow window) is shown centred instead, so a
 * missing anchor costs the spotlight, never the tour.
 */

export const TOUR_IDS = ['case', 'overview']

/** What the case workbench can open, as its own tab strip names them. */
export const CASE_TABS = ['board', 'map', 'timeline', 'analysis', 'evidence', 'enrich', 'report', 'ai']

/** Every `data-tour` name the Batman Mode components carry. */
export const TOUR_ANCHORS = {
  case: ['case-new', 'case-tabs', 'case-board', 'case-enrich', 'case-report'],
  overview: ['overview-apps', 'overview-search', 'overview-panes', 'overview-lookup'],
}

export function anchorSelector(anchor) {
  return `[data-tour="${anchor}"]`
}

export const CASE_STEPS = [
  {
    id: 'case-new',
    anchor: 'case-new',
    view: 'cases',
    title: 'Name the case',
    text: 'A case is the question you are working. Type a name and press Open, and the picker beside it opens the cases you already have. Everything in Batman Mode can be filed into it with Add to case.',
  },
  {
    id: 'case-views',
    anchor: 'case-tabs',
    view: 'cases',
    tab: 'board',
    title: 'Seven views of one case',
    text: 'Board, Timeline, Analysis, Evidence, Enrichment, Report and ThielBot all read the same case document. Drag a card on the Board and it is saved; re-time an item on the Timeline and the case changes. Nothing is ever copied twice.',
  },
  {
    id: 'case-collect',
    anchor: 'case-board',
    view: 'cases',
    tab: 'board',
    title: 'Collect the evidence',
    text: 'Add an item of any kind with the buttons above the board, or send one in from anywhere else in the app with Add to case. Each item keeps the published source it came from, so a claim can always be traced back.',
  },
  {
    id: 'case-link',
    anchor: 'case-board',
    view: 'cases',
    tab: 'board',
    title: 'Say how two things are linked',
    text: 'Drag from a card\'s right dot to another card\'s left dot. A link has a type and a confidence, and both colour it: green supports, red contradicts, and a low-confidence link is dashed. The contradiction is usually the finding.',
  },
  {
    id: 'case-time',
    anchor: 'case-tabs',
    view: 'cases',
    tab: 'timeline',
    title: 'Put it on a line',
    text: 'Set When on an item and it appears on the Timeline, grouped by kind. Dragging it there re-times it, so the order of events is an edit you can make and check.',
  },
  {
    id: 'case-enrich',
    anchor: 'case-enrich',
    view: 'cases',
    tab: 'enrich',
    title: 'Ask the sources',
    text: 'Queue a domain, IP address, email, username, phone or company. The GitHub Actions worker answers inside five minutes with passive public records only, and importing keeps what is new. Results stay private to your account.',
  },
  {
    id: 'case-report',
    anchor: 'case-report',
    view: 'cases',
    tab: 'report',
    title: 'Write it up and hand it on',
    text: 'The summary, Markdown, GeoJSON, KML and the case JSON download in one click. A read-only link lets somebody else read the case; only you can edit it. Both tours are in the header under How it works.',
  },
]

export const OVERVIEW_STEPS = [
  {
    id: 'overview-apps',
    anchor: 'overview-apps',
    view: 'overview',
    title: 'Five ways in, one page',
    text: 'Investigate is the whole of Batman Mode. People, Geopolitical events, News articles and Web search each open the console on that kind of record, and Open everything shows all of it. The case workbench is on this same page, below.',
  },
  {
    id: 'overview-search',
    anchor: 'overview-search',
    view: 'overview',
    title: 'One field over all of it',
    text: 'Type a name, a place or a phrase and press Search. Nothing is listed until a way in narrows the records or you search, so an empty console means nothing was asked, not that nothing is known. Save keeps a query you will want again.',
  },
  {
    id: 'overview-panes',
    anchor: 'overview-panes',
    view: 'overview',
    title: 'Narrow it, then read one',
    text: 'A way in sets the kind, and the left rail narrows by source, theater, tag, time and confidence. A row opens on the right with the record\'s own properties, the published stories it was read out of, and its sources, including a link to open it on the map when it has coordinates.',
  },
  {
    id: 'overview-lookup',
    anchor: 'overview-lookup',
    view: 'overview',
    title: 'File it, with or without a case',
    text: 'The OpenOSINT lookup runs the same passive worker as a case, for a target that is not in one yet. Add to case on a row files it. A case needs no name to start: add a finding and it is a draft in this browser until you save it to your account.',
  },
]

export function stepsFor(id) {
  if (id === 'case') return CASE_STEPS
  if (id === 'overview') return OVERVIEW_STEPS
  return []
}

/** Both directions of the tour, so no component carries half a conversation. */
export const TOUR_EVENT = 'supermap:batman-tour'
export const CASE_CREATED_EVENT = 'supermap:case-created'
export const CASE_TAB_EVENT = 'supermap:batman-case-tab'

/** Ask the mounted tour to start, from the header or from the Overview. */
export function requestTour(id) {
  if (typeof window === 'undefined' || !TOUR_IDS.includes(id)) return
  window.dispatchEvent(new CustomEvent(TOUR_EVENT, { detail: { id } }))
}
