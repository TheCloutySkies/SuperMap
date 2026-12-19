import { initializeApp, getApp, getApps } from 'firebase/app'
import { getAuth, indexedDBLocalPersistence, initializeAuth } from 'firebase/auth'
import { getFirestore } from 'firebase/firestore'
import { getStorage } from 'firebase/storage'
import { isNativeApp } from '../../lib/nativePlatform'

const ENV = import.meta.env

export const firebaseConfig = {
  apiKey: ENV.VITE_FIREBASE_API_KEY,
  authDomain: ENV.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: ENV.VITE_FIREBASE_PROJECT_ID,
  storageBucket: ENV.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: ENV.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: ENV.VITE_FIREBASE_APP_ID,
}

export const firebaseReady = Boolean(
  firebaseConfig.apiKey &&
    firebaseConfig.authDomain &&
    firebaseConfig.projectId &&
    firebaseConfig.appId,
)

let firebaseSingleton = null

function createAuth(app) {
  if (isNativeApp()) {
    try {
      // The wrapper keeps the JS account between launches in IndexedDB; the
      // default in-memory persistence forgot it on every cold start.
      return initializeAuth(app, { persistence: indexedDBLocalPersistence })
    } catch {
      /* already initialised by the native auth plugin */
    }
  }
  return getAuth(app)
}

export function getAccountsFirebase() {
  if (!firebaseReady) return null
  if (!firebaseSingleton) {
    const app = getApps().length ? getApp() : initializeApp(firebaseConfig)
    firebaseSingleton = {
      app,
      auth: createAuth(app),
      db: getFirestore(app),
      // Photos and secure drops live in Storage; it stays null until the
      // bucket is configured, so text chat keeps working without it.
      storage: firebaseConfig.storageBucket ? getStorage(app) : null,
    }
  }
  return firebaseSingleton
}

/** Photos need the Storage bucket as well as the rest of the config. */
export const mediaReady = Boolean(firebaseReady && firebaseConfig.storageBucket)
