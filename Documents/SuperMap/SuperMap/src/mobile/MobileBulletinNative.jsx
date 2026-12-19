/**
 * Hosts the native SwiftUI Bulletin Board on the iPhone wrapper.
 *
 * Boards, threads and posts come from the same Firestore subscriptions the web
 * board uses. Replies and new threads run through the same social functions.
 */
import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { registerPlugin } from '@capacitor/core'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import {
  addThreadPost,
  createBoard,
  createThread,
  ensureStarterBoards,
  subscribeBoards,
  subscribePosts,
  subscribeThreads,
} from '../features/accounts/socialData'
import { isNativeApp } from '../lib/nativePlatform'

const GoodPhone = registerPlugin('GoodPhone')

function plainBoard(row, index) {
  return {
    id: String(row?.id || `board-${index}`),
    name: String(row?.name || 'Board'),
    description: String(row?.description || '').slice(0, 240),
    emoji: String(row?.emoji || '💬'),
    threadCount: Number(row?.threadCount || 0),
    latestTitle: String(row?.lastThreadTitle || row?.latestTitle || ''),
    latestMs: Number(row?.lastPostAtMs || row?.updatedAtMs || 0),
  }
}

function plainThread(row, index) {
  return {
    id: String(row?.id || `thread-${index}`),
    boardId: String(row?.boardId || ''),
    title: String(row?.title || 'Untitled thread'),
    authorName: String(row?.authorName || row?.lastAuthorName || 'Member'),
    authorEmoji: String(row?.authorEmoji || row?.lastEmoji || '◈'),
    replyCount: Number(row?.replyCount || 0),
    updatedMs: Number(row?.lastPostAtMs || row?.createdAtMs || 0),
    sticky: Boolean(row?.sticky),
  }
}

function plainPost(row, index) {
  return {
    id: String(row?.id || `post-${index}`),
    body: String(row?.body || '').slice(0, 4000),
    authorName: String(row?.authorName || row?.author?.displayName || 'Member'),
    authorEmoji: String(row?.authorEmoji || row?.author?.emoji || '◈'),
    createdAtMs: Number(row?.createdAtMs || 0),
  }
}

export default function MobileBulletinNative() {
  const navigate = useNavigate()
  const navigateRef = useRef(navigate)
  useEffect(() => {
    navigateRef.current = navigate
  }, [navigate])
  const account = useSuperMapAccount()
  const user = account.user
  const alive = useRef(true)
  const presented = useRef(false)
  const state = useRef({
    boards: [],
    threads: [],
    posts: [],
    rawThreads: [],
    rawThread: null,
    boardId: '',
    threadId: '',
    error: '',
    busy: false,
  })
  const subscription = useRef({ stopThreads: null, stopPosts: null })

  const push = (forcePresent = false) => {
    if (!alive.current) return
    const current = state.current
    const payload = {
      signedIn: Boolean(user),
      name: String(user?.displayName || ''),
      emoji: String(user?.emoji || '◈'),
      boards: current.boards,
      threads: current.threads,
      posts: current.posts,
      boardId: current.boardId,
      threadId: current.threadId,
      error: current.error,
      busy: current.busy,
    }
    if (!presented.current || forcePresent) {
      presented.current = true
      GoodPhone.presentBulletin({ data: payload }).catch(() => {})
    } else {
      GoodPhone.updateBulletin({ data: payload }).catch(() => {})
    }
  }

  useEffect(() => {
    if (!isNativeApp()) return undefined
    alive.current = true
    let listener = null
    ensureStarterBoards().catch(() => {})

    const subscriptions = subscription.current
    const stopBoards = subscribeBoards((rows) => {
      state.current.boards = (Array.isArray(rows) ? rows : []).map(plainBoard)
      push()
    })

    const selectBoard = (boardId) => {
      state.current.boardId = String(boardId || '')
      state.current.threadId = ''
      state.current.threads = []
      state.current.posts = []
      subscription.current.stopThreads?.()
      subscription.current.stopPosts?.()
      subscription.current.stopThreads = null
      subscription.current.stopPosts = null
      if (state.current.boardId) {
        subscription.current.stopThreads = subscribeThreads(state.current.boardId, (rows) => {
          const list = (Array.isArray(rows) ? rows : []).map(plainThread)
          state.current.threads = list
          state.current.rawThreads = Array.isArray(rows) ? rows : []
          state.current.rawThread = state.current.rawThreads.find((row) => row.id === state.current.threadId) || null
          push()
        })
      }
      push()
    }

    const selectThread = (threadId) => {
      state.current.threadId = String(threadId || '')
      state.current.posts = []
      subscription.current.stopPosts?.()
      subscription.current.stopPosts = null
      state.current.rawThread = state.current.rawThreads.find((row) => row.id === state.current.threadId) || null
      if (state.current.threadId) {
        subscription.current.stopPosts = subscribePosts(state.current.threadId, (rows) => {
          state.current.posts = (Array.isArray(rows) ? rows : []).map(plainPost)
          push()
        })
      }
      push()
    }

    async function handleAction(event) {
      if (!alive.current || !event) return
      const type = event.type
      if (type === 'close') {
        navigateRef.current('/dashboard')
        return
      }
      if (type === 'go' && event.path) {
        navigateRef.current(String(event.path))
        return
      }
      if (type === 'selectBoard') {
        selectBoard(event.boardId)
        return
      }
      if (type === 'selectThread') {
        selectThread(event.threadId)
        return
      }
      if (type === 'signIn') {
        navigateRef.current('/settings')
        return
      }
      const me = user
      if (type === 'reply') {
        const thread = state.current.rawThread
        const body = String(event.body || '').trim().slice(0, 6000)
        if (!me || !thread || !body) {
          state.current.error = !me ? 'Sign in to post a reply.' : (body ? '' : 'Write a reply first.')
          push()
          return
        }
        state.current.busy = true
        state.current.error = ''
        push()
        const result = await addThreadPost({ thread, body, author: me })
        state.current.busy = false
        if (!result?.ok) state.current.error = result?.error || 'Could not post the reply.'
        push()
        return
      }
      if (type === 'createThread') {
        const boardId = state.current.boardId
        const title = String(event.title || '').trim().slice(0, 180)
        const body = String(event.body || '').trim().slice(0, 6000)
        if (!me) {
          state.current.error = 'Sign in to start a thread.'
          push()
          return
        }
        state.current.busy = true
        state.current.error = ''
        push()
        const result = await createThread({ boardId, title, body, author: me })
        state.current.busy = false
        if (!result?.ok) state.current.error = result?.error || 'Could not start the thread.'
        push()
        return
      }
      if (type === 'createBoard') {
        if (!me) {
          state.current.error = 'Sign in to start a board.'
          push()
          return
        }
        const name = String(event.name || '').trim().slice(0, 80)
        state.current.busy = true
        state.current.error = ''
        push()
        const result = await createBoard({ name, description: String(event.description || '').trim().slice(0, 200), emoji: String(event.emoji || '💬'), author: me })
        state.current.busy = false
        if (!result?.ok) state.current.error = result?.error || 'Could not start the board.'
        push()
      }
    }

    GoodPhone.addListener('bulletinAction', handleAction)
      .then((handle) => {
        if (!alive.current) handle.remove()
        else listener = handle
      })
      .catch(() => {})

    push(true)

    return () => {
      alive.current = false
      if (listener) listener.remove()
      stopBoards?.()
      subscriptions.stopThreads?.()
      subscriptions.stopPosts?.()
      GoodPhone.dismissBulletin().catch(() => {})
    }
    // The board listens once for the life of the screen; account changes flow through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    push()
  }, [user])

  return null
}
