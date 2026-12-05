/**
 * Investigate on a phone. It opens on the five ways in, then a search field,
 * object-type chips and readable result cards — not the desktop's three-pane
 * table squeezed down. The open-web panel replaces the list while "Web search"
 * is chosen, so the screen has one job at a time. Same discovery store, the
 * same focus (shared with the desktop) and the same case actions.
 */
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  OBJECT_KINDS, facetCounts, getDiscoveryIndex, readLocalVault,
  searchIndex, setDiscoveryVault, sourceMentions, startDiscoverySources, subscribePins,
  theaterFromLabel, theaterLabel,
} from '../features/batman/overview/discoveryIndex'
import { focusKinds, readFocus, writeFocus } from '../features/batman/overview/investigateFocus'
import InvestigateStart from '../features/batman/overview/InvestigateStart'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import { requestAddToCase } from '../features/batman/caseStore'
import { useSheetBack } from '../lib/sheetBack'
import MobileTourSheet from './MobileTourSheet'
import MobileWebSearch from './MobileWebSearch'

const PAGE = 30

function when(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return ''
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

export default function MobileOverview() {
  const navigate = useNavigate()
  const { user, vault } = useSuperMapAccount()
  const [focus, setFocus] = useState(readFocus)
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('')
  const [source, setSource] = useState('')
  const [version, setVersion] = useState(0)
  const [selected, setSelected] = useState(null)
  const [limit, setLimit] = useState(PAGE)
  const [tourOpen, setTourOpen] = useState(false)
  // The hook hands back both doors; a tap needs the one that closes.
  const { close: closeDetail } = useSheetBack(Boolean(selected), () => setSelected(null))

  useEffect(() => {
    setDiscoveryVault(vault || readLocalVault(), user?.uid || null)
    const bump = () => setVersion((n) => n + 1)
    const stopSources = startDiscoverySources()
    const stopPins = subscribePins(bump)
    const timer = setTimeout(bump, 0)
    window.addEventListener('supermap:discovery-changed', bump)
    return () => {
      stopSources(); stopPins(); clearTimeout(timer)
      window.removeEventListener('supermap:discovery-changed', bump)
    }
  }, [vault, user?.uid])

  const index = useMemo(
    () => getDiscoveryIndex({ userUid: user?.uid || null, force: version > 0 }),
    [user?.uid, version],
  )

  const kindCounts = useMemo(() => Object.fromEntries(
    OBJECT_KINDS.map((entry) => [entry.id, index.records.filter((row) => row.kind === entry.id).length]),
  ), [index])
  // The published records the open object was read out of, newest first.
  const mentions = useMemo(
    () => (selected ? sourceMentions(index, selected, 5) : []),
    [index, selected],
  )
  const sources = useMemo(
    () => facetCounts(index.records, 'source').slice(0, 8).map((entry) => ({
      ...entry,
      short: String(entry.value || '').replace(/^extracted from /, '').slice(0, 22),
    })),
    [index],
  )

  const rows = useMemo(() => {
    let list = query.trim() ? searchIndex(index, query) : index.records.slice()
    // A way in is the first narrow; the chips narrow inside it.
    const wanted = focusKinds(focus)
    if (wanted.length) list = list.filter((row) => wanted.includes(row.kind))
    if (kind) list = list.filter((row) => row.kind === kind)
    if (source) list = list.filter((row) => row.source === source)
    // Entity extraction produces "Ukraine", "Ukraine:", "Ukraine," — collapse
    // punctuation-only variants so a phone list reads as distinct records.
    const seen = new Set()
    list = list.filter((row) => {
      const key = `${row.kind}:${row.title.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '').toLowerCase()}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    return list.sort((a, b) => (b.t || 0) - (a.t || 0))
  }, [index, query, kind, source, focus])

  const focused = focusKinds(focus)
  // Everything a way in narrows to, so the "All" chip counts the same scope.
  const shown = focused.length
    ? index.records.filter((row) => focused.includes(row.kind)).length
    : index.records.length
  const active = Boolean(query.trim() || kind || source || focused.length)
  const reset = () => {
    setQuery(''); setKind(''); setSource('')
    setFocus('everything'); writeFocus('everything')
    setLimit(PAGE)
  }
  // Choosing a way in replaces the one before it rather than stacking on it.
  const chooseFocus = (next) => {
    setFocus(next); writeFocus(next)
    setKind('')
    setLimit(PAGE)
  }

  return (
    <div className="mob-batman">
      <div className="mob-start">
        <InvestigateStart focus={focus} onFocus={chooseFocus} />
      </div>

      {focus === 'web' ? null : (
        <form className="mob-batman-search" onSubmit={(event) => event.preventDefault()} role="search">
          <input
            type="search"
            value={query}
            onChange={(event) => { setQuery(event.target.value); setLimit(PAGE) }}
            placeholder="Search people, places, stories…"
            aria-label="Search indexed records"
          />
          {active ? <button type="button" className="mob-batman-clear" onClick={reset}>Clear</button> : null}
        </form>
      )}

      <button type="button" className="mob-row mob-row--quiet" onClick={() => setTourOpen(true)}>
        How it works
      </button>

      {focus === 'web' ? <MobileWebSearch seed={query} /> : (
        <>
          <div className="mob-chips" role="group" aria-label="Object types">
            <button
              type="button"
              className={`mob-chip${!kind ? ' is-on' : ''}`}
              aria-pressed={!kind}
              onClick={() => { setKind(''); setLimit(PAGE) }}
            >
              All {shown}
            </button>
            {OBJECT_KINDS
              .filter((entry) => kindCounts[entry.id] > 0 && (!focused.length || focused.includes(entry.id)))
              .map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className={`mob-chip${kind === entry.id ? ' is-on' : ''}`}
                  aria-pressed={kind === entry.id}
                  onClick={() => { setKind(kind === entry.id ? '' : entry.id); setLimit(PAGE) }}
                >
                  {entry.label} {kindCounts[entry.id]}
                </button>
              ))}
          </div>

          {sources.length ? (
            <div className="mob-chips" role="group" aria-label="Sources">
              <button
                type="button"
                className={`mob-chip${!source ? ' is-on' : ''}`}
                aria-pressed={!source}
                onClick={() => { setSource(''); setLimit(PAGE) }}
              >
                Every source
              </button>
              {sources.map((entry) => (
                <button
                  key={entry.value}
                  type="button"
                  className={`mob-chip${source === entry.value ? ' is-on' : ''}`}
                  aria-pressed={source === entry.value}
                  onClick={() => { setSource(source === entry.value ? '' : entry.value); setLimit(PAGE) }}
                >
                  {entry.short} {entry.count}
                </button>
              ))}
            </div>
          ) : null}

          {!active ? (
            <section className="mob-card">
              <p className="mob-card-kicker">Everything is on</p>
              <p className="mob-card-text">
                {index.records.length} objects are indexed from published sources, your saved items and your cases.
                Pick a way in above to narrow them, or search a name or a place.
              </p>
            </section>
          ) : rows.length === 0 ? (
            <section className="mob-card">
              <p className="mob-card-text">No records match. Try another search or clear the filters.</p>
            </section>
          ) : (
            <ul className="mob-batman-results">
              {rows.slice(0, limit).map((row) => (
                <li key={row.id}>
                  <button type="button" className="mob-batman-row" onClick={() => setSelected(row)}>
                    <span className="mob-batman-kind">{OBJECT_KINDS.find((entry) => entry.id === row.kind)?.label || row.kind}</span>
                    <span className="mob-batman-title">{row.title}</span>
                    {row.summary ? <span className="mob-batman-summary">{row.summary}</span> : null}
                    <span className="mob-batman-meta">
                      {[row.source, theaterLabel(row.theater), when(row.t)].filter(Boolean).join(' · ')}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {active && rows.length > limit ? (
            <button type="button" className="mob-row mob-row--quiet" onClick={() => setLimit((n) => n + PAGE)}>
              Show {Math.min(PAGE, rows.length - limit)} more · {rows.length - limit} left
            </button>
          ) : null}
        </>
      )}

      {selected ? (
        <div className="mob-sheet-backdrop" role="presentation" onClick={closeDetail}>
          <div className="mob-sheet mob-batman-detail" role="dialog" aria-label={selected.title} onClick={(event) => event.stopPropagation()}>
            <p className="mob-sheet-title">{selected.title}</p>
            <p className="mob-card-kicker">{OBJECT_KINDS.find((entry) => entry.id === selected.kind)?.label || selected.kind}</p>
            {selected.summary ? <p className="mob-card-text">{selected.summary}</p> : null}
            <p className="mob-card-meta">
              {[selected.source, theaterLabel(selected.theater), when(selected.t), `${Math.round(selected.confidence * 100)}% confidence`]
                .filter(Boolean).join(' · ')}
            </p>
            {selected.url ? (
              <a className="mob-row" href={selected.url} target="_blank" rel="noopener noreferrer">Open original</a>
            ) : null}
            {selected.lat != null && selected.lon != null ? (
              <button
                type="button"
                className="mob-row"
                onClick={() => {
                  // The record opens where it is read: on the map under its pin.
                  window.dispatchEvent(new CustomEvent('supermap:show-place', {
                    detail: { lat: selected.lat, lon: selected.lon, title: selected.title },
                  }))
                  closeDetail()
                  navigate('/maps/osint')
                }}
              >
                Show on map
              </button>
            ) : null}
            <div className="mob-batman-origin">
              <p className="mob-card-kicker">Where this came from</p>
              <p className="mob-card-meta">
                {selected.theaterFrom === 'none'
                  ? (selected.lat != null
                    ? 'Global — its coordinates fall outside every theater box.'
                    : 'No location was published with this record, so it sits in Global.')
                  : `${theaterLabel(selected.theater)} — from ${theaterFromLabel(selected.theaterFrom)}${selected.theaterBecause ? ` (${selected.theaterBecause})` : ''}.`}
              </p>
              {selected.aliases?.length ? (
                <p className="mob-card-meta">Also written {selected.aliases.join(', ')}</p>
              ) : null}
              {mentions.length ? (
                <>
                  <p className="mob-card-meta">Read out of these published records</p>
                  {mentions.map((row) => (
                    <button
                      key={row.id} type="button" className="mob-batman-mention"
                      onClick={() => setSelected(row)}
                    >
                      <span className="mob-row-title">{row.title}</span>
                      <span className="mob-row-meta">{row.source}</span>
                    </button>
                  ))}
                </>
              ) : null}
            </div>
            <button
              type="button"
              className="mob-row"
              onClick={() => {
                requestAddToCase({
                  title: selected.title, summary: selected.summary, type: selected.kind,
                  source: selected.source, url: selected.url, id: selected.sourceId || selected.id,
                  // Two copies of one record are one node, not two.
                  canonicalKey: selected.canonicalKey || selected.id,
                  tags: selected.tags, timestampMs: selected.t, lat: selected.lat, lon: selected.lon,
                })
                closeDetail()
              }}
            >
              Add to case
            </button>
            <button type="button" className="mob-row mob-row--quiet" onClick={closeDetail}>Close</button>
          </div>
        </div>
      ) : null}

      {tourOpen ? <MobileTourSheet tour="overview" onClose={() => setTourOpen(false)} /> : null}
    </div>
  )
}
