#!/usr/bin/env node
/**
 * Every stylesheet has to stay brace-balanced, one file at a time.
 *
 * Vite's CSS minifier does not refuse an unclosed block: it quietly concatenates
 * the next sheet inside it. One missing brace in msn.css once put every stylesheet
 * built after it inside `@media (max-width: 900px)`, so the landing page arrived
 * unstyled in a desktop window while a phone looked right. This check fails the
 * build instead of shipping that.
 *
 *   node ../scripts/check-css-balance.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SRC = path.resolve(HERE, '..', 'SuperMap', 'src')

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.css$/i.test(entry.name)) out.push(full)
  }
  return out
}

/** Comments and quoted text may hold braces of their own, so they go first. */
function stripNoise(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/"[^"\n]*"/g, '""')
    .replace(/'[^'\n]*'/g, "''")
}

function inspect(file) {
  const lines = stripNoise(fs.readFileSync(file, 'utf8')).split('\n')
  let depth = 0
  let lastOpen = 0
  for (let i = 0; i < lines.length; i += 1) {
    for (const char of lines[i]) {
      if (char === '{') {
        if (depth === 0) lastOpen = i + 1
        depth += 1
      } else if (char === '}') {
        depth -= 1
        if (depth < 0) {
          return { ok: false, line: i + 1, reason: 'a } closes a block that was never opened' }
        }
      }
    }
  }
  if (depth === 0) return { ok: true }
  const blocks = depth === 1 ? 'block' : 'blocks'
  return { ok: false, line: lastOpen, reason: `${depth} ${blocks} left open to the end of the file` }
}

if (!fs.existsSync(SRC)) {
  console.error(`[css] no stylesheet folder at ${SRC}`)
  process.exit(1)
}

const files = walk(SRC).sort()
const broken = []
for (const file of files) {
  const result = inspect(file)
  if (!result.ok) broken.push({ file: path.relative(SRC, file), ...result })
}

if (broken.length) {
  for (const row of broken) console.error(`[css] ${row.file}:${row.line} ${row.reason}`)
  console.error(`[css] ${broken.length} of ${files.length} stylesheet(s) unbalanced: every sheet built after one of these is nested inside it.`)
  process.exit(1)
}

console.log(`[css] ${files.length} stylesheets balanced.`)
