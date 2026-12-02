/**
 * Web search for Batman — the API's SearXNG fan-out, in one call.
 *
 * The API answers `{ results: [{ title, url, content }] }` or a readable 502.
 * A search is always a click: it is never part of a snapshot, and a miss is a
 * sentence the panel can show rather than a thrown promise.
 */
import { apiGetJson } from './homeBootstrap'

// The router makes two 5 s attempts, so a 12 s default would give up mid-search.
const SEARCH_TIMEOUT_MS = 20000
const DORK_TIMEOUT_MS = 12000

/**
 * Search the web through the API.
 * @returns {Promise<{ results: Array<{title:string,url:string,content:string}>, query: string, error?: string }>}
 */
export async function searchWeb(query, { limit = 20, signal } = {}) {
  const q = String(query || '').trim()
  if (!q) return { results: [], query: '' }
  try {
    const { data } = await apiGetJson(
      `/api/search/searxng?q=${encodeURIComponent(q)}&limit=${encodeURIComponent(limit)}`,
      { timeoutMs: SEARCH_TIMEOUT_MS, signal },
    )
    const results = Array.isArray(data?.results) ? data.results : []
    return { results, query: data?.query || q }
  } catch {
    return {
      results: [],
      query: q,
      error: 'Search is unavailable right now. The dork links below still open in a new tab.',
    }
  }
}

/** The dork list for a target, built by the API from the one definition. */
export async function fetchDorks(target, { signal } = {}) {
  const host = String(target || '').trim()
  if (!host) return { dorks: [], target: '' }
  try {
    const { data } = await apiGetJson(
      `/api/search/dorks?target=${encodeURIComponent(host)}`,
      { timeoutMs: DORK_TIMEOUT_MS, signal },
    )
    return { dorks: Array.isArray(data?.dorks) ? data.dorks : [], target: data?.target || host }
  } catch {
    return { dorks: [], target: host, error: 'The dork list could not be built.' }
  }
}

/** The host of a record's URL, which is what a dork list is built for. */
export function hostOf(url) {
  const text = String(url || '').trim()
  if (!text) return ''
  try {
    return new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`).hostname.replace(/^www\./i, '')
  } catch {
    return ''
  }
}
