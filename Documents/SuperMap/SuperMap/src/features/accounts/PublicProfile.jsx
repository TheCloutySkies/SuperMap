import { useEffect, useState } from 'react'
import { personHandle, personNumber, personTitle } from './accountIdentity'
import { presenceLabel, presenceValue } from './messageBits'
import { loadUserProfile, subscribeProfilePosts } from './socialData'
import { palsOf, privacyOf, requestPal, subscribePals, subscribeSentRequests } from './pals'
import { useSuperMapAccount } from './SuperMapAccounts'

function PresenceDot({ presence }) {
  const label = presenceLabel(presence)
  return <span className={`sm-presence sm-presence--${presenceValue(presence)}`} title={label} aria-label={label} />
}

export default function PublicProfile({ seed, onClose }) {
  const { user: viewer, showToast } = useSuperMapAccount()
  const [profile, setProfile] = useState(seed)
  const [seenUid, setSeenUid] = useState(seed?.uid)
  const [posts, setPosts] = useState([])
  const [sent, setSent] = useState([])
  const [asked, setAsked] = useState(false)
  const [palRows, setPalRows] = useState([])
  const [busy, setBusy] = useState(false)

  // Opening another person reuses this dialog, so a new account resets it while
  // it renders rather than through an effect.
  if (seenUid !== seed?.uid) {
    setSeenUid(seed?.uid)
    setProfile(seed)
    setAsked(false)
  }

  useEffect(() => {
    let stop = false
    loadUserProfile(seed.uid).then((row) => {
      if (!stop && row) setProfile((current) => ({ ...current, ...row, uid: seed.uid }))
    })
    return () => { stop = true }
  }, [seed])

  const privacy = privacyOf(profile)
  const pals = palsOf(profile)
  const palKey = pals.join(',')
  const isSelf = Boolean(profile?.isSelf) || (Boolean(viewer?.uid) && profile?.uid === viewer.uid)
  const isPal = Boolean(viewer?.uid) && pals.includes(viewer.uid)
  // A private profile shows its name and nothing else to people outside it.
  const locked = privacy.visibility === 'private' && !isSelf && !isPal
  const palListOpen = isSelf || privacy.showPals === 'everyone' || (privacy.showPals === 'pals' && isPal)
  const pending = asked || sent.some((row) => row.toUid === profile?.uid)

  // A locked profile is not read at all: its posts never reach this client
  // unless the viewer is the owner or a pal.
  useEffect(() => {
    if (locked) return undefined
    return subscribeProfilePosts(seed.uid, setPosts)
  }, [seed.uid, locked])

  useEffect(() => subscribeSentRequests(viewer?.uid, setSent), [viewer?.uid])

  useEffect(() => {
    if (!palListOpen || !palKey) return undefined
    return subscribePals(palKey.split(','), setPalRows)
  }, [palKey, palListOpen])

  useEffect(() => {
    function onKey(event) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const thoughts = posts.filter((post) => post.type === 'thought' && post.parentId)
  const visible = posts.filter((post) => !post.parentId)
  const tagline = String(profile?.bulletinTagline || '').trim()

  async function addPal() {
    if (!viewer?.uid) {
      showToast({ tone: 'info', message: 'Sign in to add a pal' })
      return
    }
    if (viewer.anonymous) {
      showToast({ tone: 'info', message: 'Sign in with an email to add a pal' })
      return
    }
    setBusy(true)
    const result = await requestPal(viewer.uid, profile.uid)
    setBusy(false)
    if (!result.ok) {
      showToast({ tone: 'danger', message: result.error || 'Could not send the request' })
      return
    }
    setAsked(true)
    showToast({ tone: 'success', message: 'Pal request sent' })
  }

  return (
    <div className="sm-public-scrim" role="presentation" onClick={onClose}>
      <section
        className="sm-public"
        role="dialog"
        aria-modal="true"
        aria-label={`${personTitle(profile)} profile`}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="sm-public-cover" aria-hidden="true" />
        <header className="sm-public-head">
          <span className="sm-public-avatar" aria-hidden="true">{profile?.emoji || '◈'}</span>
          <div className="sm-public-copy">
            <h2><PresenceDot presence={profile?.presence} />{personTitle(profile)}</h2>
            <p className="sm-local-note">{personHandle(profile)} · #{personNumber(profile)}</p>
            {tagline ? <p className="sm-public-tagline">{tagline}</p> : null}
            {profile?.bio && !locked ? <p className="sm-bio">{profile.bio}</p> : null}
            {!locked ? (
              <dl className="sm-public-stats">
                <div><dt>Posts</dt><dd>{visible.length}</dd></div>
                {palListOpen ? <div><dt>Pals</dt><dd>{pals.length}</dd></div> : null}
              </dl>
            ) : null}
            {!isSelf ? (
              <div className="sm-public-message sm-card-actions">
                <button
                  type="button"
                  className="sm-primary-btn"
                  onClick={() => {
                    window.dispatchEvent(new CustomEvent('supermap:open-messages', {
                      detail: {
                        uid: profile.uid,
                        displayName: profile.displayName || '',
                        emoji: profile.emoji || '◈',
                        handle: personHandle(profile),
                      },
                    }))
                    onClose()
                  }}
                >
                  Message
                </button>
                {isPal ? <span className="sm-type-badge">Pal</span> : (
                  <button type="button" className="sm-ghost-btn" disabled={pending || busy} onClick={addPal}>
                    {pending ? 'Pal request sent' : busy ? '…' : 'Add Pal'}
                  </button>
                )}
              </div>
            ) : null}
          </div>
          <button type="button" className="sm-modal-close" onClick={onClose} aria-label="Close profile">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </header>
        {palListOpen && pals.length ? (
          <p className="sm-pals-line">
            {pals.length} {pals.length === 1 ? 'Pal' : 'Pals'}
            {palRows.length ? ` · ${palRows.map((row) => personTitle(row)).join(', ')}` : ''}
          </p>
        ) : null}
        <div className="sm-public-posts">
          {locked ? (
            <div className="sm-private-card">
              <strong>This profile is private</strong>
              <p className="sm-local-note">
                {viewer
                  ? 'Its posts open for pals only. Send a pal request to ask for access.'
                  : 'Sign in and send a pal request to ask for access.'}
              </p>
            </div>
          ) : (
            <>
              {visible.map((post) => {
                const notes = thoughts.filter((row) => row.parentId === post.id)
                return (
                  <article key={post.id} className="sm-card">
                    {post.type === 'thought' ? <span className="sm-type-badge">Thought</span> : null}
                    <h3>{post.type === 'thought' ? (post.summary || post.title) : post.title}</h3>
                    {post.type !== 'thought' && post.summary ? <p className="sm-card-summary">{post.summary}</p> : null}
                    {post.sourceUrl ? <a href={post.sourceUrl} target="_blank" rel="noopener noreferrer">Source</a> : null}
                    {notes.map((note) => (
                      <p key={note.id} className="sm-thought">{note.summary || note.title}</p>
                    ))}
                  </article>
                )
              })}
              {visible.length === 0 ? (
                <div className="sm-public-empty">
                  <strong>No public posts yet</strong>
                  <p>Thoughts and saved items this account shares appear here.</p>
                </div>
              ) : null}
            </>
          )}
        </div>
      </section>
    </div>
  )
}
