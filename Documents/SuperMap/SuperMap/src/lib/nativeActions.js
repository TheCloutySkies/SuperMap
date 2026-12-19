/**
 * What a phone webview cannot do the browser way: open a link outside the app,
 * open the share sheet, and save a file the visitor can keep.
 *
 * On the web each one is the API it always was — `window.open`, `navigator.share`
 * and an anchor download — so a browser sees no change. Inside the wrapper
 * (Capacitor) the plugins do the work: Safari view for links, the iOS share
 * sheet for links and files, and Files for an export (an `a.download` click is
 * silently ignored in WKWebView).
 */
import { isNativeApp } from './nativePlatform'

/** The public web app. A link shared from the wrapper must not say https://localhost. */
export const PUBLIC_SITE_ORIGIN = 'https://good-palantir.vercel.app'

export function shareOrigin() {
  if (isNativeApp() || typeof window === 'undefined') return PUBLIC_SITE_ORIGIN
  return window.location.origin
}

export async function openExternal(url) {
  const href = String(url || '').trim()
  if (!href) return false
  if (isNativeApp()) {
    try {
      const { registerPlugin } = await import('@capacitor/core')
      const GoodPhone = registerPlugin('GoodPhone')
      await GoodPhone.presentBrowser({ url: href, title: '' })
      return true
    } catch {
      /* fall through to the Safari view */
    }
    try {
      const { Browser } = await import('@capacitor/browser')
      await Browser.open({ url: href })
      return true
    } catch {
      /* fall through to the browser call */
    }
  }
  try {
    window.open(href, '_blank', 'noopener,noreferrer')
    return true
  } catch {
    return false
  }
}

export async function shareLink({ title, text, url } = {}) {
  const link = String(url || '').trim()
  if (!link) return false
  if (isNativeApp()) {
    try {
      const { Share } = await import('@capacitor/share')
      await Share.share({ title: title || undefined, text: text || undefined, url: link })
      return true
    } catch (err) {
      if (/cancel/i.test(String(err?.message || ''))) return false
    }
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.share) {
      await navigator.share({ title: title || undefined, text: text || undefined, url: link })
      return true
    }
  } catch {
    /* cancelled or unsupported */
  }
  return false
}

function toBlob(data, mime) {
  if (data instanceof Blob) return data
  if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
    return new Blob([data], { type: mime || 'application/octet-stream' })
  }
  return new Blob([String(data ?? '')], { type: mime || 'text/plain;charset=utf-8' })
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error || new Error('Could not read the file.'))
    reader.onload = () => {
      const result = String(reader.result || '')
      const comma = result.indexOf(',')
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.readAsDataURL(blob)
  })
}

function anchorDownload(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

/**
 * Save a file on the phone: write it to the app's cache, then hand it to the
 * share sheet (Save to Files, AirDrop, Mail…). On the web it is the usual
 * anchor download.
 */
export async function saveFile(filename, data, mime) {
  const name = String(filename || 'download').replace(/[^\w.-]+/g, '_')
  const blob = toBlob(data, mime)
  if (isNativeApp()) {
    try {
      const [{ Filesystem, Directory }, { Share }] = await Promise.all([
        import('@capacitor/filesystem'),
        import('@capacitor/share'),
      ])
      const base64 = await blobToBase64(blob)
      // No encoding option: the plugin decodes the base64 string as binary.
      const saved = await Filesystem.writeFile({
        path: name,
        data: base64,
        directory: Directory.Cache,
      })
      await Share.share({ title: name, files: [saved.uri] })
      return true
    } catch (err) {
      if (!/cancel/i.test(String(err?.message || ''))) {
        console.warn('[saveFile] share failed', err)
      }
      return false
    }
  }
  try {
    anchorDownload(blob, name)
    return true
  } catch {
    return false
  }
}
