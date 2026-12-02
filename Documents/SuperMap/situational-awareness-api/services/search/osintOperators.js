const BASE_TEMPLATES = {
  twitter: 'site:twitter.com',
  reddit: 'site:reddit.com',
  youtube: 'site:youtube.com',
  telegram: 'site:telegram.org',
  filetypePdf: 'filetype:pdf',
  filetypeXls: 'filetype:xls',
  intitleReport: 'intitle:\"report\"',
}

function buildOsintQuery(q, toggles = {}) {
  const bits = [String(q || '').trim()].filter(Boolean)

  Object.entries(BASE_TEMPLATES).forEach(([key, template]) => {
    if (toggles[key]) bits.push(template)
  })

  return bits.join(' ')
}

const OSINT_OPERATOR_DEFINITIONS = [
  { key: 'twitter', label: 'Twitter', template: BASE_TEMPLATES.twitter },
  { key: 'reddit', label: 'Reddit', template: BASE_TEMPLATES.reddit },
  { key: 'youtube', label: 'YouTube', template: BASE_TEMPLATES.youtube },
  { key: 'telegram', label: 'Telegram', template: BASE_TEMPLATES.telegram },
  { key: 'filetypePdf', label: 'PDF', template: BASE_TEMPLATES.filetypePdf },
  { key: 'filetypeXls', label: 'Excel', template: BASE_TEMPLATES.filetypeXls },
  { key: 'intitleReport', label: 'Title has \"report\"', template: BASE_TEMPLATES.intitleReport },
]

/**
 * The dork list a named target is read through.
 *
 * One definition serves both doors: the panel in Batman opens each of these as a
 * plain link in a browser, and the OpenOSINT scan already files its own `dorks`
 * rows into a case. Nothing here calls a search engine, and no key is involved.
 */
const DORK_TEMPLATES = [
  { id: 'subdomains', label: 'Subdomains', query: 'site:{target} -www' },
  { id: 'login', label: 'Login and admin pages', query: 'site:{target} inurl:login OR inurl:admin OR inurl:dashboard' },
  { id: 'documents', label: 'Documents', query: 'site:{target} filetype:pdf OR filetype:doc OR filetype:xls' },
  { id: 'directories', label: 'Open directories', query: 'site:{target} intitle:"index of"' },
  { id: 'config', label: 'Config and env files', query: 'site:{target} filetype:env OR filetype:json OR filetype:yml' },
  { id: 'emails', label: 'Addresses on the site', query: 'site:{target} intext:"@{target}"' },
  { id: 'backups', label: 'Backup files', query: 'site:{target} filetype:bak OR filetype:backup OR filetype:sql' },
  { id: 'wordpress', label: 'WordPress paths', query: 'site:{target} inurl:wp-content OR inurl:wp-includes' },
  { id: 'code', label: 'Code and secrets', query: 'site:github.com "{target}" password OR secret OR api_key' },
  { id: 'pastebin', label: 'Pastes', query: 'site:pastebin.com "{target}"' },
]

/** A target's host, so a pasted URL and a bare domain give one list. */
function targetHost(target) {
  const text = String(target || '').trim()
  if (!text) return ''
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`)
    return url.hostname.replace(/^www\./i, '')
  } catch (_) {
    return text.replace(/^www\./i, '').replace(/\/.*$/, '').slice(0, 120)
  }
}

/**
 * Build a target's dorks. Each URL is DuckDuckGo's plain HTML search, which a
 * visitor's own browser opens without a challenge; Google serves one instead.
 */
function buildDorks(target) {
  const host = targetHost(target)
  if (!host) return []
  return DORK_TEMPLATES.map((dork) => {
    const query = dork.query.replace(/\{target\}/g, host)
    return {
      id: dork.id,
      label: dork.label,
      query,
      url: `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`,
    }
  })
}

module.exports = {
  buildOsintQuery,
  buildDorks,
  targetHost,
  DORK_TEMPLATES,
  OSINT_OPERATOR_DEFINITIONS,
}

