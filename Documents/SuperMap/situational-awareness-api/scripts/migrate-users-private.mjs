#!/usr/bin/env node
/**
 * Move the private half of a profile out of the world-readable document.
 *
 * `users/{uid}` used to hold `email` and `vaultLock` (the vault passcode hash)
 * next to the display fields, and every signed-in account could read it. This
 * copies both into `users/{uid}/private/profile` and deletes them from the
 * public doc. Run it before deploying the hardened firestore.rules; it uses the
 * Admin SDK, which bypasses rules, so it works either way and is safe to repeat.
 *
 *   FIREBASE_SERVICE_ACCOUNT='{"..."}' node scripts/migrate-users-private.mjs
 */
import { cert, initializeApp } from 'firebase-admin/app'
import { getFirestore, FieldValue } from 'firebase-admin/firestore'

const raw = process.env.FIREBASE_SERVICE_ACCOUNT
const projectId = process.env.FIREBASE_PROJECT_ID || 'good-palantir'
if (!raw) {
  console.error('[migrate] FIREBASE_SERVICE_ACCOUNT is missing')
  process.exit(1)
}

const app = initializeApp({ credential: cert(JSON.parse(raw)), projectId })
const db = getFirestore(app)

const PRIVATE_FIELDS = ['email', 'vaultLock']

try {
  const users = await db.collection('users').get()
  let moved = 0
  let cleaned = 0
  for (const userDoc of users.docs) {
    const data = userDoc.data() || {}
    const present = PRIVATE_FIELDS.filter((field) => data[field] !== undefined)
    if (present.length === 0) continue
    const patch = {}
    for (const field of present) patch[field] = data[field]
    patch.updatedAtMs = Date.now()
    if (present.some((field) => data[field] !== null)) {
      await userDoc.ref.collection('private').doc('profile').set(
        { ...patch, migratedAt: FieldValue.serverTimestamp() },
        { merge: true },
      )
      moved += 1
    }
    const strip = {}
    for (const field of present) strip[field] = FieldValue.delete()
    await userDoc.ref.set(strip, { merge: true })
    cleaned += 1
  }
  console.log(JSON.stringify({ users: users.size, moved, cleaned }))
  process.exit(0)
} catch (err) {
  console.error('[migrate] failed:', err.message)
  process.exit(1)
}
