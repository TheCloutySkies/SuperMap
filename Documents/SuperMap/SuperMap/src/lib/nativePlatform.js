/**
 * The phone wrapper is a Capacitor app: the same React build, hosted in a
 * WKWebView. `@capacitor/core` detects that from the native bridge the webview
 * injects; in a plain browser it reports `web`, so every native branch checks
 * this first.
 */
import { Capacitor } from '@capacitor/core'

export function isNativeApp() {
  try {
    return Capacitor.isNativePlatform()
  } catch {
    return false
  }
}

export function isIosNative() {
  try {
    return Capacitor.getPlatform() === 'ios'
  } catch {
    return false
  }
}
