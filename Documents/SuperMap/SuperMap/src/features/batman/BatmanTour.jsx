/**
 * The two Batman Mode tours: a spotlight on a real control, and one card.
 *
 * The case tour starts by itself the first time a case exists, from either door
 * that makes one; the Overview tour is only ever asked for, from the case tour's
 * last step or the How it works button. Both can be re-run from that button, so
 * a tour is never a one-shot the user has already lost.
 *
 * A step whose control is missing (another tab, a narrow window) is shown
 * centred, and the case tour moves the workbench to the tab a step is about.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSuperMapAccount } from '../accounts/SuperMapAccounts'
import { subscribeCases } from './caseStore'
import {
  CASE_CREATED_EVENT,
  CASE_TAB_EVENT,
  TOUR_EVENT,
  TOUR_IDS,
  anchorSelector,
  requestTour,
  stepsFor,
} from './tourSteps'
import { rememberTour, seenTour } from '../../lib/tourPrefs'
import './BatmanTour.css'

const CARD_WIDTH = 360
const CARD_HEIGHT = 232
const COMPACT_WIDTH = 900
const HOLE_PAD = 6
const EMPTY = { box: null, card: null, compact: false }

function prefersReducedMotion() {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

function onScreen(anchor) {
  if (typeof document === 'undefined') return null
  const node = document.querySelector(anchorSelector(anchor))
  if (!node) return null
  const rect = node.getBoundingClientRect()
  if (!rect.width && !rect.height) return null
  return { node, rect }
}

export default function BatmanTour({ view, onShowOverview }) {
  const { user } = useSuperMapAccount()
  const ownerUid = user?.uid || 'local'
  const [tour, setTour] = useState(null)
  const [index, setIndex] = useState(0)
  const [layout, setLayout] = useState(EMPTY)
  const cardRef = useRef(null)
  // A tour starts once per mount: a snapshot arriving must not reset it to the
  // first step while somebody is reading the third.
  const started = useRef(new Set())

  const steps = useMemo(() => stepsFor(tour), [tour])
  const step = steps[index] || null
  const last = steps.length > 0 && index === steps.length - 1

  const start = useCallback((id) => {
    if (!TOUR_IDS.includes(id) || !stepsFor(id).length) return
    started.current.add(id)
    // The card is placed by the effect below once the first control is measured;
    // until then it must not stand where the last tour left it.
    setLayout(EMPTY)
    setIndex(0)
    setTour(id)
  }, [])

  const close = useCallback(() => {
    if (step?.view === 'cases') {
      window.dispatchEvent(new CustomEvent(CASE_TAB_EVENT, { detail: { tab: 'board' } }))
    }
    rememberTour(tour)
    setTour(null)
    setLayout(EMPTY)
  }, [tour, step])

  // The header and the Overview ask for a tour by event, so neither has to own
  // the steps and the case workspace has to know nothing about them.
  useEffect(() => {
    const onAsk = (event) => {
      const id = event.detail?.id
      if (TOUR_IDS.includes(id)) start(id)
    }
    window.addEventListener(TOUR_EVENT, onAsk)
    return () => window.removeEventListener(TOUR_EVENT, onAsk)
  }, [start])

  // The first case ever: the moment it exists, not on the next reload. Both
  // doors that make one dispatch the same event.
  useEffect(() => {
    if (view !== 'cases' || seenTour('case') || started.current.has('case')) return undefined
    const maybe = () => {
      if (seenTour('case') || started.current.has('case')) return
      start('case')
    }
    const stop = subscribeCases(ownerUid, (rows) => {
      if (Array.isArray(rows) && rows.length) maybe()
    })
    window.addEventListener(CASE_CREATED_EVENT, maybe)
    return () => {
      stop()
      window.removeEventListener(CASE_CREATED_EVENT, maybe)
    }
  }, [ownerUid, view, start])

  // A step about another view moves the workbench there, so the spotlight has
  // something to fall on rather than the card standing alone in the middle.
  useEffect(() => {
    if (tour !== 'case' || !step?.tab) return
    window.dispatchEvent(new CustomEvent(CASE_TAB_EVENT, { detail: { tab: step.tab } }))
  }, [tour, step])

  // Measure the control, then place the card beside it: under it when there is
  // room, over it otherwise, and centred on a narrow window or with no anchor.
  useEffect(() => {
    if (!tour || !step) return undefined
    const find = () => onScreen(step.anchor)
    const first = find()
    if (first?.node.scrollIntoView) {
      first.node.scrollIntoView({
        block: 'center',
        inline: 'nearest',
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      })
    }
    let frame = 0
    let timer = 0
    const place = () => {
      const compact = window.innerWidth < COMPACT_WIDTH
      const found = compact ? null : find()
      if (!found) {
        setLayout(compact ? { ...EMPTY, compact: true } : EMPTY)
        return
      }
      const { rect } = found
      const box = {
        left: rect.left - HOLE_PAD,
        top: rect.top - HOLE_PAD,
        width: rect.width + HOLE_PAD * 2,
        height: rect.height + HOLE_PAD * 2,
      }
      const width = Math.min(CARD_WIDTH, window.innerWidth - 24)
      const left = Math.max(12, Math.min(box.left, window.innerWidth - width - 12))
      const fitsBelow = box.top + box.height + CARD_HEIGHT + 16 < window.innerHeight
      const top = fitsBelow
        ? box.top + box.height + 12
        : Math.max(12, Math.min(box.top - CARD_HEIGHT - 12, window.innerHeight - CARD_HEIGHT - 12))
      setLayout({ box, card: { left, top, width }, compact: false })
    }
    place()
    // The scroll above is smooth, so the rect is true a moment later, not now.
    timer = window.setTimeout(place, 280)
    const onMove = () => {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(place)
    }
    window.addEventListener('resize', onMove)
    window.addEventListener('scroll', onMove, true)
    return () => {
      window.clearTimeout(timer)
      window.cancelAnimationFrame(frame)
      window.removeEventListener('resize', onMove)
      window.removeEventListener('scroll', onMove, true)
    }
  }, [tour, step])

  useEffect(() => {
    if (tour) cardRef.current?.focus()
  }, [tour])

  useEffect(() => {
    if (!tour) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') close()
      if (event.key === 'ArrowRight') setIndex((at) => Math.min(at + 1, steps.length - 1))
      if (event.key === 'ArrowLeft') setIndex((at) => Math.max(at - 1, 0))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tour, close, steps.length])

  if (!tour || !step) return null

  const hole = layout.box
  return (
    <div className="bm-tour" data-compact={layout.compact ? 'true' : 'false'}>
      {hole ? (
        <div
          className="bm-tour-hole"
          style={{ left: hole.left, top: hole.top, width: hole.width, height: hole.height }}
          aria-hidden="true"
        />
      ) : (
        <div className="bm-tour-dim" aria-hidden="true" />
      )}

      <section
        className="bm-tour-card"
        ref={cardRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={tour === 'case' ? 'First case tour' : 'Overview tour'}
        style={layout.card || undefined}
      >
        <p className="bm-tour-step">
          Step {index + 1} of {steps.length} · {tour === 'case' ? 'a case' : 'the Overview'}
        </p>
        <h2 className="bm-tour-title">{step.title}</h2>
        <p className="bm-tour-text" aria-live="polite">{step.text}</p>
        <div className="bm-tour-actions">
          <button type="button" className="batman-btn batman-btn-ghost bm-tour-skip" onClick={close}>
            Skip
          </button>
          <button
            type="button"
            className="batman-btn batman-btn-ghost"
            onClick={() => setIndex((at) => Math.max(at - 1, 0))}
            disabled={index === 0}
          >
            Back
          </button>
          {last && tour === 'case' && onShowOverview ? (
            <button
              type="button"
              className="batman-btn batman-btn-ghost"
              onClick={() => {
                rememberTour('case')
                setTour(null)
                setLayout(EMPTY)
                onShowOverview()
                requestTour('overview')
              }}
            >
              Overview tour
            </button>
          ) : null}
          <button
            type="button"
            className="batman-btn"
            onClick={() => (last ? close() : setIndex((at) => at + 1))}
          >
            {last ? 'Done' : 'Next'}
          </button>
        </div>
      </section>
    </div>
  )
}
