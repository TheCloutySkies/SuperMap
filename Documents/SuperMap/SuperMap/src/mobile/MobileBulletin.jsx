/**
 * The Bulletin Board on a phone: a group's threads, a thread you can read, and a
 * reply. It subscribes to the same boards the desktop board does; starting a
 * group or a thread stays on the desktop.
 */
import { useEffect, useMemo, useState } from 'react'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import {
  addThreadPost,
  ensureStarterBoards,
  subscribeBoards,
  subscribePosts,
  subscribeThreads,
} from '../features/accounts/socialData'

function when(ms) {
  if (!ms) return '—'
  return new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

export default function MobileBulletin() {
  const { user, setOverlay } = useSuperMapAccount()
  const [boards, setBoards] = useState([])
  const [boardId, setBoardId] = useState(null)
  const [threads, setThreads] = useState([])
  const [threadId, setThreadId] = useState(null)
  const [posts, setPosts] = useState([])
  const [reply, setReply] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    ensureStarterBoards().catch(() => {})
    return subscribeBoards(setBoards)
  }, [])

  useEffect(() => {
    if (!boardId) return undefined
    return subscribeThreads(boardId, setThreads)
  }, [boardId])

  useEffect(() => {
    if (!threadId) return undefined
    return subscribePosts(threadId, setPosts)
  }, [threadId])

  const board = boards.find((row) => row.id === boardId) || null
  const thread = threads.find((row) => row.id === threadId) || null

  const orderedThreads = useMemo(() => {
    return [...threads].sort((a, b) => {
      if (Boolean(a.sticky) !== Boolean(b.sticky)) return a.sticky ? -1 : 1
      return (b.lastPostAtMs || 0) - (a.lastPostAtMs || 0)
    })
  }, [threads])

  async function sendReply(event) {
    event.preventDefault()
    if (!thread) return
    if (!user) {
      setOverlay('auth')
      return
    }
    setBusy(true)
    setError('')
    const result = await addThreadPost({ thread, body: reply, author: user })
    setBusy(false)
    if (!result.ok) {
      setError(result.error || 'Could not post the reply.')
      return
    }
    setReply('')
  }

  if (thread) {
    return (
      <div className="mob-stack">
        <button
          type="button"
          className="mob-row mob-row--quiet"
          onClick={() => { setThreadId(null); setPosts([]); setError('') }}
        >
          ‹ {board?.name || 'Threads'}
        </button>

        <section className="mob-card">
          <p className="mob-card-kicker">{board?.name || 'Thread'}</p>
          <h2 className="mob-card-title">{thread.title}</h2>
          <p className="mob-card-meta">
            {thread.replyCount || 0} repl{thread.replyCount === 1 ? 'y' : 'ies'} · last {when(thread.lastPostAtMs)}
          </p>
        </section>

        {posts.length ? (
          <ul className="mob-posts">
            {posts.map((post) => (
              <li key={post.id} className="mob-post">
                <span className="mob-post-who">
                  <strong>{post.authorName || 'Anonymous'}</strong>
                  <time>{when(post.createdAtMs)}</time>
                </span>
                <span className="mob-post-body">{post.body}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mob-card-text">No posts in this thread yet.</p>
        )}

        <form className="mob-card" onSubmit={sendReply}>
          <label className="mob-field">
            Reply
            <textarea value={reply} onChange={(event) => setReply(event.target.value)} required />
          </label>
          {error ? <p className="mob-card-text">{error}</p> : null}
          <button type="submit" className="mob-action" disabled={busy || !reply.trim()}>
            {busy ? 'Posting…' : 'Post reply'}
          </button>
          <p className="mob-card-meta">
            {user ? `Posting as ${user.displayName || 'you'}.` : 'Sign in from the Account tab to reply.'}
          </p>
        </form>
      </div>
    )
  }

  if (board) {
    return (
      <div className="mob-stack">
        <button
          type="button"
          className="mob-row mob-row--quiet"
          onClick={() => { setBoardId(null); setThreads([]) }}
        >
          ‹ All groups
        </button>

        <section className="mob-card">
          <p className="mob-card-kicker">Group</p>
          <h2 className="mob-card-title">{board.name}</h2>
          {board.description ? <p className="mob-card-text">{board.description}</p> : null}
        </section>

        {orderedThreads.length ? (
          <ul className="mob-list mob-list--cards">
            {orderedThreads.map((row) => (
              <li key={row.id}>
                <button type="button" className="mob-row" onClick={() => setThreadId(row.id)}>
                  <span className="mob-row-title">
                    {row.sticky ? 'Pinned · ' : ''}
                    {row.title}
                  </span>
                  <span className="mob-row-meta">
                    {row.authorName || 'Anonymous'} · {row.replyCount || 0} replies · {when(row.lastPostAtMs)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <section className="mob-card">
            <p className="mob-card-text">This group has no threads yet. Start one on the Bulletin board.</p>
          </section>
        )}
      </div>
    )
  }

  return (
    <div className="mob-stack">
      <p className="mob-foot">The account's own board: groups, threads and replies.</p>
      {boards.length ? (
        <ul className="mob-list mob-list--cards">
          {boards.map((row) => (
            <li key={row.id}>
              <button type="button" className="mob-row" onClick={() => setBoardId(row.id)}>
                <span className="mob-row-title">{row.name}</span>
                <span className="mob-row-meta">
                  {row.threadCount || 0} thread{row.threadCount === 1 ? '' : 's'}
                  {row.lastTitle ? ` · last “${row.lastTitle}”` : ' · no posts yet'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <section className="mob-card">
          <p className="mob-card-kicker">Bulletin Board</p>
          <p className="mob-card-text">No groups yet. They appear here as soon as the board has one.</p>
        </section>
      )}
    </div>
  )
}
