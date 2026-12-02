/**
 * The person in the case: who the public sources answered for, and the profiles
 * that answer for them, above the plain fields every item has.
 *
 * It reads only what the enrichment worker filed on the node, so a person typed
 * in by hand shows their name and nothing invented around it. The profiles are
 * the case's own links, which is why a person arrives with them.
 */
import { Fragment } from 'react'
import { kindMeta } from './caseModel'

const FACT_LABELS = {
  handle: 'Handle',
  location: 'Location',
  joined: 'Joined',
  repos: 'Public repos',
  followers: 'Followers',
  karma: 'Reddit karma',
  profiles: 'Sources',
}
const FACT_ORDER = ['handle', 'location', 'joined', 'repos', 'followers', 'karma', 'profiles']

function initials(title) {
  const parts = String(title || '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
}

export default function PersonCard({ node, links = [] }) {
  if (!node) return null
  const data = node.data || {}
  const facts = FACT_ORDER.filter((key) => data[key])
  return (
    <section className="batman-person-card" aria-label="Person">
      <div className="batman-person-head">
        <span className="batman-person-avatar" aria-hidden>{initials(node.title)}</span>
        <span className="batman-person-who">
          <strong>{node.title}</strong>
          <em>{data.handle || node.ref?.source || 'Person'}</em>
        </span>
      </div>
      {data.bio ? <p className="batman-person-bio">{data.bio}</p> : null}
      <dl className="batman-person-facts">
        {facts.map((key) => (
          <Fragment key={key}>
            <dt>{FACT_LABELS[key]}</dt>
            <dd>{data[key]}</dd>
          </Fragment>
        ))}
        <dt>Confidence</dt>
        <dd>{Math.round((node.confidence ?? 0) * 100)}%</dd>
      </dl>
      {links.length ? (
        <ul className="batman-person-links">
          {links.slice(0, 8).map((link) => (
            <li key={link.id}>
              <span>{link.ref?.source || kindMeta(link.kind).label}</span>
              <a href={link.ref.url} target="_blank" rel="noopener noreferrer">{link.title}</a>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
