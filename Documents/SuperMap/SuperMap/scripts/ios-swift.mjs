#!/usr/bin/env node
/**
 * Add SwiftUI files in ios/App/App to the App target.
 *
 * Xcode would do this when a file is added in the IDE; this lets new native
 * design files be added from the terminal too, and is safe to run again:
 *
 *   node scripts/ios-swift.mjs                     # every .swift not yet in App
 *   node scripts/ios-swift.mjs IntroSequenceView.swift
 */
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const appDir = join(root, 'ios', 'App', 'App')
const pbxPath = join(root, 'ios', 'App', 'App.xcodeproj', 'project.pbxproj')

if (!existsSync(pbxPath)) {
  console.error('ios/App project is missing. Run: npx cap add ios')
  process.exit(1)
}

const args = process.argv.slice(2)
const names = args.length
  ? args.map((arg) => basename(arg))
  : readdirSync(appDir).filter((name) => name.endsWith('.swift'))

let pbx = readFileSync(pbxPath, 'utf8')
let changed = 0

function freshId() {
  let id = randomBytes(12).toString('hex').toUpperCase()
  while (pbx.includes(id)) id = randomBytes(12).toString('hex').toUpperCase()
  return id
}

for (const name of names) {
  if (!existsSync(join(appDir, name))) {
    console.warn(`Missing ${name}; skipped`)
    continue
  }
  if (pbx.includes(`/* ${name} in Sources */`)) {
    console.log(`Already in the App target: ${name}`)
    continue
  }

  const buildId = freshId()
  const fileId = freshId()
  const buildLine = `\t\t${buildId} /* ${name} in Sources */ = {isa = PBXBuildFile; fileRef = ${fileId} /* ${name} */; };\n`
  const fileLine = `\t\t${fileId} /* ${name} */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = ${name}; sourceTree = "<group>"; };\n`

  const before = pbx
  pbx = pbx.replace(/(\/\* Begin PBXBuildFile section \*\/\n)/, `$1${buildLine}`)
  pbx = pbx.replace(/(\/\* Begin PBXFileReference section \*\/\n)/, `$1${fileLine}`)

  const groupRe = /(\/\* App \*\/ = \{\n\t\t\tisa = PBXGroup;\n\t\t\tchildren = \(\n)([\s\S]*?)(\t\t\t\);\n\t\t\tpath = App;)/
  const group = pbx.match(groupRe)
  if (group) {
    const children = group[2].replace(/\n?$/, '\n')
    pbx = pbx.replace(groupRe, `$1${children}\t\t\t\t${fileId} /* ${name} */,\n$3`)
  }

  const sourcesRe = /(isa = PBXSourcesBuildPhase;[\s\S]*?files = \(\n)([\s\S]*?)(\t\t\t\);)/
  const sources = pbx.match(sourcesRe)
  if (sources) {
    const files = sources[2].replace(/\n?$/, '\n')
    pbx = pbx.replace(sourcesRe, `$1${files}\t\t\t\t${buildId} /* ${name} in Sources */,\n$3`)
  }

  if (!group || !sources || pbx === before) {
    console.error(`Could not add ${name} to the App target.`)
    process.exit(1)
  }
  changed += 1
  console.log(`Added to the App target: ${name}`)
}

if (changed > 0) writeFileSync(pbxPath, pbx)
else console.log('No new Swift files to add.')
