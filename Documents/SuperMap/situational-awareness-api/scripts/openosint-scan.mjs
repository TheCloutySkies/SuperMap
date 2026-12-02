#!/usr/bin/env node
/**
 * OpenOSINT passive enrichment, in Actions, never on Render.
 *
 * Batman drops a target into `scan_requests` with `provider: 'openosint'`; this
 * worker runs the keyless passive CLI commands, flattens their JSON into nodes
 * and writes `enrichment/{id}`, which the rules keep private to the owner.
 * Only SpiderFoot-free rows are claimed, so the two jobs never share a target.
 *
 * No active tool is used and OPENOSINT_ALLOW_ACTIVE is never set: DKIM selector
 * probing, tls/http_headers, holehe and sherlock all stay off. Exposure runs
 * with `--public-only`, so a target resolving to a private address is refused.
 */
import { spawn } from 'node:child_process'
import { cert, initializeApp } from 'firebase-admin/app'
import { getFirestore, FieldValue } from 'firebase-admin/firestore'
import { mergeCommandNodes } from './openosint-map.mjs'

const COMMAND_TIMEOUT_MS = 90 * 1000
const PROVIDER = 'openosint'
/** The keyless passive commands each target type gets, in a fixed order. */
export const COMMANDS = {
  domain: [
    { command: 'dns', args: (target) => [target, '--timeout', '60'] },
    { command: 'whois', args: (target) => [target, '--timeout', '60'] },
    { command: 'rdap', args: (target) => [target, '--timeout', '60'] },
    {
      // The exposure report has no `--timeout` flag of its own; the 90 second
      // kill in runCommand is what bounds it. Email and registration are the
      // passive checks, and --public-only refuses a target pointing inward.
      command: 'exposure',
      args: (target) => [target, '--checks', 'email,registration', '--public-only'],
    },
    { command: 'dorks', args: (target) => [target] },
  ],
  ip: [
    { command: 'ip', args: (target) => [target, '--timeout', '60'] },
    { command: 'dorks', args: (target) => [target] },
  ],
  company: [
    { command: 'gdelt', args: (target) => [target, '--timeout', '60'] },
    { command: 'dorks', args: (target) => [target] },
  ],
}

const raw = process.env.FIREBASE_SERVICE_ACCOUNT
const projectId = process.env.FIREBASE_PROJECT_ID || 'good-palantir'
if (!raw) {
  console.error('[openosint] FIREBASE_SERVICE_ACCOUNT is missing')
  process.exit(1)
}

const app = initializeApp({ credential: cert(JSON.parse(raw)), projectId })
const db = getFirestore(app)

// Active enumeration stays off even if somebody left it set in the runner.
const env = { ...process.env, OPENOSINT_ALLOW_ACTIVE: '0' }
delete env.OPENOSINT_ALLOW_ACTIVE

function runCommand(target, spec) {
  return new Promise((resolve, reject) => {
    const args = ['--json', spec.command, ...spec.args(target)]
    const child = spawn('openosint', args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error(`${spec.command} passed 90 seconds`))
    }, COMMAND_TIMEOUT_MS)
    child.stdout.on('data', (chunk) => { out += chunk })
    child.stderr.on('data', (chunk) => { err += chunk })
    child.on('error', (error) => {
      clearTimeout(timer)
      if (error.code === 'ENOENT') reject(new Error('OpenOSINT is not installed on this runner'))
      else reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code !== 0) {
        reject(new Error(err.slice(-400) || `${spec.command} exited ${code}`))
        return
      }
      resolve(out)
    })
  })
}

try {
  const snap = await db.collection('scan_requests')
    .where('status', '==', 'pending')
    .where('provider', '==', PROVIDER)
    .limit(3)
    .get()
  const results = []
  for (const request of snap.docs) {
    const data = request.data() || {}
    await request.ref.set({ status: 'running', startedAtMs: Date.now() }, { merge: true })
    try {
      if (!String(data.ownerUid || '').trim()) throw new Error('the request has no owner')
      const target = String(data.target || '').trim()
      if (!target) throw new Error('the request has no target')
      const commands = COMMANDS[String(data.targetType || 'domain')] || COMMANDS.domain
      const outputs = []
      const failed = []
      for (const spec of commands) {
        try {
          const output = await runCommand(target, spec)
          outputs.push({ command: spec.command, output })
        } catch (error) {
          // One failed source must not lose what the others found.
          failed.push(`${spec.command}: ${String(error.message || error).slice(0, 160)}`)
          console.warn(`[openosint] ${request.id} ${spec.command} failed: ${error.message}`)
        }
      }
      const nodes = mergeCommandNodes(outputs, target)
      const note = failed.length
        ? `${nodes.length} items. Skipped: ${failed.join(' | ')}`.slice(0, 900)
        : (nodes.length ? '' : 'No passive source returned anything for this target.')
      await db.doc(`enrichment/${request.id}`).set({
        ownerUid: data.ownerUid,
        target,
        targetType: data.targetType || 'domain',
        provider: PROVIDER,
        commands: outputs.map((entry) => entry.command),
        failedCommands: failed.map((line) => line.split(':')[0]),
        note,
        nodes,
        edges: [],
        status: 'done',
        at: FieldValue.serverTimestamp(),
        atMs: Date.now(),
      })
      await request.ref.set({
        status: 'done',
        provider: PROVIDER,
        nodeCount: nodes.length,
        ...(note ? { note } : {}),
        doneAtMs: Date.now(),
      }, { merge: true })
      results.push({ id: request.id, nodes: nodes.length, failed: failed.length })
    } catch (error) {
      await request.ref.set({
        status: 'error',
        error: String(error.message || error).slice(0, 300),
      }, { merge: true })
      results.push({ id: request.id, error: true })
    }
  }
  console.log(JSON.stringify({ provider: PROVIDER, pending: snap.size, results }))
  process.exit(0)
} catch (error) {
  console.error('[openosint] failed:', error.message)
  process.exit(1)
}
