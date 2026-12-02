#!/usr/bin/env node
/**
 * Write the three starter boards once, with the Admin SDK.
 *
 * A browser used to seed them, which meant any signed-in account could create a
 * board claiming `createdBy: 'starter'`. The rules no longer accept that, so the
 * boards are seeded here instead: safe to repeat, and it never overwrites a
 * board somebody already owns.
 *
 *   FIREBASE_SERVICE_ACCOUNT='{"..."}' node scripts/seed-starter-boards.mjs
 */
import { cert, initializeApp } from 'firebase-admin/app'
import { getFirestore, FieldValue } from 'firebase-admin/firestore'

const raw = process.env.FIREBASE_SERVICE_ACCOUNT
const projectId = process.env.FIREBASE_PROJECT_ID || 'good-palantir'
if (!raw) {
  console.error('[seed-boards] FIREBASE_SERVICE_ACCOUNT is missing')
  process.exit(1)
}

// Kept in step with STARTER_BOARDS in src/features/accounts/menuCatalog.js.
const STARTER_BOARDS = [
  { id: 'general', name: 'General', description: 'Anything that does not belong in a narrower group.', emoji: '📌' },
  { id: 'field-notes', name: 'Field notes', description: 'Places, weather, and what you saw on the map.', emoji: '⌖' },
  { id: 'site-help', name: 'Site help', description: 'Something broken, confusing, or missing.', emoji: '⚙' },
]

const app = initializeApp({ credential: cert(JSON.parse(raw)), projectId })
const db = getFirestore(app)

try {
  const created = []
  for (const board of STARTER_BOARDS) {
    const ref = db.doc(`boards/${board.id}`)
    const snap = await ref.get()
    if (snap.exists) continue
    await ref.set({
      ...board,
      createdBy: 'starter',
      threadCount: 0,
      createdAtMs: Date.now(),
      createdAt: FieldValue.serverTimestamp(),
    })
    created.push(board.id)
  }
  console.log(JSON.stringify({ created }))
  process.exit(0)
} catch (err) {
  console.error('[seed-boards] failed:', err.message)
  process.exit(1)
}
