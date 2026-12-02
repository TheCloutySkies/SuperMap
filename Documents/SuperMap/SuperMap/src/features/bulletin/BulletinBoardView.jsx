import { useEffect, useMemo, useState } from 'react'
import { useSuperMapAccount } from '../accounts/SuperMapAccounts'
import { personTitle } from '../accounts/accountIdentity'
import SystemEmojiButton from '../accounts/SystemEmoji'
import XpListview from '../../components/xp/XpListview'
import {
  addThreadPost,
  createBoard,
  createThread,
  ensureStarterBoards,
  loadUserProfile,
  setThreadSticky,
  subscribeBoards,
  subscribeLatestThreads,
  subscribePosts,
  subscribeThreads,
} from '../accounts/socialData'
import './BulletinBoard.css'

function when(ms) {
  if (!ms) return '—'
  const date = new Date(ms)
  return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

export function LatestBulletin({ onOpen }) {
  const [threads, setThreads] = useState([])
  useEffect(() => {
    ensureStarterBoards().catch(() => {})
    return subscribeLatestThreads(setThreads)
  }, [])
  return (
    <section className="bb-home" aria-label="The Bulletin Board">
      <header className="bb-home-head">
        <h2>The Bulletin Board</h2>
        <button type="button" onClick={onOpen}>Open the board</button>
      </header>
      {threads.length === 0 ? (
        <p className="bb-home-empty">No threads yet. Open the board and start one.</p>
      ) : (
        <ul>
          {threads.map((thread) => (
            <li key={thread.id}>
              <button type="button" onClick={onOpen}>
                <span className="bb-home-emoji" aria-hidden>{thread.lastEmoji || thread.authorEmoji || '▤'}</span>
                <span className="bb-home-title">{thread.title}</span>
                <span className="bb-home-meta">{thread.lastAuthorName || thread.authorName} · {when(thread.lastPostAtMs)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function personFromPost(post, live) {
  return {
    uid: post.authorUid,
    displayName: live?.displayName || post.authorName,
    emoji: live?.emoji || post.authorEmoji || '◈',
    handle: live?.handle,
    accountNumber: live?.accountNumber,
    bio: live?.bio || '',
    presence: live?.presence,
    bulletinTagline: live?.bulletinTagline || post.authorTagline || '',
  }
}

function AuthorCard({ post, live, onOpen }) {
  const person = personFromPost(post, live)
  const tagline = String(person.bulletinTagline || '').trim()
  const inner = (
    <>
      <span className="bb-emoji" aria-hidden>{person.emoji}</span>
      <strong>{personTitle(person)}</strong>
      {tagline ? <em>{tagline}</em> : null}
      <time>{when(post.createdAtMs)}</time>
    </>
  )
  if (!person.uid) return <div className="bb-author">{inner}</div>
  return (
    <button type="button" className="bb-author" onClick={() => onOpen(person)}>
      {inner}
    </button>
  )
}

function PersonButton({ uid, name, emoji, onOpen }) {
  const person = { uid, displayName: name, emoji: emoji || '◈' }
  const label = personTitle(person)
  if (!uid) return <>{emoji || '◈'} {label}</>
  return (
    <button type="button" className="bb-person" onClick={() => onOpen(person)}>
      {emoji || '◈'} {label}
    </button>
  )
}

export default function BulletinBoardView() {
  const { user, setOverlay, openPublicProfile } = useSuperMapAccount()
  const [boards, setBoards] = useState([])
  const [boardId, setBoardId] = useState(null)
  const [threadId, setThreadId] = useState(null)
  const [threads, setThreads] = useState([])
  const [posts, setPosts] = useState([])
  const [groupName, setGroupName] = useState('')
  const [groupAbout, setGroupAbout] = useState('')
  const [groupEmoji, setGroupEmoji] = useState('▤')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [reply, setReply] = useState('')
  const [error, setError] = useState('')
  const [authors, setAuthors] = useState({})

  useEffect(() => {
    ensureStarterBoards().catch(() => {})
    return subscribeBoards(setBoards)
  }, [])

  useEffect(() => {
    if (!boardId) return undefined
    return subscribeThreads(boardId, setThreads)
  }, [boardId])

  const board = boards.find((item) => item.id === boardId) || null
  const thread = threads.find((item) => item.id === threadId) || null

  useEffect(() => {
    if (!threadId) return undefined
    return subscribePosts(threadId, setPosts)
  }, [threadId])

  useEffect(() => {
    const ids = [...new Set(posts.map((post) => post.authorUid).filter(Boolean))]
    if (ids.length === 0) return undefined
    let stop = false
    Promise.all(ids.map(async (id) => [id, id === user?.uid ? user : await loadUserProfile(id)]))
      .then((rows) => {
        if (stop) return
        const next = {}
        rows.forEach(([id, profile]) => {
          if (profile) next[id] = profile
        })
        setAuthors(next)
      })
    return () => { stop = true }
  }, [posts, user])

  const orderedThreads = useMemo(() => {
    return [...threads].sort((a, b) => {
      if (Boolean(a.sticky) !== Boolean(b.sticky)) return a.sticky ? -1 : 1
      return (b.lastPostAtMs || 0) - (a.lastPostAtMs || 0)
    })
  }, [threads])

  function requireUser() {
    if (user && user.anonymous !== true) return true
    if (user) {
      setError('Guest accounts can read the board. Sign in with an email to post.')
      return false
    }
    setOverlay('auth')
    return false
  }

  async function onCreateGroup(event) {
    event.preventDefault()
    if (!requireUser()) return
    setError('')
    const result = await createBoard({ name: groupName, description: groupAbout, emoji: groupEmoji || '▤', author: user })
    if (!result.ok) setError(result.error || 'Could not create the group.')
    else { setGroupName(''); setGroupAbout(''); setGroupEmoji('▤') }
  }

  async function onCreateThread(event) {
    event.preventDefault()
    if (!requireUser()) return
    setError('')
    const result = await createThread({ boardId, title: subject, body, author: user })
    if (!result.ok) setError(result.error || 'Could not post.')
    else { setSubject(''); setBody(''); setThreadId(result.id) }
  }

  async function onReply(event) {
    event.preventDefault()
    if (!requireUser() || !thread) return
    setError('')
    const result = await addThreadPost({ thread, body: reply, author: user })
    if (!result.ok) setError(result.error || 'Could not reply.')
    else setReply('')
  }

  return (
    <div className="bb">
      <div className="xp-page-tools">
        <p>World and local events, by group.</p>
      </div>

      {error ? <p className="bb-error">{error}</p> : null}

      {!boardId ? (
        <section>
          <XpListview
            label="Groups"
            columns={[
              {
                key: 'name',
                label: 'Group',
                render: (row) => (
                  <button
                    type="button"
                    className="bb-group"
                    onClick={() => { setBoardId(row.id); setThreadId(null) }}
                  >
                    <span className="bb-emoji" aria-hidden>{row.emoji || '▤'}</span>
                    <span>
                      <strong>{row.name}</strong>
                      <em>{row.description}</em>
                    </span>
                  </button>
                ),
              },
              {
                key: 'threadCount',
                label: 'Threads',
                width: '80px',
                mono: true,
                render: (row) => row.threadCount || 0,
              },
              {
                key: 'lastTitle',
                label: 'Last post',
                render: (row) => (row.lastTitle ? (
                  <span className="bb-last">
                    <PersonButton
                      uid={row.lastAuthorUid}
                      name={row.lastAuthorName}
                      emoji={row.lastEmoji}
                      onOpen={openPublicProfile}
                    />
                    <em>{row.lastTitle}</em>
                    <time>{when(row.lastPostAtMs)}</time>
                  </span>
                ) : <em>No posts yet</em>),
              },
            ]}
            rows={boards.map((item) => ({ ...item, id: item.id }))}
            rowKey={(row) => row.id}
            sortable={false}
            onOpen={(row) => { setBoardId(row.id); setThreadId(null) }}
            emptyLabel="No groups yet."
          />
          <form className="bb-compose" onSubmit={onCreateGroup}>
            <h2>New group</h2>
            <label>Name<input value={groupName} onChange={(event) => setGroupName(event.target.value)} required maxLength={80} /></label>
            <div className="bb-emoji-row">
              <span>Group mark</span>
              <SystemEmojiButton
                value={groupEmoji}
                onPick={(mark) => setGroupEmoji(mark || '▤')}
                label="Group emoji"
                placement="down"
              />
            </div>
            <label>Description<input value={groupAbout} onChange={(event) => setGroupAbout(event.target.value)} maxLength={240} /></label>
            <button type="submit">Create group</button>
          </form>
        </section>
      ) : null}

      {board && !threadId ? (
        <section>
          <button type="button" className="bb-back" onClick={() => setBoardId(null)}>All groups</button>
          <h2 className="bb-section-title"><span aria-hidden>{board.emoji || '▤'}</span> {board.name}</h2>
          <p className="bb-section-about">{board.description}</p>
          <table className="bb-index">
            <thead>
              <tr>
                <th>Subject</th>
                <th>Author</th>
                <th>Replies</th>
                <th>Last post</th>
              </tr>
            </thead>
            <tbody>
              {orderedThreads.map((item) => (
                <tr key={item.id} className={item.sticky ? 'is-sticky' : ''}>
                  <td>
                    <button type="button" className="bb-subject" onClick={() => setThreadId(item.id)}>
                      {item.sticky ? <span className="bb-pin">Pinned</span> : null}
                      {item.title}
                    </button>
                  </td>
                  <td><PersonButton uid={item.authorUid} name={item.authorName} emoji={item.authorEmoji} onOpen={openPublicProfile} /></td>
                  <td className="bb-num">{item.replyCount || 0}</td>
                  <td className="bb-last">
                    <PersonButton uid={item.lastAuthorUid || item.authorUid} name={item.lastAuthorName || item.authorName} emoji={item.lastEmoji || item.authorEmoji} onOpen={openPublicProfile} />
                    <time>{when(item.lastPostAtMs)}</time>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {orderedThreads.length === 0 ? <p className="bb-section-about">This group has no threads yet.</p> : null}
          <form className="bb-compose" onSubmit={onCreateThread}>
            <h2>New thread</h2>
            <label>Subject<input value={subject} onChange={(event) => setSubject(event.target.value)} required maxLength={180} /></label>
            <label>First post<textarea rows={5} value={body} onChange={(event) => setBody(event.target.value)} required /></label>
            <button type="submit">Post thread</button>
          </form>
        </section>
      ) : null}

      {thread ? (
        <section>
          <button type="button" className="bb-back" onClick={() => setThreadId(null)}>{board?.name || 'Group'}</button>
          <header className="bb-thread-head">
            <h2>{thread.title}</h2>
            {user?.uid === thread.authorUid ? (
              <button type="button" className="bb-back" onClick={() => setThreadSticky(thread, !thread.sticky)}>
                {thread.sticky ? 'Unpin' : 'Pin thread'}
              </button>
            ) : null}
          </header>
          <ol className="bb-posts">
            {posts.map((post) => (
              <li key={post.id} className={post.original ? 'is-original' : ''}>
                <AuthorCard post={post} live={authors[post.authorUid]} onOpen={openPublicProfile} />
                <div className="bb-post-body">{post.body}</div>
              </li>
            ))}
          </ol>
          <form className="bb-compose" onSubmit={onReply}>
            <h2>Reply</h2>
            <label>Message<textarea rows={4} value={reply} onChange={(event) => setReply(event.target.value)} required /></label>
            <button type="submit">Post reply</button>
          </form>
        </section>
      ) : null}
    </div>
  )
}
