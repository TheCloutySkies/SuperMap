#!/usr/bin/env node
/**
 * Finish native Google sign-in for the iPhone wrapper.
 *
 * The wrapper signs in with the native Google SDK, which needs the Firebase
 * iOS app's GoogleService-Info.plist and a URL scheme for its reversed client
 * ID. Xcode is not required to get both in place:
 *
 *   1. Firebase console → Project settings → Your apps → Add app → iOS
 *      Bundle ID: org.cloutyskies.goodpalantir
 *      Download GoogleService-Info.plist (it lands in ~/Downloads)
 *   2. node scripts/ios-google.mjs
 *
 * The script copies the newest GoogleService-Info.plist from ~/Downloads into
 * ios/App/App/ (or uses one already there), adds it to the App target's
 * Resources and adds the reversed client ID to Info.plist's URL types. It is
 * safe to run more than once, and again after `npx cap sync` or
 * `npx cap add ios`.
 */
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const appDir = join(root, 'ios', 'App')
const plistPath = join(appDir, 'App', 'GoogleService-Info.plist')
const infoPlist = join(appDir, 'App', 'Info.plist')
const pbxproj = join(appDir, 'App.xcodeproj', 'project.pbxproj')

function run(cmd, args) {
  return execFileSync(cmd, args, { encoding: 'utf8' })
}

function fail(message) {
  console.error(message)
  process.exit(1)
}

if (!existsSync(appDir)) {
  fail('ios/App is missing. Run: npx cap add ios')
}

if (!existsSync(plistPath)) {
  // The console's Download button saves to ~/Downloads; pick the newest copy.
  const downloads = join(homedir(), 'Downloads')
  const found = existsSync(downloads)
    ? readdirSync(downloads)
      .filter((name) => /^GoogleService-Info.*\.plist$/i.test(name))
      .map((name) => {
        const path = join(downloads, name)
        return { path, mtime: statSync(path).mtimeMs }
      })
      .sort((a, b) => b.mtime - a.mtime)[0]
    : null
  if (found) {
    copyFileSync(found.path, plistPath)
    console.log(`Copied ${found.path} → ${plistPath}`)
  }
}

if (!existsSync(plistPath)) {
  fail(`Missing GoogleService-Info.plist

  1. Firebase console → Project settings → Your apps → Add app → iOS
     Bundle ID: org.cloutyskies.goodpalantir
  2. Click Download GoogleService-Info.plist (it lands in ~/Downloads)
  3. Run this script again; it copies the newest one into ios/App/App/`)
}

let reversed = ''
try {
  reversed = run('plutil', ['-extract', 'REVERSED_CLIENT_ID', 'raw', '-o', '-', plistPath]).trim()
} catch {
  fail('Could not read REVERSED_CLIENT_ID from GoogleService-Info.plist. Download it again from the Firebase console.')
}
if (!reversed) fail('GoogleService-Info.plist has no REVERSED_CLIENT_ID key.')

// 1. Info.plist: the reversed client ID as a URL scheme, so Google can return
//    to the app after the account sheet closes.
const infoJson = JSON.parse(run('plutil', ['-convert', 'json', '-o', '-', infoPlist]))
const urlTypes = Array.isArray(infoJson.CFBundleURLTypes) ? infoJson.CFBundleURLTypes : []
const hasScheme = urlTypes.some(
  (entry) => Array.isArray(entry?.CFBundleURLSchemes) && entry.CFBundleURLSchemes.includes(reversed),
)
if (hasScheme) {
  console.log(`Info.plist already has the URL scheme ${reversed}.`)
} else {
  const next = [
    ...urlTypes,
    { CFBundleURLName: 'org.cloutyskies.goodpalantir', CFBundleURLSchemes: [reversed] },
  ]
  const args = infoJson.CFBundleURLTypes === undefined
    ? ['-insert', 'CFBundleURLTypes', '-json', JSON.stringify(next), infoPlist]
    : ['-replace', 'CFBundleURLTypes', '-json', JSON.stringify(next), infoPlist]
  run('plutil', args)
  console.log(`Added the URL scheme ${reversed} to Info.plist.`)
}

// 2. project.pbxproj: put GoogleService-Info.plist in the App group and the
//    Resources build phase, so Firebase finds it in the app bundle.
let pbx = readFileSync(pbxproj, 'utf8')
if (pbx.includes('GoogleService-Info.plist')) {
  console.log('The App target already includes GoogleService-Info.plist.')
} else {
  const makeId = () => randomBytes(12).toString('hex').toUpperCase()
  let buildId = makeId()
  while (pbx.includes(buildId)) buildId = makeId()
  let fileId = makeId()
  while (pbx.includes(fileId)) fileId = makeId()

  const buildLine = `\t\t${buildId} /* GoogleService-Info.plist in Resources */ = {isa = PBXBuildFile; fileRef = ${fileId} /* GoogleService-Info.plist */; };\n`
  const fileLine = `\t\t${fileId} /* GoogleService-Info.plist */ = {isa = PBXFileReference; lastKnownFileType = text.plist.xml; path = GoogleService-Info.plist; sourceTree = "<group>"; };\n`

  const withBuild = pbx.replace(/(\/\* Begin PBXBuildFile section \*\/\n)/, `$1${buildLine}`)
  if (withBuild === pbx) fail('Could not edit the PBXBuildFile section of project.pbxproj.')
  pbx = withBuild

  const withRef = pbx.replace(/(\/\* Begin PBXFileReference section \*\/\n)/, `$1${fileLine}`)
  if (withRef === pbx) fail('Could not edit the PBXFileReference section of project.pbxproj.')
  pbx = withRef

  const groupRe = /(\/\* App \*\/ = \{\n\t\t\tisa = PBXGroup;\n\t\t\tchildren = \(\n)([\s\S]*?)(\t\t\t\);\n\t\t\tpath = App;)/
  const group = pbx.match(groupRe)
  if (!group) fail('Could not find the App group in project.pbxproj.')
  const children = group[2].replace(/\n?$/, '\n')
  pbx = pbx.replace(groupRe, `$1${children}\t\t\t\t${fileId} /* GoogleService-Info.plist */,\n$3`)

  const resRe = /(isa = PBXResourcesBuildPhase;[\s\S]*?files = \(\n)([\s\S]*?)(\t\t\t\);)/
  const res = pbx.match(resRe)
  if (!res) fail('Could not find the Resources build phase in project.pbxproj.')
  const files = res[2].replace(/\n?$/, '\n')
  pbx = pbx.replace(resRe, `$1${files}\t\t\t\t${buildId} /* GoogleService-Info.plist in Resources */,\n$3`)

  writeFileSync(pbxproj, pbx)
  console.log('Added GoogleService-Info.plist to the App target resources.')
}

console.log('Google sign-in is ready. Next: npm run build:ios && npx cap sync ios')
