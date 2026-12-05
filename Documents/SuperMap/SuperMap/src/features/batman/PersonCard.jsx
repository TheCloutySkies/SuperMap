/**
 * The person in the case: who the public sources answered for, the profiles
 * that answer for them, and the dossier "Read this person" returns.
 *
 * It reads only what the enrichment worker filed on the node, so a person typed
 * in by hand shows their name and nothing invented around it. The dossier keeps
 * the same rule one step further: the model is sent only these fields.
 *
 * The answer is kept beside the id it was read for rather than reset in an
 * effect: another item in the case is another person, and the old dossier simply
 * stops matching.
 */
import { Fragment, useState } from 'react'
import { kindMeta } from './caseModel'
import { readPerson } from './personDossier'

const FACT_LABELS = {
  handle: 'Handle',
  location: 'Location',
  joined: 'Joined',
  repos: 'Public repos',
  followers: 'Followers',
  karma: 'Reddit karma',
  profiles: 'Sources',
  sites: 'Sites',
}
const FACT_ORDER = ['handle', 'location', 'joined', 'repos', 'followers', 'karma', 'profiles', 'sites']
const SOURCE_LABELS = { model: 'Model', facts: 'Filed record' }
const NO_READ = { nodeId: '', dossier: null, error: '', busy: false }

function initials(title) {
  const parts = String(title || '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
}

export default function PersonCard({ node, links = [] }) {
  const [read, setRead] = useState(NO_READ)
  const nodeId = node?.id || ''
  const current = read.nodeId === nodeId ? read : NO_READ

  if (!node) return null
  const data = node.data || {}
  const facts = FACT_ORDER.filter((key) => data[key])
  const dossier = current.dossier
  const error = current.error
  const busy = current.busy

  async function onRead() {
    if (busy) return
    setRead({ nodeId, dossier, error: '', busy: true })
    try {
      const answer = await readPerson(node, links)
      setRead({
        nodeId,
        dossier: answer || null,
        error: answer ? '' : 'This person has no name to read.',
        busy: false,
      })
    } catch (failure) {
      setRead({ nodeId, dossier, error: failure.message || 'Could not read this person.', busy: false })
    }
  }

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
      {dossier ? (
        <section className="batman-person-dossier" aria-label="Dossier">
          <p>{dossier.narrative}</p>
          {dossier.gaps.length ? (
            <ul className="batman-person-gaps">
              {dossier.gaps.map((gap) => <li key={gap}>{gap}</li>)}
            </ul>
          ) : null}
          <p className="batman-person-source">
            {SOURCE_LABELS[dossier.source] || 'Filed record'} · {Math.round((dossier.confidence ?? 0) * 100)}% confidence
          </p>
        </section>
      ) : null}
      <div className="batman-person-read">
        <button type="button" className="batman-btn" onClick={onRead} disabled={busy}>
          {busy ? 'Reading…' : dossier ? 'Read again' : 'Read this person'}
        </button>
        {error ? <span className="batman-error">{error}</span> : null}
      </div>
    </section>
  )
}
