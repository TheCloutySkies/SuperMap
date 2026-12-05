/**
 * The five ways into Batman Mode.
 *
 * Investigate opens on these cards rather than on a bare search field: a way in
 * says what the console under it reads. Open everything is the saved default,
 * so a visitor who never chooses still reaches the whole console.
 */
import { Globe2, Layers, Newspaper, Search, Users } from 'lucide-react'

const START_CARDS = [
  {
    id: 'people',
    label: 'People',
    icon: <Users size={18} strokeWidth={1.5} />,
    text: 'A name, a handle, an email, a phone or a company: what the public sources answer, and the accounts one person proves to own.',
  },
  {
    id: 'events',
    label: 'Geopolitical events',
    icon: <Globe2 size={18} strokeWidth={1.5} />,
    text: 'Conflict, launches, earthquakes, outages and the signals the published feeds read out of them.',
  },
  {
    id: 'news',
    label: 'News articles',
    icon: <Newspaper size={18} strokeWidth={1.5} />,
    text: 'Articles, X posts and broadcasts, each one carrying the source the claim came from.',
  },
  {
    id: 'web',
    label: 'Web search',
    icon: <Search size={18} strokeWidth={1.5} />,
    text: 'Search the open web, including what has not been indexed yet.',
  },
  {
    id: 'everything',
    label: 'Open everything',
    icon: <Layers size={18} strokeWidth={1.5} />,
    text: 'The whole console: search, situation, the passive lookup and the case workbench on this page.',
  },
]

export default function InvestigateStart({ focus = 'everything', onFocus, recent = [], onQuery }) {
  return (
    <section className="bm-start" data-tour="overview-apps" aria-label="Where to start">
      <h2 className="bm-start-title">Where do you want to start?</h2>
      <div className="bm-start-cards">
        {START_CARDS.map((card) => (
          <button
            key={card.id}
            type="button"
            className={`bm-start-card${focus === card.id ? ' is-on' : ''}`}
            aria-pressed={focus === card.id}
            onClick={() => onFocus?.(card.id)}
          >
            <span className="bm-start-icon" aria-hidden>{card.icon}</span>
            <strong>{card.label}</strong>
            <span className="bm-start-text">{card.text}</span>
          </button>
        ))}
      </div>
      <div className="bm-start-chips">
        <span className="bm-start-chips-label">Recent</span>
        {recent.length ? recent.map((entry) => (
          <button type="button" key={entry} onClick={() => onQuery?.(entry)}>{entry}</button>
        )) : <em className="bm-start-hint">Nothing searched yet. A name, a handle or a place is enough.</em>}
      </div>
    </section>
  )
}
