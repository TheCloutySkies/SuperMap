#!/usr/bin/env node
/**
 * One surface, one palette.
 *
 *   node scripts/test-theme-scope.mjs
 *
 * Three themes live in this app — the light XP face, the night-ops dark set and
 * the dark islands of the map, radar and Batman boards — and each surface must
 * wear exactly one of them. The bug this guards against is a shell rule that
 * repaints a surface light while the same component's rows read the dark tokens
 * (`var(--y2k-text)` on `#ece9d8`), or the reverse: a dark page rendered in
 * the light window body with no `xp-dark-island` to switch its tokens.
 *
 * It reports:
 *
 *   1. a light repaint inside a dark island (`#fff` in an `.xp-dark-island`
 *      scope), which is the beige-panel bug in its plainest form;
 *   2. a selector painted light while a rule for something inside it reads the
 *      dark tokens — the layers panel's `--xp-face` beside `--y2k-text`;
 *   3. a dark page root whose markup never marks an `xp-dark-island`;
 *   4. an `!important` surface paint in a shell stylesheet, outside the list of
 *      surfaces allowed to own their colour.
 *
 * No dependencies: plain node reads the files.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = new URL('..', import.meta.url).pathname
const SRC = join(ROOT, 'src')

/* A page root painted dark on purpose. Its markup must mark the island; the
   map's host has no class of its own, so it names its parent's markup. */
const DARK_PAGE_ROOTS = [
  { className: 'map-view-wrapper', coveredBy: 'main--map xp-dark-island' },
  { className: 'community-map' },
  { className: 'print-map-view' },
  { className: 'weather-desk' },
  { className: 'osint-x-view' },
  { className: 'ci-view' },
  { className: 'bench' },
  { className: 'batman-mode' },
]

/* Shell surfaces that may paint themselves with !important. Everything else in
   App.css and src/styles is forbidden: that is where the collision started. */
const ALLOWED_IMPORTANT = [
  { selector: '.main.main--crime', reason: 'the crime desk owns its dark page' },
]

const LIGHT_PAINTS = [/#fff(?:fff)?\b/, /#ece9d8\b/, /#f4f2e8\b/, /var\(--xp-face\)/]
const DARK_TOKENS = [/var\(--y2k-text\b/, /var\(--y2k-text-muted\b/, /var\(--y2k-text-dim\b/, /var\(--y2k-surface\b/, /var\(--y2k-bg\b/]
const SURFACE_PROPS = ['background', 'background-color', 'color']

let failures = 0
function fail(message, where) {
  failures += 1
  console.error(`  FAIL ${where}\n       ${message}`)
}

/* Walk src for the stylesheets and the markup that scopes them. */
function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return walk(path)
    return [path]
  })
}

const files = walk(SRC)
const cssFiles = files.filter((file) => file.endsWith('.css'))
const jsxFiles = files.filter((file) => file.endsWith('.jsx'))
const jsxIslandLines = jsxFiles.flatMap((file) =>
  readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.includes('xp-dark-island'))
    .map((line) => ({ file: relative(ROOT, file), line })),
)

function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

/* Every `selector { declarations }` pair, at-rules flattened into their rules. */
function parseRules(css) {
  const text = stripComments(css)
  const rules = []
  const re = /([^{}]+)\{([^{}]*)\}/g
  let match
  while ((match = re.exec(text))) {
    const selector = match[1].trim()
    if (!selector || selector.startsWith('@')) continue
    const decls = []
    for (const part of match[2].split(';')) {
      const colon = part.indexOf(':')
      if (colon < 0) continue
      decls.push({
        prop: part.slice(0, colon).trim().toLowerCase(),
        value: part.slice(colon + 1).trim(),
        important: /!\s*important/i.test(part),
      })
    }
    rules.push({ selector, decls })
  }
  return rules
}

/* Selectors compared without their :is(...) / :not(...) arguments, so a list of
   tabs inside one rule is not mistaken for several selectors. */
function bare(selector) {
  return selector.replace(/\((?:[^()]|\([^()]*\))*\)/g, '()')
}

function paintsLight(rule) {
  return rule.decls.some((decl) =>
    SURFACE_PROPS.includes(decl.prop) && LIGHT_PAINTS.some((re) => re.test(decl.value.toLowerCase())),
  )
}

function readsDarkTokens(rule) {
  return rule.decls.some((decl) => DARK_TOKENS.some((re) => re.test(decl.value)))
}

function firstClass(selector) {
  const match = bare(selector).match(/^\s*\.([a-zA-Z0-9_-]+)/)
  return match ? match[1] : null
}

function luma(hex) {
  const match = hex.match(/#([0-9a-f]{3}|[0-9a-f]{6})\b/i)
  if (!match) return null
  let value = match[1]
  if (value.length === 3) value = [...value].map((c) => c + c).join('')
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16) / 255)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

console.log('Theme scope: one surface, one palette.\n')

/* 1 and 2 walk the stylesheets; collect the light-painted selectors first. */
const lightPainted = []
const rulesByFile = new Map()
for (const file of cssFiles) {
  const name = relative(ROOT, file)
  const rules = parseRules(readFileSync(file, 'utf8'))
  rulesByFile.set(name, rules)

  for (const rule of rules) {
    /* 1 — a light repaint inside a dark island. */
    if (bare(rule.selector).includes('.xp-dark-island') && paintsLight(rule)) {
      fail(
        `"${rule.selector}" paints a light surface inside a dark island. A dark island keeps its own palette: use its tokens.`,
        name,
      )
    }
    if (paintsLight(rule)) lightPainted.push({ file: name, selector: bare(rule.selector) })
  }
}

for (const light of lightPainted) {
  /* 2 — a row inside that light paint that reads the dark tokens. */
  for (const [name, rules] of rulesByFile) {
    for (const rule of rules) {
      const selector = bare(rule.selector)
      if (!selector.startsWith(`${light.selector} `) && !selector.startsWith(`${light.selector}>`)) continue
      if (!readsDarkTokens(rule)) continue
      fail(
        `"${selector}" reads the dark tokens inside "${light.selector}", which is painted light in ${light.file}. Give the surface the light token set or drop the light paint.`,
        name,
      )
    }
  }
}

/* 3 — a dark page root without the island that makes its tokens match. */
for (const page of DARK_PAGE_ROOTS) {
  const covered = page.coveredBy
    ? jsxIslandLines.some(({ line }) => line.includes(page.coveredBy))
    : jsxIslandLines.some(({ line }) => line.includes(page.className))
  if (!covered) {
    fail(
      `".${page.className}" is a dark page, but no markup gives it or its host the "xp-dark-island" class, so it reads the light tokens.`,
      'src',
    )
  }
}

/* 4 — an !important surface paint in a shell stylesheet. */
for (const [name, rules] of rulesByFile) {
  const shell = name.endsWith('/App.css') || name.endsWith('App.css') || name.includes('/styles/')
  if (!shell) continue
  for (const rule of rules) {
    for (const decl of rule.decls) {
      if (!decl.important) continue
      if (!decl.prop.startsWith('background') && decl.prop !== 'color') continue
      const selector = rule.selector.replace(/\s+/g, ' ').trim()
      const allowed = ALLOWED_IMPORTANT.some(
        (entry) => selector === entry.selector || selector.startsWith(`${entry.selector} `),
      )
      if (allowed) continue
      fail(
        `"${selector}" repaints a surface with "!important". Paint it through the tokens instead; the shell must not overrule a component's palette.`,
        name,
      )
    }
  }
}

if (failures) {
  console.error(`\n${failures} theme-scope failure${failures === 1 ? '' : 's'}.`)
  process.exit(1)
}

console.log(
  `  ok   ${cssFiles.length} stylesheets: no light repaint in a dark island, no dark token under a light paint, ${DARK_PAGE_ROOTS.length} dark pages islanded, no stray !important surface.`,
)
