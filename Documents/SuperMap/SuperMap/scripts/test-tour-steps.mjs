#!/usr/bin/env node
/**
 * The two tours must point at controls that exist and say something at each step.
 *
 *   node scripts/test-tour-steps.mjs
 *
 * A step's anchor is a `data-tour` attribute a component really sets, so a
 * renamed component would otherwise cost a silent spotlight with nothing failing.
 * Every declared anchor must still be used, every step's tab must be one the
 * workbench has, and a device with no storage must never repeat a tour.
 */
import {
  CASE_TABS,
  CASE_STEPS,
  OVERVIEW_STEPS,
  TOUR_ANCHORS,
  TOUR_IDS,
  stepsFor,
} from '../src/features/batman/tourSteps.js'
import { rememberTour, resetTours, seenTour } from '../src/lib/tourPrefs.js'

let failures = 0
function check(label, condition, detail = '') {
  if (condition) {
    console.log(`  ok   ${label}`)
    return
  }
  failures += 1
  console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`)
}

// The case tour is shown in the workbench, whose tab is `cases`; the Overview's
// is the Overview itself.
const TOURS = {
  case: { view: 'cases', steps: CASE_STEPS },
  overview: { view: 'overview', steps: OVERVIEW_STEPS },
}

for (const [name, tour] of Object.entries(TOURS)) {
  const { steps } = tour
  console.log(`\n1. the ${name} tour`)
  const ids = steps.map((step) => step.id)
  check('every step has its own id', new Set(ids).size === ids.length, ids.join(','))
  for (const step of steps) {
    check(`${step.id}: says a title and a line of text`, Boolean(step.title && step.text), step.title || step.id)
    check(`${step.id}: points at a control the components carry`, TOUR_ANCHORS[name].includes(step.anchor), step.anchor)
    check(`${step.id}: belongs to its own view`, step.view === tour.view, step.view)
    if (step.tab) {
      check(`${step.id}: asks for a tab the workbench has`, CASE_TABS.includes(step.tab), step.tab)
    }
  }
  const used = new Set(steps.map((step) => step.anchor))
  for (const anchor of TOUR_ANCHORS[name]) {
    check(`${anchor}: a step still spotlights it`, used.has(anchor), anchor)
  }
  check('stepsFor hands back the steps', stepsFor(name) === steps, name)
}

console.log('\n2. the rest of the contract')
check('no step is written for a tour that does not exist',
  stepsFor('board').length === 0 && stepsFor(null).length === 0)
check('both tours are named once', TOUR_IDS.length === 2, TOUR_IDS.join(','))
check('every tour has steps', TOUR_IDS.every((id) => stepsFor(id).length > 0))

console.log('\n3. a device that cannot remember')
delete globalThis.window
check('a tour reports itself seen rather than repeating', seenTour('case') === true)
check('remembering does not throw', (() => { rememberTour('case'); return true })())

console.log('\n4. storage that works')
const memory = new Map()
globalThis.window = {
  localStorage: {
    getItem: (key) => (memory.has(key) ? memory.get(key) : null),
    setItem: (key, value) => { memory.set(key, String(value)) },
    removeItem: (key) => { memory.delete(key) },
  },
}
resetTours()
check('a fresh device has seen nothing', seenTour('case') === false && seenTour('overview') === false)
rememberTour('case')
check('the case tour is remembered', seenTour('case') === true)
check('the Overview tour is still unseen', seenTour('overview') === false)
rememberTour('overview')
check('both are remembered', seenTour('case') === true && seenTour('overview') === true)
resetTours()
check('resetting forgets both', seenTour('case') === false && seenTour('overview') === false)
delete globalThis.window

console.log(`\n${failures === 0 ? 'PASS' : `FAIL (${failures})`}`)
process.exit(failures === 0 ? 0 : 1)
