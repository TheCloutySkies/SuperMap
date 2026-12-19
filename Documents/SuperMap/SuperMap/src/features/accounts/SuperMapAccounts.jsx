/* eslint-disable react-refresh/only-export-components */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react'
import XpBalloon from '../../components/xp/XpBalloon'
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  deleteUser,
  getRedirectResult,
  onAuthStateChanged,
  signInAnonymously,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
} from 'firebase/auth'
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  deleteField,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore'
import { firebaseReady, getAccountsFirebase } from './firebaseClient'
import { isNativeApp } from '../../lib/nativePlatform'
import { readVaultLock, setVaultUnlocked } from './vaultLock'
import { accountHandle, accountNumber, personHandle, personNumber } from './accountIdentity'
import { getModeVisibility, setModeVisibility } from './menuCatalog'
import { deleteOwnedContent, subscribeConversations } from './socialData'
import PublicProfile from './PublicProfile'
import './accounts.css'

function getFirebase() {
  return getAccountsFirebase()
}

/**
 * A phone never opens the popup Google sign-in asks for: Safari blocks it and
 * the iOS in-app browsers cannot show one at all. There the account page sends
 * the browser to Google and comes back with the result instead.
 */
function prefersRedirectSignIn() {
  if (typeof window === 'undefined') return false
  try {
    if (window.matchMedia('(max-width: 900px)').matches) return true
    if (window.matchMedia('(pointer: coarse)').matches) return true
  } catch { /* no matchMedia: keep the popup */ }
  return /iP(hone|ad|od)/.test(navigator.userAgent || '')
}

/**
 * Google sign-in inside the wrapper. A WKWebView cannot show the popup or
 * leave for Google and come back, so the native Google SDK shows its account
 * sheet and hands back tokens; the JS SDK then signs in with that credential
 * so profiles, saved items and delete-account keep reading `f.auth.currentUser`.
 */
async function signInGoogleNative(auth) {
  const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication')
  const result = await FirebaseAuthentication.signInWithGoogle()
  const idToken = result?.credential?.idToken
  if (!idToken) throw new Error('Google sign-in did not return a token.')
  const credential = GoogleAuthProvider.credential(idToken, result?.credential?.accessToken || undefined)
  await signInWithCredential(auth, credential)
}

/** Clear the native Google session too, or the next sign-in reuses it silently. */
async function signOutNativeGoogle() {
  if (!isNativeApp()) return
  try {
    const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication')
    await FirebaseAuthentication.signOut()
  } catch { /* the JS session is already cleared */ }
}

const AccountsContext = createContext(null)

export function useSuperMapAccount() {
  const value = useContext(AccountsContext)
  if (!value) throw new Error('useSuperMapAccount must be used inside <AccountsProvider>')
  return value
}

function uid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function signInProvider(fbUser) {
  if (!fbUser || fbUser.isAnonymous) return 'anonymous'
  const ids = new Set((fbUser.providerData || []).map((entry) => entry.providerId))
  if (ids.has('google.com')) return 'google'
  return 'password'
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">
      <path fill="#FFC107" d="M43.611 20.083H42V20H24v8h11.303c-1.649 4.657-6.08 8-11.303 8-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z" />
      <path fill="#FF3D00" d="M6.306 14.691l6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z" />
      <path fill="#4CAF50" d="M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238C29.211 35.091 26.715 36 24 36c-5.202 0-9.619-3.317-11.283-7.946l-6.522 5.025C9.505 39.556 16.227 44 24 44z" />
      <path fill="#1976D2" d="M43.611 20.083H42V20H24v8h11.303c-.792 2.237-2.231 4.166-4.087 5.571.001-.001.002-.001.003-.002l6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z" />
    </svg>
  )
}

function cleanTags(tags) {
  if (Array.isArray(tags)) return [...new Set(tags.map((t) => String(t).trim()).filter(Boolean))].slice(0, 12)
  if (typeof tags === 'string') return [...new Set(tags.split(',').map((t) => t.trim()).filter(Boolean))].slice(0, 12)
  return []
}

function sortVault(items) {
  return [...items].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1
    return (b.updatedAtMs || 0) - (a.updatedAtMs || 0)
  })
}

function friendlyAuthError(error) {
  const code = error?.code || ''
  if (code.includes('invalid-credential') || code.includes('wrong-password')) return 'Email or password is incorrect.'
  if (code.includes('user-not-found')) return 'No account exists for that email.'
  if (code.includes('email-already-in-use')) return 'That email is already registered.'
  if (code.includes('weak-password')) return 'Password must be at least 6 characters.'
  if (code.includes('invalid-email')) return 'Enter a valid email address.'
  if (code.includes('popup-closed')) return 'Google sign-in was closed.'
  if (code.includes('unauthorized-domain')) return 'Sign-in is not available from this site.'
  if (code.includes('requires-recent-login')) return 'Sign in again, then delete the account.'
  return error?.message || 'Authentication failed.'
}

const TYPE_META = {
  article: { label: 'Article', glyph: '▤' },
  place: { label: 'Place', glyph: '◈' },
  map: { label: 'Map recipe', glyph: '▦' },
  report: { label: 'Report', glyph: '✎' },
}

const LOCAL_KEY = 'supermap.accounts.local.v1'

function readLocal() {
  try {
    const raw = localStorage.getItem(LOCAL_KEY)
    if (!raw) return { user: null, vault: [], posts: [], replies: [], pinLists: [] }
    const parsed = JSON.parse(raw)
    return {
      account: parsed.account || null,
      user: parsed.user || null,
      vault: Array.isArray(parsed.vault) ? parsed.vault : [],
      posts: Array.isArray(parsed.posts) ? parsed.posts : [],
      replies: Array.isArray(parsed.replies) ? parsed.replies : [],
      pinLists: Array.isArray(parsed.pinLists) ? parsed.pinLists : [],
    }
  } catch {
    return { account: null, user: null, vault: [], posts: [], replies: [], pinLists: [] }
  }
}

function writeLocal(state) {
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify(state)) } catch { /* ignore */ }
}

function normalizeSavedItem(input, user) {
  const now = Date.now()
  return {
    id: input.id || uid(),
    ownerUid: user.uid,
    type: TYPE_META[input.type] ? input.type : 'place',
    title: String(input.title || 'Untitled').trim().slice(0, 180),
    summary: String(input.summary || '').trim().slice(0, 600),
    tags: cleanTags(input.tags),
    pinned: Boolean(input.pinned),
    sourceUrl: input.sourceUrl || null,
    location: input.location || null,
    payload: input.payload && typeof input.payload === 'object' ? input.payload : {},
    createdAtMs: input.createdAtMs || now,
    updatedAtMs: now,
  }
}

export function buildMapPrintRecipe({
  map,
  styleId = 'supermap',
  page = { size: 'letter', orientation: 'portrait' },
  frameMm = { width: 200, height: 240 },
  scaleDenominator = 25000,
  layers = [],
  overlays = [],
  extras = {},
} = {}) {
  const center = map?.getCenter?.()
  return {
    version: 1,
    kind: 'supermap.print.recipe',
    generatedAt: new Date().toISOString(),
    page,
    frameMm,
    scaleDenominator,
    center: center ? [center.lng, center.lat] : extras.center || [0, 0],
    zoom: map?.getZoom?.() ?? extras.zoom ?? 12,
    bearing: map?.getBearing?.() ?? extras.bearing ?? 0,
    pitch: map?.getPitch?.() ?? extras.pitch ?? 0,
    styleId,
    layers,
    overlays,
    ...extras,
  }
}

export function dispatchMapRecipe(recipe) {
  window.dispatchEvent(new CustomEvent('supermap:load-map-recipe', { detail: recipe }))
}

export function onMapRecipeRequest(callback) {
  const handler = (event) => callback(event.detail)
  window.addEventListener('supermap:load-map-recipe', handler)
  return () => window.removeEventListener('supermap:load-map-recipe', handler)
}

export function onOpenPlaceRequest(callback) {
  const handler = (event) => callback(event.detail)
  window.addEventListener('supermap:open-place', handler)
  return () => window.removeEventListener('supermap:open-place', handler)
}

export function AccountsProvider({ children }) {
  const [local, setLocal] = useState(readLocal)
  const [user, setUser] = useState(() => (firebaseReady ? null : readLocal().user))
  const [authReady, setAuthReady] = useState(!firebaseReady)
  const [overlay, setOverlay] = useState(null)
  const [toast, setToast] = useState(null)
  const [workspaceTab, setWorkspaceTab] = useState('profile')
  const [messengerOpen, setMessengerOpen] = useState(false)
  const [pendingMessages, setPendingMessages] = useState(false)
  const [nativeSignIn, setNativeSignIn] = useState(0)
  const [nativeSettingsOpen, setNativeSettingsOpen] = useState(false)
  const [messageDraft, setMessageDraft] = useState(null)
  const [unread, setUnread] = useState(0)
  const [remoteVault, setRemoteVault] = useState([])
  const [publicProfile, setPublicProfile] = useState(null)

  // The landing page is the only door that offers both forms, so it is the only
  // one that asks for the sign-up form by name. Every other door says "Sign in",
  // and now opens exactly that — it used to open the sign-up card.
  const openAuth = useCallback((mode) => {
    setOverlay(mode === 'signup' ? 'auth:signup' : 'auth')
  }, [])

  const vault = firebaseReady ? remoteVault : local.vault
  const pinLists = useMemo(
    () => vault.filter((item) => item?.payload?.kind === 'pin-list').map((item) => item.title).filter(Boolean),
    [vault],
  )

  const showToast = useCallback((next) => setToast({ id: uid(), ...next }), [])

  useEffect(() => {
    if (!firebaseReady) return undefined
    const f = getFirebase()
    return onAuthStateChanged(f.auth, async (fbUser) => {
      if (!fbUser) {
        setUser(null)
        setAuthReady(true)
        return
      }
      let stored = {}
      let privateProfile = {}
      try {
        const snap = await getDoc(doc(f.db, 'users', fbUser.uid))
        stored = snap.exists() ? snap.data() : {}
      } catch { stored = {} }
      // The email and the vault passcode hash live in users/{uid}/private/profile,
      // which only this account can read. `stored` is the fallback for a profile
      // saved before the split; the write below moves it and clears the copy.
      try {
        const snap = await getDoc(doc(f.db, 'users', fbUser.uid, 'private', 'profile'))
        privateProfile = snap.exists() ? snap.data() : {}
      } catch { privateProfile = {} }
      let adminClaim = false
      try {
        const token = await fbUser.getIdTokenResult()
        adminClaim = token?.claims?.admin === true
      } catch { adminClaim = false }
      const profile = {
        uid: fbUser.uid,
        email: fbUser.email || null,
        displayName: stored.displayName || fbUser.displayName || (fbUser.isAnonymous ? 'Anonymous' : (fbUser.email ? fbUser.email.split('@')[0] : 'Operator')),
        photoURL: fbUser.photoURL || null,
        emoji: stored.emoji || '◈',
        handle: stored.handle || accountHandle(fbUser.uid),
        accountNumber: stored.accountNumber || accountNumber(fbUser.uid),
        discoverable: stored.discoverable !== false && !fbUser.isAnonymous ? true : stored.discoverable === true,
        bio: String(stored.bio || '').slice(0, 280),
        bulletinTagline: String(stored.bulletinTagline || '').slice(0, 80),
        presence: ['online', 'away', 'busy', 'incognito', 'offline'].includes(stored.presence) ? stored.presence : 'offline',
        // Who may see this profile, whether the directory lists it, and who may
        // see its pal list. Defaults match B-02: public, searchable, everyone.
        visibility: stored.visibility === 'private' ? 'private' : 'public',
        searchable: stored.searchable !== false,
        showPals: ['everyone', 'pals', 'nobody'].includes(stored.showPals) ? stored.showPals : 'everyone',
        pals: Array.isArray(stored.pals) ? stored.pals.slice(0, 200) : [],
        anonymous: Boolean(fbUser.isAnonymous),
        provider: signInProvider(fbUser),
        isAdmin: adminClaim,
        // Once the private document exists it is the answer, even when it says
        // "no passcode": falling back to the old public field would bring back a
        // lock the owner had removed.
        vaultLock: Object.keys(privateProfile).length > 0
          ? readVaultLock(privateProfile)
          : readVaultLock(stored),
      }
      if (stored.modeVisibility && typeof stored.modeVisibility === 'object') {
        setModeVisibility({ ...getModeVisibility(), ...stored.modeVisibility })
      }
      try {
        // Anything saved before the split moves to the private document first, so
        // the public doc holds nothing private from this write on.
        if (privateProfile.vaultLock === undefined && stored.vaultLock !== undefined) {
          await setDoc(doc(f.db, 'users', fbUser.uid, 'private', 'profile'), {
            vaultLock: stored.vaultLock,
            ...(stored.email !== undefined ? { email: stored.email } : {}),
            updatedAtMs: Date.now(),
          }, { merge: true })
        }
        const publicDoc = {
          uid: profile.uid,
          displayName: profile.displayName,
          emoji: profile.emoji,
          handle: profile.handle,
          accountNumber: profile.accountNumber,
          discoverable: profile.discoverable,
          anonymous: profile.anonymous,
          provider: profile.provider,
          updatedAt: serverTimestamp(),
          updatedAtMs: Date.now(),
        }
        if (stored.email !== undefined) publicDoc.email = deleteField()
        if (stored.vaultLock !== undefined) publicDoc.vaultLock = deleteField()
        await setDoc(doc(f.db, 'users', fbUser.uid), publicDoc, { merge: true })
      } catch { /* profile write is non-blocking */ }
      setUser(profile)
      setAuthReady(true)
    })
  }, [])

  useEffect(() => {
    if (!firebaseReady) writeLocal(local)
  }, [local])

  // Back from Google on a phone. The popup flow answers where it was opened;
  // the redirect flow answers here, and a failure is worth saying out loud
  // rather than leaving the sign-in card sitting there with no reason.
  useEffect(() => {
    // The redirect flow is a browser page leaving and coming back; the wrapper
    // signs in with Google natively, so there is no result to collect.
    if (!firebaseReady || isNativeApp()) return undefined
    const f = getFirebase()
    let cancelled = false
    getRedirectResult(f.auth)
      .then((result) => {
        if (cancelled || !result?.user) return
        setOverlay(null)
        showToast({ tone: 'success', message: 'Signed in with Google' })
      })
      .catch((error) => {
        if (!cancelled) showToast({ tone: 'danger', message: friendlyAuthError(error) })
      })
    return () => { cancelled = true }
  }, [showToast])

  useEffect(() => {
    if (!firebaseReady || !user) return undefined
    const f = getFirebase()
    const q = query(collection(f.db, 'saved_items'), where('ownerUid', '==', user.uid))
    return onSnapshot(q, (snap) => {
      setRemoteVault(sortVault(snap.docs.map((d) => ({ id: d.id, ...d.data() }))))
    }, (error) => showToast({ tone: 'danger', message: error.message }))
  }, [user, showToast])

  useEffect(() => {
    if (!user?.uid) return undefined
    return subscribeConversations(user.uid, (rows) => {
      const count = rows.reduce((sum, row) => {
        if (row.box?.[user.uid] === 'deleted') return sum
        return sum + (Number(row.unread?.[user.uid]) || 0)
      }, 0)
      setUnread(count)
    })
  }, [user?.uid])

  const openLocalUser = useCallback((profile) => {
    setLocal((current) => ({ ...current, user: profile }))
    setUser(profile)
    setOverlay(null)
  }, [])

  const signUpEmail = useCallback(async (email, password, displayName) => {
    const f = getFirebase()
    const name = displayName || email.split('@')[0]
    if (!f) {
      const localUid = `local-${email.toLowerCase()}`
      const profile = { uid: localUid, email, displayName: name, handle: accountHandle(localUid), accountNumber: accountNumber(localUid), photoURL: null, provider: 'password', local: true }
      setLocal((current) => ({ ...current, account: profile, user: profile }))
      setUser(profile)
      setOverlay(null)
      showToast({ tone: 'info', message: 'Account saved on this device.' })
      return { ok: true }
    }
    try {
      const cred = await createUserWithEmailAndPassword(f.auth, email, password)
      if (displayName) await updateProfile(cred.user, { displayName })
      await setDoc(doc(f.db, 'users', cred.user.uid), {
        uid: cred.user.uid,
        displayName: name,
        handle: accountHandle(cred.user.uid),
        accountNumber: accountNumber(cred.user.uid),
        provider: 'password',
        createdAt: serverTimestamp(),
        createdAtMs: Date.now(),
        updatedAt: serverTimestamp(),
        updatedAtMs: Date.now(),
      }, { merge: true })
      setOverlay(null)
      return { ok: true }
    } catch (error) {
      return { ok: false, error: friendlyAuthError(error) }
    }
  }, [showToast])

  const signInEmail = useCallback(async (email, password) => {
    const f = getFirebase()
    if (!f) {
      const stored = readLocal()
      const existing = stored.account || stored.user
      if (existing?.email && existing.email.toLowerCase() === email.toLowerCase()) {
        openLocalUser(existing)
        return { ok: true }
      }
      // The card turns itself to its create form on this flag, so a visitor with
      // no account here is not left on a form that cannot succeed.
      return {
        ok: false,
        needsAccount: true,
        error: 'No account is kept in this browser for that email. Create one below.',
      }
    }
    try {
      await signInWithEmailAndPassword(f.auth, email, password)
      setOverlay(null)
      return { ok: true }
    } catch (error) {
      return { ok: false, error: friendlyAuthError(error) }
    }
  }, [openLocalUser])

  const signInGoogle = useCallback(async () => {
    const f = getFirebase()
    if (!f) return { ok: false, error: 'Google sign-in is unavailable.' }
    try {
      if (isNativeApp()) {
        await signInGoogleNative(f.auth)
        setOverlay(null)
        return { ok: true }
      }
      const provider = new GoogleAuthProvider()
      if (prefersRedirectSignIn()) {
        // This leaves the page; the answer is read by the effect below on return.
        await signInWithRedirect(f.auth, provider)
        return { ok: true }
      }
      await signInWithPopup(f.auth, provider)
      setOverlay(null)
      return { ok: true }
    } catch (error) {
      return { ok: false, error: friendlyAuthError(error) }
    }
  }, [])

  const signInAnonymous = useCallback(async () => {
    const f = getFirebase()
    if (!f) {
      const localUid = `local-anon-${uid()}`
      const profile = { uid: localUid, email: null, displayName: 'Anonymous', handle: accountHandle(localUid), accountNumber: accountNumber(localUid), emoji: '🎭', discoverable: false, anonymous: true, provider: 'anonymous', local: true }
      setLocal((current) => ({ ...current, account: profile, user: profile }))
      setUser(profile)
      setOverlay(null)
      return { ok: true }
    }
    try {
      const cred = await signInAnonymously(f.auth)
      await setDoc(doc(f.db, 'users', cred.user.uid), {
        uid: cred.user.uid,
        displayName: 'Anonymous',
        emoji: '🎭',
        handle: accountHandle(cred.user.uid),
        accountNumber: accountNumber(cred.user.uid),
        discoverable: false,
        anonymous: true,
        provider: 'anonymous',
        createdAt: serverTimestamp(),
        createdAtMs: Date.now(),
        updatedAt: serverTimestamp(),
        updatedAtMs: Date.now(),
      }, { merge: true })
      setOverlay(null)
      return { ok: true }
    } catch (error) {
      return { ok: false, error: friendlyAuthError(error) }
    }
  }, [])

  const updateAccount = useCallback(async (patch) => {
    const name = patch.displayName != null ? String(patch.displayName).trim().slice(0, 60) : user?.displayName
    const next = {
      ...user,
      displayName: name || user?.displayName || 'Anonymous',
      emoji: patch.emoji || user?.emoji || '◈',
      handle: user?.handle || accountHandle(user?.uid),
      accountNumber: user?.accountNumber || accountNumber(user?.uid),
      discoverable: patch.discoverable != null ? Boolean(patch.discoverable) : user?.discoverable !== false,
      bio: patch.bio != null ? String(patch.bio).trim().slice(0, 280) : (user?.bio || ''),
      bulletinTagline: patch.bulletinTagline != null ? String(patch.bulletinTagline).trim().slice(0, 80) : (user?.bulletinTagline || ''),
      presence: ['online', 'away', 'busy', 'incognito', 'offline'].includes(patch.presence)
        ? patch.presence
        : (user?.presence || 'offline'),
      // Privacy travels with the profile document so every device reads the
      // same answer. Anything unknown falls back to the stored value, then to
      // the open default.
      visibility: patch.visibility === 'private' || patch.visibility === 'public'
        ? patch.visibility
        : (user?.visibility === 'private' ? 'private' : 'public'),
      searchable: patch.searchable != null ? Boolean(patch.searchable) : user?.searchable !== false,
      showPals: ['everyone', 'pals', 'nobody'].includes(patch.showPals)
        ? patch.showPals
        : (['everyone', 'pals', 'nobody'].includes(user?.showPals) ? user.showPals : 'everyone'),
      customization: patch.customization && typeof patch.customization === 'object'
        ? patch.customization
        : (user?.customization || null),
    }
    setUser(next)
    if (!firebaseReady) {
      setLocal((current) => ({ ...current, user: next, account: { ...(current.account || {}), ...next } }))
      return { ok: true }
    }
    const f = getFirebase()
    try {
      if (f?.auth.currentUser && patch.displayName) await updateProfile(f.auth.currentUser, { displayName: next.displayName })
      const payload = {
        displayName: next.displayName,
        emoji: next.emoji,
        handle: next.handle,
        accountNumber: next.accountNumber,
        discoverable: next.discoverable,
        bio: next.bio,
        bulletinTagline: next.bulletinTagline,
        presence: next.presence,
        visibility: next.visibility,
        searchable: next.searchable,
        showPals: next.showPals,
        customization: next.customization || null,
        updatedAt: serverTimestamp(),
        updatedAtMs: Date.now(),
      }
      // Only a save that changes the menu prefs writes them: a profile edit on
      // one device used to carry its own copy over every other device's.
      if (Object.prototype.hasOwnProperty.call(patch, 'modeVisibility')) {
        payload.modeVisibility = patch.modeVisibility || getModeVisibility()
      }
      await setDoc(doc(f.db, 'users', user.uid), payload, { merge: true })
      return { ok: true }
    } catch (error) {
      return { ok: false, error: friendlyAuthError(error) }
    }
  }, [user])

  const setVaultLock = useCallback(async (lock) => {
    if (!user?.uid) return { ok: false, error: 'Sign in first.' }
    const nextLock = lock && (lock.digits === 4 || lock.digits === 6) && typeof lock.hash === 'string'
      ? { digits: lock.digits, hash: lock.hash }
      : null
    const next = { ...user, vaultLock: nextLock }
    setUser(next)
    setVaultUnlocked(user.uid, Boolean(nextLock))
    if (!firebaseReady) {
      setLocal((current) => ({ ...current, user: next, account: { ...(current.account || {}), ...next } }))
      return { ok: true }
    }
    const f = getFirebase()
    try {
      await setDoc(doc(f.db, 'users', user.uid, 'private', 'profile'), {
        vaultLock: nextLock || deleteField(),
        updatedAt: serverTimestamp(),
        updatedAtMs: Date.now(),
      }, { merge: true })
      return { ok: true }
    } catch (error) {
      return { ok: false, error: friendlyAuthError(error) }
    }
  }, [user])

  const deleteAccount = useCallback(async (typedName) => {
    if (!user) return { ok: false, error: 'Sign in first.' }
    const typed = String(typedName || '').trim().toLowerCase()
    const accepted = [user.displayName, personHandle(user), personNumber(user)]
      .map((value) => String(value || '').trim().toLowerCase())
      .filter(Boolean)
    if (!accepted.includes(typed)) {
      return { ok: false, error: 'Type your display name or username to confirm.' }
    }
    const f = getFirebase()
    try {
      if (f?.auth.currentUser) {
        await deleteOwnedContent(user.uid)
        const saved = await getDocs(query(collection(f.db, 'saved_items'), where('ownerUid', '==', user.uid)))
        await Promise.all(saved.docs.map((row) => deleteDoc(row.ref)))
        await deleteUser(f.auth.currentUser)
        await signOutNativeGoogle()
      }
      setLocal({ account: null, user: null, vault: [], posts: [], replies: [], pinLists: [] })
      setUser(null)
      setRemoteVault([])
      setOverlay(null)
      setPendingMessages(false)
      setNativeSettingsOpen(false)
      showToast({ tone: 'info', message: 'Account deleted' })
      return { ok: true }
    } catch (error) {
      return { ok: false, error: friendlyAuthError(error) }
    }
  }, [user, showToast])

  const clearPendingMessages = useCallback(() => setPendingMessages(false), [])

  /**
   * A visitor who is signed out and asks for Messages is sent to the native
   * Settings sign-in on the phone, not to the web sign-in card. The address
   * prompts the phone shell to open Settings; after sign-in the pending
   * Messenger opens once Settings closes.
   */
  const requestSignIn = useCallback(() => {
    setPendingMessages(true)
    if (isNativeApp()) {
      setOverlay(null)
      setNativeSettingsOpen(true)
      setNativeSignIn((count) => count + 1)
      return
    }
    setOverlay('auth')
  }, [])

  const openMessages = useCallback((person) => {
    // The messenger is its own window over the desktop, as it was on Windows XP,
    // so it opens where the visitor is. The Accounts window stays behind it and
    // is reached from the Start menu instead of being opened on the way.
    if (!user) {
      // Signing in first should open the messenger the visitor asked for.
      requestSignIn()
      return
    }
    // A person opens that conversation; a bare call from the tray leaves the
    // conversation the visitor already has open alone.
    if (person) setMessageDraft(person)
    setOverlay(null)
    setMessengerOpen(true)
  }, [user, requestSignIn])

  const closeMessages = useCallback(() => setMessengerOpen(false), [])

  useEffect(() => {
    if (!user || !pendingMessages) return undefined
    // On the phone the Messenger waits for the native Settings screen to close,
    // so it never opens on top of the sign-in controls.
    if (isNativeApp() && nativeSettingsOpen) return undefined
    const timer = setTimeout(() => {
      setPendingMessages(false)
      setOverlay(null)
      setMessengerOpen(true)
    }, 0)
    return () => clearTimeout(timer)
  }, [user, pendingMessages, nativeSettingsOpen])

  useEffect(() => {
    const onOpen = (event) => {
      const person = event.detail
      if (!person?.uid) return
      if (!user) {
        requestSignIn()
        if (!isNativeApp()) showToast({ tone: 'info', message: 'Sign in to message people' })
        return
      }
      openMessages(person)
    }
    window.addEventListener('supermap:open-messages', onOpen)
    return () => window.removeEventListener('supermap:open-messages', onOpen)
  }, [user, openMessages, requestSignIn, showToast])

  const beginAddPlace = useCallback(() => {
    sessionStorage.setItem('supermap.vault-place', '1')
    sessionStorage.setItem('supermap.one-shot-pin', '1')
    window.dispatchEvent(new CustomEvent('supermap:begin-pin'))
    setOverlay(null)
  }, [])

  const signOutUser = useCallback(async () => {
    const f = getFirebase()
    // The screen is what the visitor asked to leave, so it clears whatever the
    // server says: a failed sign-out call (offline, a stale token) used to leave
    // the account page looking signed in.
    let reached = true
    if (f) {
      try {
        await signOut(f.auth)
      } catch {
        reached = false
      }
    } else {
      setLocal((s) => ({ ...s, user: null }))
    }
    await signOutNativeGoogle()
    setRemoteVault([])
    setUser(null)
    setMessengerOpen(false)
    setPendingMessages(false)
    setNativeSettingsOpen(false)
    setOverlay(null)
    if (!reached) showToast({ tone: 'danger', message: 'Signed out on this device; the server could not be reached.' })
  }, [showToast])

  const createSavedItem = useCallback(async (input) => {
    if (!user) {
      setOverlay('auth')
      return { ok: false, needsAuth: true }
    }
    const item = normalizeSavedItem(input, user)
    const f = getFirebase()
    if (f) {
      try {
        await setDoc(doc(f.db, 'saved_items', item.id), { ...item, updatedAt: serverTimestamp(), createdAt: serverTimestamp() })
        showToast({ tone: 'success', message: `Saved “${item.title}”` })
        return { ok: true, id: item.id, item }
      } catch (error) {
        showToast({ tone: 'danger', message: error.message })
        return { ok: false, error }
      }
    }
    setLocal((s) => ({ ...s, vault: sortVault([item, ...(s.vault || [])]) }))
    showToast({ tone: 'success', message: `Saved “${item.title}” on this device` })
    return { ok: true, id: item.id, item }
  }, [user, showToast])

  useEffect(() => {
    const onVaultPlace = async (event) => {
      const detail = event.detail || {}
      if (!user) return
      await createSavedItem({
        type: 'place',
        title: detail.title || 'Place',
        summary: '',
        location: { lat: Number(detail.lat), lon: Number(detail.lon) },
      })
    }
    window.addEventListener('supermap:vault-place', onVaultPlace)
    return () => window.removeEventListener('supermap:vault-place', onVaultPlace)
  }, [user, createSavedItem])

  const saveMapPin = useCallback(async ({ id, title, icon, listName, notes, lat, lon, url, image, summary, mediaKind, geometry, label, category, sidc }) => {
    if (!user) {
      setOverlay('auth')
      return { ok: false, needsAuth: true }
    }
    const latitude = Number(lat)
    const longitude = Number(lon)
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return { ok: false, error: 'Missing location' }
    const existing = vault.find((row) => row.id === id)
    const item = normalizeSavedItem({
      id,
      type: 'place',
      title: title || 'Pinned place',
      summary: summary || notes || '',
      location: { lat: latitude, lon: longitude },
      payload: {
        icon: icon || '📍',
        listName: listName || 'General',
        kind: geometry && geometry.type !== 'Point' ? 'shape' : 'map-pin',
        url: url || '',
        image: image || '',
        summary: summary || notes || '',
        mediaKind: mediaKind || '',
        category: category || '',
        sidc: sidc || '',
        label: label || '',
        ...(geometry ? { geometry } : {}),
      },
      createdAtMs: existing?.createdAtMs,
    }, user)
    const f = getFirebase()
    if (f) {
      try {
        await setDoc(doc(f.db, 'saved_items', item.id), {
          ...item,
          updatedAt: serverTimestamp(),
          ...(existing ? {} : { createdAt: serverTimestamp() }),
        }, { merge: true })
        showToast({ tone: 'success', message: `Saved “${item.title}”` })
        return { ok: true, id: item.id }
      } catch (error) {
        showToast({ tone: 'danger', message: error.message })
        return { ok: false, error }
      }
    }
    setLocal((s) => {
      const rows = s.vault || []
      const exists = rows.some((row) => row.id === item.id)
      const next = exists ? rows.map((row) => (row.id === item.id ? { ...row, ...item } : row)) : [item, ...rows]
      return { ...s, vault: sortVault(next) }
    })
    showToast({ tone: 'success', message: `Saved “${item.title}” on this device` })
    return { ok: true, id: item.id }
  }, [user, vault, showToast])

  const createPinList = useCallback(async (name, extra = {}) => {
    const clean = String(name || '').trim().slice(0, 80)
    if (!clean) return { ok: false }
    if (!user) {
      setOverlay('auth')
      return { ok: false, needsAuth: true }
    }
    if (pinLists.some((entry) => entry.toLowerCase() === clean.toLowerCase())) return { ok: true, name: clean }
    const item = normalizeSavedItem({
      id: `list-${uid()}`,
      type: 'map',
      title: clean,
      summary: '',
      payload: {
        kind: 'pin-list',
        folder: String(extra?.folder || '').trim().slice(0, 80),
        icon: String(extra?.icon || '📋').slice(0, 16),
      },
    }, user)
    const f = getFirebase()
    if (f) {
      try {
        await setDoc(doc(f.db, 'saved_items', item.id), { ...item, updatedAt: serverTimestamp(), createdAt: serverTimestamp() })
        return { ok: true, name: clean, id: item.id }
      } catch (error) {
        showToast({ tone: 'danger', message: error.message })
        return { ok: false, error }
      }
    }
    setLocal((s) => ({ ...s, vault: sortVault([item, ...(s.vault || [])]) }))
    return { ok: true, name: clean, id: item.id }
  }, [user, pinLists, showToast])

  const createVaultFolder = useCallback(async (name, icon = '📁') => {
    const clean = String(name || '').trim().slice(0, 80)
    if (!clean) return { ok: false }
    if (!user) {
      setOverlay('auth')
      return { ok: false, needsAuth: true }
    }
    const item = normalizeSavedItem({
      id: `folder-${uid()}`,
      type: 'map',
      title: clean,
      summary: '',
      payload: { kind: 'vault-folder', icon: String(icon || '📁').slice(0, 16) },
    }, user)
    const f = getFirebase()
    if (f) {
      try {
        await setDoc(doc(f.db, 'saved_items', item.id), { ...item, updatedAt: serverTimestamp(), createdAt: serverTimestamp() })
        return { ok: true, name: clean, id: item.id }
      } catch (error) {
        showToast({ tone: 'danger', message: error.message })
        return { ok: false, error }
      }
    }
    setLocal((s) => ({ ...s, vault: sortVault([item, ...(s.vault || [])]) }))
    return { ok: true, name: clean, id: item.id }
  }, [user, showToast])

  const deleteSavedItem = useCallback(async (id) => {
    const f = getFirebase()
    if (f) {
      try { await deleteDoc(doc(f.db, 'saved_items', id)) } catch (error) {
        const code = String(error?.code || '')
        if (code !== 'permission-denied' && code !== 'not-found') {
          showToast({ tone: 'danger', message: error.message })
          return { ok: false }
        }
      }
    } else {
      setLocal((s) => ({ ...s, vault: (s.vault || []).filter((item) => item.id !== id) }))
    }
    return { ok: true }
  }, [showToast])

  const updateSavedItem = useCallback(async (id, patch) => {
    const f = getFirebase()
    if (f) {
      try {
        await updateDoc(doc(f.db, 'saved_items', id), { ...patch, updatedAt: serverTimestamp(), updatedAtMs: Date.now() })
      } catch (error) {
        showToast({ tone: 'danger', message: error.message })
        return { ok: false }
      }
    } else {
      setLocal((s) => ({
        ...s,
        vault: sortVault((s.vault || []).map((item) => (item.id === id ? { ...item, ...patch, updatedAtMs: Date.now() } : item))),
      }))
    }
    return { ok: true }
  }, [showToast])

  const openPublicProfile = useCallback((person) => {
    if (!person?.uid) return
    setPublicProfile({
      uid: person.uid,
      displayName: person.displayName || person.authorName || '',
      emoji: person.emoji || person.authorEmoji || '◈',
      handle: person.handle || '',
      accountNumber: person.accountNumber || '',
      bio: person.bio || '',
      presence: person.presence,
      bulletinTagline: person.bulletinTagline || person.authorTagline || '',
      visibility: person.visibility === 'private' ? 'private' : 'public',
      searchable: person.searchable !== false,
      showPals: ['everyone', 'pals', 'nobody'].includes(person.showPals) ? person.showPals : 'everyone',
      pals: Array.isArray(person.pals) ? person.pals : [],
      isSelf: person.uid === user?.uid,
    })
  }, [user?.uid])

  const closePublicProfile = useCallback(() => setPublicProfile(null), [])

  const value = {
    firebaseReady,
    authReady,
    user,
    overlay,
    setOverlay,
    openAuth,
    toast,
    setToast,
    showToast,
    vault,
    pinLists,
    workspaceTab,
    setWorkspaceTab,
    messageDraft,
    unread,
    signInEmail,
    signUpEmail,
    signInGoogle,
    signInAnonymous,
    signOutUser,
    updateAccount,
    deleteAccount,
    requestSignIn,
    clearPendingMessages,
    nativeSignIn,
    nativeSettingsOpen,
    setNativeSettingsOpen,
    openMessages,
    closeMessages,
    messengerOpen,
    beginAddPlace,
    createSavedItem,
    saveMapPin,
    createPinList,
    createVaultFolder,
    setVaultLock,
    updateSavedItem,
    deleteSavedItem,
    publicProfile,
    openPublicProfile,
    closePublicProfile,
  }

  return <AccountsContext.Provider value={value}>{children}</AccountsContext.Provider>
}

export function SaveToSuperMapButton({
  type = 'place',
  title,
  summary = '',
  tags = [],
  payload,
  getPayload,
  label = 'Save',
  className = '',
}) {
  const { createSavedItem, user, setOverlay } = useSuperMapAccount()
  const [busy, setBusy] = useState(false)
  return (
    <button
      type="button"
      className={`sm-save-btn ${className}`}
      disabled={busy}
      onClick={async () => {
        if (!user) {
          setOverlay('auth')
          return
        }
        setBusy(true)
        const resolved = typeof getPayload === 'function' ? getPayload() : payload || {}
        await createSavedItem({ type, title, summary, tags, payload: resolved })
        setBusy(false)
      }}
    >
      {busy ? 'Saving…' : label}
    </button>
  )
}

export function SaveMapRecipeButton(props) {
  const resolve = () => {
    if (props.recipe) return props.recipe
    if (typeof props.getRecipe === 'function') return props.getRecipe()
    return buildMapPrintRecipe(props)
  }
  return (
    <SaveToSuperMapButton
      type="map"
      title={props.title || 'Current print layout'}
      summary={props.summary || 'Saved as a recipe. The PDF is regenerated locally.'}
      tags={props.tags || ['print', 'recipe']}
      getPayload={resolve}
      label={props.label || 'Save recipe'}
      className={props.className || ''}
    />
  )
}

export function AccountsOverlay() {
  const { overlay, publicProfile, closePublicProfile, toast, setToast } = useSuperMapAccount()

  // 'auth:signup' is the one door that asks for the create form; 'auth' is
  // every door labelled "Sign in".
  const authOpen = overlay === 'auth' || overlay === 'auth:signup'

  return (
    <>
      {authOpen ? (
        // The key is the overlay value, so a door that asks for the other form
        // while the card is already up opens that form instead of leaving the
        // one it mounted with.
        <AuthModal key={overlay} initialMode={overlay === 'auth:signup' ? 'signup' : 'signin'} />
      ) : null}
      {publicProfile ? <PublicProfile seed={publicProfile} onClose={closePublicProfile} /> : null}
      <XpBalloon toast={toast} onClose={() => setToast(null)} />
    </>
  )
}

function AuthModal({ initialMode }) {
  const { setOverlay } = useSuperMapAccount()
  const close = useCallback(() => setOverlay(null), [setOverlay])

  // The card is a sheet, so a click outside it and Escape close it, as they do
  // on a public profile. A sheet that only its own button could dismiss already
  // held the page: the Start menu opens under it, so the click landed on the
  // scrim and Start looked broken.
  useEffect(() => {
    function onKey(event) {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [close])

  return (
    <div
      className="sm-modal-scrim"
      role="dialog"
      aria-modal="true"
      onClick={(event) => { if (event.target === event.currentTarget) close() }}
    >
      <AuthPanel initialMode={initialMode} onClose={close} />
    </div>
  )
}

/**
 * The sign-in card without its scrim. The desktop opens it in a modal; a phone
 * shows it in place on the Account tab, because the phone shell has no Start
 * menu to open it from. `onClose` is passed only where there is something to
 * close, so the in-page card has no close button.
 *
 * There are no tabs here on purpose: a tab labelled "Sign in" above a button
 * labelled "Sign in" reads as two ways to do the same thing, and a click that
 * only moved the tab looked like a click that did nothing. One form, one
 * submit, and one line that swaps which form it is.
 */
export function AuthPanel({ onClose, initialMode = 'signin' }) {
  const { signInEmail, signUpEmail, signInGoogle, signInAnonymous, firebaseReady } = useSuperMapAccount()
  const [mode, setMode] = useState(initialMode === 'signup' ? 'signup' : 'signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const creating = mode === 'signup'

  function switchMode(next) {
    setMode(next)
    setError('')
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    setBusy(true)
    const result = mode === 'signin'
      ? await signInEmail(email.trim(), password)
      : await signUpEmail(email.trim(), password, displayName.trim())
    setBusy(false)
    if (result.ok) return
    // No account here for that email: the same form can make one, and the
    // email typed above is what it needs.
    if (result.needsAccount) setMode('signup')
    setError(result.error || 'Authentication failed.')
  }

  return (
    <div className="sm-auth-card">
      {onClose ? (
        <button type="button" className="sm-modal-close" onClick={onClose} aria-label="Close">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
      ) : null}
      <div className="sm-auth-brand">
        <span className="sm-auth-mark">◈</span>
        <div>
          <h2>Good Palantir Membership</h2>
          <p className="sm-auth-free">Don't worry it's 100% free.</p>
        </div>
      </div>
      <p className="sm-auth-mode">
        {creating
          ? 'New account — pick a name, and the email signs you back in.'
          : 'Sign in to the account you already have.'}
      </p>
      <form onSubmit={handleSubmit} className="sm-auth-form">
        {creating ? (
          <label>
            Display name
            <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Callsign or name" autoComplete="nickname" />
          </label>
        ) : null}
        <label>
          Email
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" />
        </label>
        <label>
          Password
          <input type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" autoComplete={creating ? 'new-password' : 'current-password'} />
        </label>
        {error ? <p className="sm-auth-error">{error}</p> : null}
        <button type="submit" className="sm-primary-btn" disabled={busy}>
          {busy ? 'Working…' : creating ? 'Create account' : 'Sign in'}
        </button>
        <button type="button" className="sm-auth-switch" onClick={() => switchMode(creating ? 'signin' : 'signup')}>
          {creating ? 'Already have an account? Sign in' : 'New here? Create an account'}
        </button>
      </form>
      {firebaseReady ? (
        <button type="button" className="sm-google-btn" onClick={async () => {
          setError('')
          const result = await signInGoogle()
          if (!result.ok) setError(result.error || 'Google sign-in failed.')
        }}>
          <GoogleMark />
          Continue with Google
        </button>
      ) : (
        // Nothing to press that cannot work: Google sign-in is a Firebase
        // feature, and this copy has no Firebase project behind it.
        <p className="sm-auth-hint">Google sign-in needs a Firebase project. Here an account is kept in this browser.</p>
      )}
      <button type="button" className="sm-ghost-btn sm-anon-btn" onClick={async () => {
        setError('')
        const result = await signInAnonymous()
        if (!result.ok) setError(result.error || 'Anonymous sign-in failed.')
      }}>
        Continue without an email
      </button>
    </div>
  )
}

function Toast() {
  const { toast, setToast } = useSuperMapAccount()
  useEffect(() => {
    if (!toast) return undefined
    const timer = setTimeout(() => setToast(null), 5000)
    return () => clearTimeout(timer)
  }, [toast, setToast])
  if (!toast) return null
  return (
    <div className={`sm-toast sm-toast-${toast.tone || 'info'}`} role="status">
      <span>{toast.message}</span>
      <button type="button" className="sm-toast-close" onClick={() => setToast(null)} aria-label="Dismiss">×</button>
    </div>
  )
}
