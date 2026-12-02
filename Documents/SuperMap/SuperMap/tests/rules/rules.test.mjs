/**
 * The security properties of firestore.rules, asserted against the emulator.
 *
 * Every case here is one of the holes the audit named, or the behaviour that has
 * to keep working for the board and the chat to stay usable. Run it with
 * `npm run test:rules` from Documents/SuperMap/SuperMap.
 */
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing'
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  setDoc,
  updateDoc,
} from 'firebase/firestore'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const RULES = fs.readFileSync(path.resolve(HERE, '../../firestore.rules'), 'utf8')

let env
// One context and one Firestore instance per account, built on first use and
// reused: asking a context for a second instance re-connects the emulator, which
// the client refuses once the first operation has run.
const contexts = {}
const dbs = {}

function makeContext(name) {
  switch (name) {
    case 'attacker':
      return env.authenticatedContext('attacker-uid', { email: 'attacker@example.com', email_verified: true })
    case 'owner':
      return env.authenticatedContext('owner-uid', { email: 'owner@example.com', email_verified: true })
    case 'claimAdmin':
      return env.authenticatedContext('admin-uid', { admin: true, email: 'someone@example.com', email_verified: true })
    case 'emailFallbackAdmin':
      return env.authenticatedContext('fallback-uid', { email: 'lonnie034@gmail.com', email_verified: true })
    case 'unverifiedOwnerEmail':
      return env.authenticatedContext('fake-uid', { email: 'lonnie034@gmail.com', email_verified: false })
    case 'guest':
      return env.authenticatedContext('guest-uid', {
        firebase: { sign_in_provider: 'anonymous' },
        sign_in_provider: 'anonymous',
        email_verified: false,
      })
    case 'memberB':
      return env.authenticatedContext('b-uid', { email: 'b@example.com', email_verified: true })
    case 'anyone':
      return env.unauthenticatedContext()
    default:
      throw new Error(`unknown account ${name}`)
  }
}

function dbFor(name) {
  if (!dbs[name]) {
    if (!contexts[name]) contexts[name] = makeContext(name)
    dbs[name] = contexts[name].firestore()
  }
  return dbs[name]
}

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-supermap-rules',
    firestore: { rules: RULES },
  })
})

after(async () => {
  if (env) await env.cleanup()
})

beforeEach(async () => {
  await env.clearFirestore()
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore()
    await setDoc(doc(db, 'users/owner-uid'), {
      uid: 'owner-uid',
      displayName: 'Victim',
      handle: '@victim',
      discoverable: true,
    })
    await setDoc(doc(db, 'users/owner-uid/private/profile'), {
      email: 'victim@example.com',
      vaultLock: { digits: 4, hash: 'a'.repeat(64) },
    })
    await setDoc(doc(db, 'boards/owner-board'), {
      name: 'Owner board',
      description: 'Mine.',
      emoji: '▤',
      createdBy: 'owner-uid',
      threadCount: 0,
    })
    await setDoc(doc(db, 'threads/owner-thread'), {
      boardId: 'owner-board',
      title: 'Owner thread',
      body: 'First post.',
      authorUid: 'owner-uid',
      replyCount: 0,
    })
    await setDoc(doc(db, 'bans/banned-uid'), { uid: 'banned-uid', active: true, reason: 'spam' })
    await setDoc(doc(db, 'reports/report-1'), { reporterUid: 'owner-uid', reason: 'broken', note: 'typo' })
    await setDoc(doc(db, 'conversations/a__b'), { memberUids: ['a-uid', 'b-uid'], members: {} })
    await setDoc(doc(db, 'conversations/guest__b'), { memberUids: ['b-uid', 'guest-uid'], members: {} })
    await setDoc(doc(db, 'secure_drops/drop-1'), { expiresAtMs: Date.now() + 60000 })
  })
})

test('the directory is readable, the private profile is not', async () => {
  const db = dbFor('attacker')
  const publicDoc = await assertSucceeds(getDoc(doc(db, 'users/owner-uid')))
  assert.equal(publicDoc.exists(), true)
  await assertFails(getDoc(doc(db, 'users/owner-uid/private/profile')))
})

test('nobody can park an email or a vault hash in the public document', async () => {
  const db = dbFor('owner')
  await assertFails(setDoc(doc(db, 'users/owner-uid'), {
    uid: 'owner-uid',
    vaultLock: { digits: 4, hash: 'b'.repeat(64) },
  }, { merge: true }))
  await assertFails(setDoc(doc(db, 'users/owner-uid'), {
    uid: 'owner-uid',
    email: 'victim@example.com',
  }, { merge: true }))
  await assertFails(setDoc(doc(db, 'users/owner-uid'), {
    uid: 'owner-uid',
    admin: true,
  }, { merge: true }))
  await assertSucceeds(setDoc(doc(db, 'users/owner-uid'), {
    uid: 'owner-uid',
    displayName: 'Victim',
    bio: 'Analyst',
  }, { merge: true }))
})

test('the private profile belongs to its owner', async () => {
  await assertSucceeds(setDoc(doc(dbFor('owner'), 'users/owner-uid/private/profile'), {
    vaultLock: null,
  }, { merge: true }))
  await assertFails(setDoc(doc(dbFor('attacker'), 'users/owner-uid/private/profile'), {
    email: 'attacker@example.com',
  }, { merge: true }))
})

test('a stranger cannot edit another profile', async () => {
  await assertFails(setDoc(doc(dbFor('attacker'), 'users/owner-uid'), {
    uid: 'owner-uid',
    displayName: 'Hijacked',
  }, { merge: true }))
})

test('a board cannot be renamed, adopted or deleted by a stranger', async () => {
  const db = dbFor('attacker')
  await assertFails(updateDoc(doc(db, 'boards/owner-board'), { name: 'Hijacked' }))
  // Flipping createdBy used to work and made the delete rule pass.
  await assertFails(updateDoc(doc(db, 'boards/owner-board'), { createdBy: 'attacker-uid' }))
  await assertFails(deleteDoc(doc(db, 'boards/owner-board')))
})

test('a new thread may only bump the board counters', async () => {
  const db = dbFor('attacker')
  // The client sends an increment, not a number: the rule has to see the result.
  await assertSucceeds(updateDoc(doc(db, 'boards/owner-board'), {
    threadCount: increment(1),
    lastPostAtMs: Date.now(),
    lastAuthorName: 'Attacker',
    lastAuthorUid: 'attacker-uid',
    lastEmoji: '◈',
    lastTitle: 'Hello',
  }))
  await assertFails(updateDoc(doc(db, 'boards/owner-board'), {
    threadCount: 1,
    name: 'Renamed',
  }))
  await assertFails(updateDoc(doc(db, 'boards/owner-board'), { threadCount: 99 }))
})

test('no board may claim to be a starter board', async () => {
  await assertFails(setDoc(doc(dbFor('attacker'), 'boards/general'), {
    name: 'General',
    description: 'Fake official board.',
    emoji: '📌',
    createdBy: 'starter',
    threadCount: 0,
  }))
  await assertSucceeds(setDoc(doc(dbFor('attacker'), 'boards/attacker-board'), {
    name: 'Mine',
    description: 'A board of my own.',
    emoji: '▤',
    createdBy: 'attacker-uid',
    threadCount: 0,
  }))
})

test('a thread title belongs to its author, a reply only bumps the counters', async () => {
  const db = dbFor('attacker')
  await assertFails(updateDoc(doc(db, 'threads/owner-thread'), { title: 'Hijacked' }))
  await assertFails(updateDoc(doc(db, 'threads/owner-thread'), { authorUid: 'attacker-uid' }))
  await assertFails(deleteDoc(doc(db, 'threads/owner-thread')))
  await assertSucceeds(updateDoc(doc(db, 'threads/owner-thread'), {
    replyCount: increment(1),
    lastPostAtMs: Date.now(),
    lastAuthorName: 'Attacker',
    lastAuthorUid: 'attacker-uid',
    lastEmoji: '◈',
  }))
  await assertSucceeds(updateDoc(doc(dbFor('owner'), 'threads/owner-thread'), {
    title: 'Edited by its author',
    sticky: true,
  }))
})

test('a ban row is the account it belongs to and an admin, never a list', async () => {
  await assertSucceeds(getDoc(doc(dbFor('attacker'), 'bans/attacker-uid')))
  await assertFails(getDoc(doc(dbFor('attacker'), 'bans/banned-uid')))
  await assertFails(getDocs(query(collection(dbFor('attacker'), 'bans'), limit(10))))
  await assertFails(setDoc(doc(dbFor('attacker'), 'bans/banned-uid'), { active: false }, { merge: true }))
  await assertSucceeds(getDocs(query(collection(dbFor('claimAdmin'), 'bans'), limit(10))))
})

test('a report can be filed by an account and is read by an admin', async () => {
  await assertSucceeds(setDoc(doc(dbFor('attacker'), 'reports/r-new'), {
    reporterUid: 'attacker-uid',
    reason: 'broken',
    note: 'The score looks off.',
  }))
  await assertFails(getDoc(doc(dbFor('attacker'), 'reports/report-1')))
  await assertFails(getDoc(doc(dbFor('unverifiedOwnerEmail'), 'reports/report-1')))
  await assertSucceeds(getDoc(doc(dbFor('claimAdmin'), 'reports/report-1')))
})

test('admin is the claim, with the verified email as the first-deploy fallback', async () => {
  const action = { type: 'setAdmin', targetUid: 'someone', status: 'pending' }
  await assertFails(setDoc(doc(dbFor('unverifiedOwnerEmail'), 'admin_actions/a-fake'), action))
  await assertFails(setDoc(doc(dbFor('attacker'), 'admin_actions/a-attacker'), action))
  await assertSucceeds(setDoc(doc(dbFor('claimAdmin'), 'admin_actions/a-claim'), action))
  await assertSucceeds(setDoc(doc(dbFor('emailFallbackAdmin'), 'admin_actions/a-fallback'), action))
})

test('a guest reads but cannot post on the public surfaces', async () => {
  const db = dbFor('guest')
  await assertSucceeds(getDocs(query(collection(db, 'boards'), limit(10))))
  await assertFails(setDoc(doc(db, 'boards/guest-board'), {
    name: 'Guest board',
    description: 'Should be refused.',
    emoji: '▤',
    createdBy: 'guest-uid',
    threadCount: 0,
  }))
  await assertFails(setDoc(doc(db, 'threads/th-guest'), {
    boardId: 'owner-board',
    title: 'Guest thread',
    body: 'Should be refused.',
    authorUid: 'guest-uid',
  }))
  await assertFails(setDoc(doc(db, 'posts/p-guest'), {
    threadId: 'owner-thread',
    body: 'Should be refused.',
    authorUid: 'guest-uid',
  }))
  await assertFails(setDoc(doc(db, 'profile_posts/pp-guest'), {
    ownerUid: 'guest-uid',
    title: 'Should be refused.',
    type: 'thought',
  }))
  await assertFails(setDoc(doc(db, 'reports/r-guest'), {
    reporterUid: 'guest-uid',
    reason: 'broken',
    note: 'Should be refused.',
  }))
})

test('a guest keeps the vault, the chat and the cases', async () => {
  const db = dbFor('guest')
  await assertSucceeds(setDoc(doc(db, 'saved_items/item-1'), {
    ownerUid: 'guest-uid',
    type: 'place',
    title: 'Saved place',
    createdAtMs: Date.now(),
  }))
  await assertSucceeds(setDoc(doc(db, 'conversations/guest__b'), {
    memberUids: ['b-uid', 'guest-uid'],
    updatedAtMs: Date.now(),
  }, { merge: true }))
})

test('a typing row is written by its member only', async () => {
  const db = dbFor('memberB')
  await assertSucceeds(setDoc(doc(db, 'conversations/a__b/typing/b-uid'), { atMs: Date.now() }))
  await assertFails(setDoc(doc(db, 'conversations/a__b/typing/a-uid'), { atMs: Date.now() }))
  await assertFails(setDoc(doc(dbFor('attacker'), 'conversations/a__b/typing/attacker-uid'), { atMs: Date.now() }))
})

test('a secure drop is a capability, never a listing', async () => {
  const db = dbFor('anyone')
  await assertSucceeds(getDoc(doc(db, 'secure_drops/drop-1')))
  await assertFails(getDocs(query(collection(db, 'secure_drops'), limit(10))))
})

test('the OpenOSINT queue belongs to its owner, and its answers are private', async () => {
  const request = {
    ownerUid: 'owner-uid',
    target: 'example.com',
    targetType: 'domain',
    provider: 'openosint',
    status: 'pending',
    createdAtMs: Date.now(),
  }
  await assertSucceeds(setDoc(doc(dbFor('owner'), 'scan_requests/oo-own'), request))
  await assertSucceeds(setDoc(doc(dbFor('guest'), 'scan_requests/oo-guest'), {
    ...request,
    ownerUid: 'guest-uid',
  }))
  await assertFails(setDoc(doc(dbFor('attacker'), 'scan_requests/oo-foreign'), request))
  await assertFails(getDoc(doc(dbFor('attacker'), 'scan_requests/oo-own')))
  await assertSucceeds(getDoc(doc(dbFor('owner'), 'scan_requests/oo-own')))
  await assertFails(updateDoc(doc(dbFor('owner'), 'scan_requests/oo-own'), { status: 'done' }))
  // Only the worker can write results, and only their owner can read them.
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'enrichment/oo-own'), {
      ownerUid: 'owner-uid',
      provider: 'openosint',
      nodes: [{ title: 'ns1.example.net' }],
    })
  })
  await assertSucceeds(getDoc(doc(dbFor('owner'), 'enrichment/oo-own')))
  await assertFails(getDoc(doc(dbFor('attacker'), 'enrichment/oo-own')))
  await assertFails(setDoc(doc(dbFor('owner'), 'enrichment/oo-own'), { status: 'done' }))
})

test('the directory needs a sign-in', async () => {
  const db = dbFor('anyone')
  await assertFails(getDocs(query(collection(db, 'users'), limit(10))))
})