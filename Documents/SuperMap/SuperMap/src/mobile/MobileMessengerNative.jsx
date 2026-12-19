/**
 * Hosts the native SwiftUI Messenger on the iPhone wrapper.
 *
 * The web app keeps Firebase auth, the conversation rows and the send path.
 * This component stays mounted behind the native view, hands it a full
 * snapshot on every change and runs each action through the same account
 * functions the page uses.
 */
import { useEffect, useRef } from 'react'
import { registerPlugin } from '@capacitor/core'
import {
  conversationId,
  markConversationRead,
  openDirectConversation,
  searchDiscoverableUsers,
  sendDirectMessage,
  subscribeConversations,
  subscribeMessages,
} from '../features/accounts/socialData'
import { personHandle } from '../features/accounts/accountIdentity'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import { isNativeApp } from '../lib/nativePlatform'

const GoodPhone = registerPlugin('GoodPhone')

function plainPerson(person) {
  if (!person?.uid) return null
  return {
    uid: person.uid,
    displayName: person.displayName || 'Anonymous',
    emoji: person.emoji || '◈',
    handle: personHandle(person),
  }
}

function plainConversation(row, uid) {
  const otherUid = (row.memberUids || []).find((id) => id !== uid)
  const member = row.members?.[otherUid] || {}
  return {
    id: row.id,
    name: member.displayName || 'Anonymous',
    emoji: member.emoji || '◈',
    handle: member.handle || personHandle({ uid: otherUid || '' }),
    presence: 'offline',
    tagline: member.bulletinTagline || '',
    lastBody: row.lastBody || '',
    updatedMs: row.updatedAtMs || 0,
    unread: row.unread?.[uid] || 0,
  }
}

function plainMessage(row, uid) {
  return {
    id: row.id,
    conversationId: row.conversationId || '',
    body: row.body || '',
    mine: row.fromUid === uid,
    createdMs: row.createdAtMs || 0,
    media: row.media ? { url: row.media.url || '', path: row.media.path || '' } : {},
    item: row.item ? { title: row.item.title || '' } : {},
  }
}

export default function MobileMessengerNative() {
  const { user, messageDraft, closeMessages } = useSuperMapAccount()
  const uid = user?.uid || null
  const draftRef = useRef(null)
  const openDraftRef = useRef(null)
  const userRef = useRef(user)
  draftRef.current = messageDraft || null
  userRef.current = user

  useEffect(() => {
    const meUser = userRef.current
    if (!isNativeApp() || !uid || !meUser) return undefined

    let alive = true
    let listener = null
    let stopConversations = null
    let stopMessages = null
    let presented = false
    let searchSeq = 0
    let activeId = null

    const me = {
      displayName: meUser.displayName || 'You',
      emoji: meUser.emoji || '◈',
      handle: personHandle(meUser),
    }
    const state = {
      conversations: [],
      messages: [],
      people: [],
      activeId: null,
      error: '',
      searching: false,
    }
    const partners = new Map()

    function payload() {
      return {
        me,
        conversations: state.conversations,
        messages: state.messages,
        people: state.people,
        activeId: state.activeId,
        error: state.error,
        searching: state.searching,
      }
    }

    function push() {
      if (!alive) return
      const data = payload()
      if (!presented) {
        presented = true
        GoodPhone.presentMessenger({ data }).catch(() => {})
      } else {
        GoodPhone.updateMessenger({ data }).catch(() => {})
      }
    }

    function remember(row) {
      const otherUid = (row.memberUids || []).find((id) => id !== uid)
      if (!otherUid) return
      const member = row.members?.[otherUid] || {}
      partners.set(row.id, {
        uid: otherUid,
        displayName: member.displayName || 'Anonymous',
        emoji: member.emoji || '◈',
        handle: member.handle || personHandle({ uid: otherUid }),
      })
    }

    function setActive(id) {
      if (stopMessages) {
        stopMessages()
        stopMessages = null
      }
      const next = id || null
      activeId = next
      state.activeId = next
      state.messages = []
      state.error = ''
      if (!next) {
        push()
        return
      }
      markConversationRead(next, uid).catch(() => {})
      stopMessages = subscribeMessages(next, (rows) => {
        if (!alive || activeId !== next) return
        state.messages = (Array.isArray(rows) ? rows : []).map((row) => plainMessage(row, uid))
        push()
      })
      push()
    }

    async function openPerson(raw) {
      const person = plainPerson(raw)
      if (!person || person.uid === uid) return
      const id = conversationId(uid, person.uid)
      partners.set(id, person)
      state.error = ''
      setActive(id)
      await openDirectConversation({ from: meUser, to: person }).catch(() => {})
    }

    async function handleAction(action) {
      if (!alive || !action) return
      const type = action.type
      if (type === 'close') {
        closeMessages()
        return
      }
      if (type === 'back') {
        setActive(null)
        return
      }
      if (type === 'select' && action.conversationId) {
        setActive(String(action.conversationId))
        return
      }
      if (type === 'openPerson') {
        await openPerson(action.person)
        return
      }
      if (type === 'send') {
        const text = String(action.text || '').trim()
        if (!text || !activeId) return
        const person = partners.get(activeId)
        if (!person) {
          state.error = 'That chat has no one to send to.'
          push()
          return
        }
        const result = await sendDirectMessage({
          from: meUser,
          to: person,
          body: text,
          photo: null,
          expiresInMs: 0,
        })
        if (!alive) return
        if (!result?.ok) {
          state.error = result?.error || 'The message did not go through.'
        } else {
          state.error = ''
        }
        push()
        return
      }
      if (type === 'clearPeople') {
        searchSeq += 1
        state.people = []
        state.searching = false
        push()
        return
      }
      if (type === 'searchPeople') {
        const text = String(action.query || '').trim()
        const seq = ++searchSeq
        if (!text) {
          state.people = []
          state.searching = false
          push()
          return
        }
        state.searching = true
        push()
        try {
          const rows = await searchDiscoverableUsers(text)
          if (!alive || seq !== searchSeq) return
          state.people = (Array.isArray(rows) ? rows : [])
            .map(plainPerson)
            .filter((person) => person && person.uid !== uid)
        } catch {
          if (!alive || seq !== searchSeq) return
          state.people = []
        }
        if (seq === searchSeq) state.searching = false
        push()
      }
    }

    openDraftRef.current = (draft) => {
      if (draft?.uid) openPerson(draft)
    }

    stopConversations = subscribeConversations(uid, (rows) => {
      if (!alive) return
      const list = (Array.isArray(rows) ? rows : []).filter((row) => {
        const box = row.box?.[uid] || 'inbox'
        return box !== 'archived' && box !== 'deleted'
      })
      list.forEach(remember)
      state.conversations = list.map((row) => plainConversation(row, uid))
      if (activeId && !state.conversations.some((row) => row.id === activeId)) {
        // The chat was archived or deleted from another device.
        setActive(null)
        return
      }
      push()
    })

    GoodPhone.addListener('messengerAction', handleAction)
      .then((handle) => {
        if (!alive) handle.remove()
        else listener = handle
      })
      .catch(() => {})

    // Show the native view at once, before the first rows arrive.
    push()
    if (draftRef.current?.uid) openPerson(draftRef.current)

    return () => {
      alive = false
      openDraftRef.current = null
      searchSeq += 1
      if (listener) listener.remove()
      stopConversations?.()
      stopMessages?.()
      GoodPhone.dismissMessenger().catch(() => {})
    }
  }, [uid, closeMessages])

  useEffect(() => {
    if (!isNativeApp()) return
    const draft = messageDraft
    if (draft?.uid && openDraftRef.current) openDraftRef.current(draft)
  }, [messageDraft])

  return null
}
