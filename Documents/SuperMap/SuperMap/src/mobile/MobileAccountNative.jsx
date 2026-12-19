/**
 * Hosts the native SwiftUI Settings tab on the iPhone wrapper.
 *
 * The web app keeps the account, the vault and the pal graph. This component
 * stays mounted behind the native screen, hands it one plain snapshot, and runs
 * each action through the same account functions the web pages call.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { registerPlugin } from '@capacitor/core'
import { sendPasswordResetEmail } from 'firebase/auth'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import { getAccountsFirebase } from '../features/accounts/firebaseClient'
import { answerRequest, palsOf, privacyOf, removePal, subscribePals, subscribeRequests } from '../features/accounts/pals'
import { isNativeApp } from '../lib/nativePlatform'

const GoodPhone = registerPlugin('GoodPhone')

function plainVault(vault) {
  const rows = Array.isArray(vault) ? vault.slice(0, 200) : []
  return rows.map((item) => {
    const payload = item?.payload && typeof item.payload === 'object' ? item.payload : {}
    const kind = String(payload.kind || (item?.type === 'place' ? 'place' : item?.type || 'saved'))
    return {
      id: String(item?.id || ''),
      title: String(item?.title || 'Saved item'),
      summary: String(item?.summary || ''),
      kind,
      folder: String(payload.folder || ''),
      listName: String(payload.listName || ''),
      url: String(payload.url || payload.href || ''),
      tags: Array.isArray(item?.tags) ? item.tags.map(String).slice(0, 12) : [],
      pinned: Boolean(item?.pinned),
      updatedMs: Number(item?.updatedAtMs || 0),
    }
  }).filter((item) => item.id)
}

function plainPals(profiles) {
  return (Array.isArray(profiles) ? profiles : []).map((row) => ({
    uid: String(row?.uid || ''),
    name: String(row?.displayName || row?.handle || 'Pal'),
    emoji: String(row?.emoji || '◈'),
    presence: String(row?.presence || 'offline'),
  })).filter((row) => row.uid)
}

function plainRequests(requests, profiles) {
  const byUid = new Map((Array.isArray(profiles) ? profiles : []).map((row) => [row?.uid, row]))
  return (Array.isArray(requests) ? requests : []).map((row) => {
    const sender = byUid.get(row?.fromUid) || {}
    return {
      id: String(row?.id || ''),
      fromUid: String(row?.fromUid || ''),
      name: String(sender.displayName || sender.handle || 'Someone'),
      emoji: String(sender.emoji || '◈'),
    }
  }).filter((row) => row.id)
}

function plainLock(lock) {
  const digits = Number(lock?.digits)
  const hash = typeof lock?.hash === 'string' ? lock.hash : ''
  if ((digits !== 4 && digits !== 6) || !/^[a-f0-9]{64}$/.test(hash)) return null
  return { digits, hash }
}

export default function MobileAccountNative() {
  const navigate = useNavigate()
  const navigateRef = useRef(navigate)
  useEffect(() => {
    navigateRef.current = navigate
  }, [navigate])
  const account = useSuperMapAccount()
  const {
    user, authReady, vault, unread, openMessages,
    setNativeSettingsOpen, clearPendingMessages,
    signInEmail, signUpEmail, signInGoogle, signInAnonymous,
    signOutUser, deleteAccount, updateAccount,
    createPinList, createVaultFolder, updateSavedItem, deleteSavedItem, beginAddPlace,
  } = account

  const live = useRef({ user: null, authReady: false, vault: [], unread: 0, requests: [], pals: [], requestProfiles: [], palProfiles: [] })
  const [requests, setRequests] = useState([])
  const [requestProfiles, setRequestProfiles] = useState([])
  const [palProfiles, setPalProfiles] = useState([])
  const presented = useRef(false)

  const palIds = useMemo(() => (user ? palsOf(user) : []), [user])
  const palKey = palIds.join(',')
  const requestKey = requests.map((row) => `${row.id}:${row.fromUid}`).join(',')

  useEffect(() => {
    if (!isNativeApp() || !user?.uid) {
      setRequests([])
      return undefined
    }
    return subscribeRequests(user.uid, setRequests)
  }, [user?.uid])

  useEffect(() => {
    if (!isNativeApp() || !requestKey) {
      setRequestProfiles([])
      return undefined
    }
    const uids = [...new Set(requests.map((row) => row.fromUid).filter(Boolean))]
    return subscribePals(uids, setRequestProfiles)
    // The key captures the senders that are asked for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey])

  useEffect(() => {
    if (!isNativeApp() || !palKey) {
      setPalProfiles([])
      return undefined
    }
    return subscribePals(palKey.split(','), setPalProfiles)
  }, [palKey])

  live.current = { user, authReady, vault, unread, requests, pals: palProfiles, requestProfiles }

  const snapshot = useCallback(() => {
    const current = live.current
    const signedIn = Boolean(current.user)
    const privacy = signedIn ? privacyOf(current.user) : { visibility: 'public', searchable: true, showPals: 'everyone' }
    return {
      authReady: Boolean(current.authReady),
      signedIn,
      uid: String(current.user?.uid || ''),
      name: String(current.user?.displayName || ''),
      handle: String(current.user?.handle || ''),
      number: String(current.user?.accountNumber || ''),
      emoji: String(current.user?.emoji || '◈'),
      email: String(current.user?.email || ''),
      bio: String(current.user?.bio || ''),
      tagline: String(current.user?.bulletinTagline || ''),
      presence: String(current.user?.presence || 'offline'),
      discoverable: current.user?.discoverable !== false,
      anonymous: Boolean(current.user?.anonymous),
      visibility: privacy.visibility,
      searchable: privacy.searchable,
      showPals: privacy.showPals,
      pals: plainPals(current.pals),
      requests: plainRequests(current.requests, current.requestProfiles),
      vault: plainVault(current.vault),
      vaultLock: plainLock(current.user?.vaultLock),
      unread: Number(current.unread || 0),
    }
  }, [])

  useEffect(() => {
    if (!isNativeApp()) return undefined
    let alive = true
    let listener = null
    presented.current = false

    const push = (payload, forcePresent = false) => {
      if (!alive) return
      if (!presented.current || forcePresent) {
        presented.current = true
        GoodPhone.presentSettings({ data: payload }).catch(() => {})
      } else {
        GoodPhone.updateSettings({ data: payload }).catch(() => {})
      }
    }

    const close = () => {
      if (!alive) return
      GoodPhone.dismissSettings().catch(() => {})
      navigateRef.current('/dashboard')
      setNativeSettingsOpen(false)
      // Closing Settings without signing in abandons the Messages request, so
      // a later sign-in elsewhere does not open the Messenger by surprise.
      if (!live.current.user) clearPendingMessages()
    }

    async function handleAction(event) {
      if (!alive || !event) return
      const type = event.type
      if (type === 'close') {
        close()
        return
      }
      if (type === 'signIn') {
        const result = await signInEmail(String(event.email || '').trim(), String(event.password || ''))
        if (alive) GoodPhone.settingsResult({ ok: Boolean(result?.ok), error: result?.error || '' }).catch(() => {})
        return
      }
      if (type === 'signUp') {
        const result = await signUpEmail(String(event.email || '').trim(), String(event.password || ''), String(event.name || '').trim())
        if (alive) GoodPhone.settingsResult({ ok: Boolean(result?.ok), error: result?.error || '' }).catch(() => {})
        return
      }
      if (type === 'signInGoogle') {
        const result = await signInGoogle()
        if (alive) GoodPhone.settingsResult({ ok: Boolean(result?.ok), error: result?.error || '' }).catch(() => {})
        return
      }
      if (type === 'continueAnonymous') {
        const result = await signInAnonymous()
        if (alive) GoodPhone.settingsResult({ ok: Boolean(result?.ok), error: result?.error || '' }).catch(() => {})
        return
      }
      if (type === 'forgotPassword') {
        const email = String(event.email || '').trim()
        if (!email) {
          GoodPhone.settingsResult({ ok: false, error: 'Type the email for the account first.' }).catch(() => {})
          return
        }
        const f = getAccountsFirebase()
        if (!f?.auth) {
          GoodPhone.settingsResult({ ok: false, error: 'Password reset needs an account on the server.' }).catch(() => {})
          return
        }
        try {
          await sendPasswordResetEmail(f.auth, email)
          GoodPhone.settingsResult({ ok: true, error: '', message: 'Password reset email sent.' }).catch(() => {})
        } catch (error) {
          GoodPhone.settingsResult({ ok: false, error: error?.message || 'Could not send the reset email.' }).catch(() => {})
        }
        return
      }
      if (type === 'signOut') {
        await signOutUser()
        return
      }
      if (type === 'deleteAccount') {
        const result = await deleteAccount()
        if (!result?.ok && alive) {
          GoodPhone.settingsResult({ ok: false, error: result?.error || 'Could not delete the account.' }).catch(() => {})
        }
        return
      }
      if (type === 'openMessages') {
        openMessages()
        return
      }
      if (type === 'profileSave') {
        const result = await updateAccount({
          displayName: String(event.displayName || ''),
          bio: String(event.bio || ''),
          bulletinTagline: String(event.tagline || ''),
          presence: String(event.presence || 'offline'),
          discoverable: Boolean(event.discoverable),
        })
        if (alive) GoodPhone.settingsResult({ ok: Boolean(result?.ok), error: result?.error || '' }).catch(() => {})
        return
      }
      if (type === 'privacySave') {
        const result = await updateAccount({
          visibility: event.visibility === 'private' ? 'private' : 'public',
          searchable: Boolean(event.searchable),
          showPals: ['everyone', 'pals', 'nobody'].includes(event.showPals) ? event.showPals : 'everyone',
        })
        if (alive) GoodPhone.settingsResult({ ok: Boolean(result?.ok), error: result?.error || '' }).catch(() => {})
        return
      }
      if (type === 'vaultAddPlace') {
        beginAddPlace()
        navigateRef.current('/maps')
        return
      }
      if (type === 'vaultCreateList') {
        const result = await createPinList(String(event.name || ''), { folder: String(event.folder || '') })
        if (alive) GoodPhone.settingsResult({ ok: Boolean(result?.ok), error: result?.error || '', message: result?.ok ? 'List created' : '' }).catch(() => {})
        return
      }
      if (type === 'vaultCreateFolder') {
        const result = await createVaultFolder(String(event.name || ''))
        if (alive) GoodPhone.settingsResult({ ok: Boolean(result?.ok), error: result?.error || '', message: result?.ok ? 'Folder created' : '' }).catch(() => {})
        return
      }
      if (type === 'vaultPin') {
        await updateSavedItem(String(event.id || ''), { pinned: Boolean(event.pinned) })
        return
      }
      if (type === 'vaultDelete') {
        await deleteSavedItem(String(event.id || ''))
        return
      }
      if (type === 'palAccept') {
        const row = requests.find((item) => item.id === event.id)
        const result = await answerRequest(row, true)
        if (!result?.ok && alive) GoodPhone.settingsResult({ ok: false, error: result?.error || 'Could not accept the request.' }).catch(() => {})
        return
      }
      if (type === 'palDecline') {
        const row = requests.find((item) => item.id === event.id)
        await answerRequest(row, false)
        return
      }
      if (type === 'palRemove') {
        await removePal(user?.uid, String(event.uid || ''))
        return
      }
      if (type === 'syncCustomization') {
        if (event.layout && typeof event.layout === 'object') {
          await updateAccount({ customization: event.layout })
        }
        return
      }
      if (type === 'replayCustomization') {
        navigateRef.current('/dashboard')
      }
    }

    push(snapshot(), true)

    GoodPhone.addListener('accountAction', handleAction)
      .then((handle) => {
        if (!alive) handle.remove()
        else listener = handle
      })
      .catch(() => {})

    return () => {
      alive = false
      if (listener) listener.remove()
      GoodPhone.dismissSettings().catch(() => {})
    }
    // The hook runs once for the life of the screen; the snapshot follows the stores.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot])

  // Every change in the account, the vault or the pal list reaches the native
  // screen without a reload.
  const payloadKey = JSON.stringify([
    authReady, user?.uid, user?.displayName, user?.emoji, user?.bio, user?.bulletinTagline,
    user?.presence, user?.discoverable, user?.visibility, user?.searchable, user?.showPals,
    user?.vaultLock?.hash, unread, vault.length, vault.map((row) => `${row.id}:${row.pinned ? 1 : 0}:${(row.tags || []).join(',')}`).join('|'),
    palKey, requestKey,
  ])
  useEffect(() => {
    if (!isNativeApp() || !presented.current) return
    GoodPhone.updateSettings({ data: snapshot() }).catch(() => {})
    // payloadKey captures everything the snapshot reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payloadKey])

  // A synced account layout reaches a new phone once the account is signed in.
  useEffect(() => {
    if (!isNativeApp() || !user?.customization) return
    let alive = true
    GoodPhone.getPrefs()
      .then((prefs) => {
        if (!alive || !prefs?.syncToAccount) return
        const local = {
          tabs: prefs.tabs, cards: prefs.cards, hiddenCards: prefs.hiddenCards,
          theme: prefs.theme, textSize: prefs.textSize,
        }
        const remote = user.customization
        if (JSON.stringify(local) === JSON.stringify({
          tabs: remote.tabs, cards: remote.cards, hiddenCards: remote.hiddenCards,
          theme: remote.theme, textSize: remote.textSize,
        })) return
        return GoodPhone.applyLayout({ layout: remote })
      })
      .catch(() => {})
    return () => { alive = false }
  }, [user?.uid, user?.customization])

  return null
}
