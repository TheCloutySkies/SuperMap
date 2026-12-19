/**
 * `navigator.geolocation` inside the iOS wrapper.
 *
 * WKWebView asks for location through its own delegate prompt, which Capacitor
 * does not surface as the app's permission dialog. The Capacitor Geolocation
 * plugin asks with the native prompt (Info.plist's NSLocationWhenInUseUsageDescription)
 * and answers in the same callback shape, so the app keeps calling
 * `navigator.geolocation` and this swaps the implementation at boot.
 */
import { isNativeApp } from './nativePlatform'

let nextWatchId = 1
const watches = new Map()
const cancelled = new Set()

function loadGeolocation() {
  return import('@capacitor/geolocation').then((mod) => mod.Geolocation)
}

function toPosition(position) {
  const c = position?.coords || {}
  return {
    coords: {
      latitude: Number(c.latitude),
      longitude: Number(c.longitude),
      accuracy: c.accuracy ?? 0,
      altitude: c.altitude ?? null,
      altitudeAccuracy: c.altitudeAccuracy ?? null,
      heading: c.heading ?? null,
      speed: c.speed ?? null,
    },
    timestamp: position?.timestamp ?? Date.now(),
  }
}

function toError(error) {
  const message = error?.message || 'Location unavailable.'
  const code = /denied|permission|authorization/i.test(message) ? 1 : /timeout|timed out/i.test(message) ? 3 : 2
  return { code, message }
}

function optionsOf(options) {
  const next = {}
  if (options?.enableHighAccuracy != null) next.enableHighAccuracy = Boolean(options.enableHighAccuracy)
  if (options?.timeout != null) next.timeout = options.timeout
  if (options?.maximumAge != null) next.maximumAge = options.maximumAge
  return next
}

export function installNativeGeolocation() {
  if (!isNativeApp() || typeof navigator === 'undefined') return
  const current = navigator.geolocation
  if (current?.__supermapNative) return

  const patched = {
    __supermapNative: true,
    getCurrentPosition(success, error, options) {
      loadGeolocation()
        .then((Geolocation) => Geolocation.getCurrentPosition(optionsOf(options)))
        .then((position) => success?.(toPosition(position)))
        .catch((err) => error?.(toError(err)))
    },
    watchPosition(success, error, options) {
      const id = nextWatchId++
      loadGeolocation()
        .then(async (Geolocation) => {
          const callbackId = await Geolocation.watchPosition(optionsOf(options), (position, err) => {
            if (err) {
              error?.(toError(err))
              return
            }
            if (position) success?.(toPosition(position))
          })
          if (cancelled.has(id)) {
            cancelled.delete(id)
            Geolocation.clearWatch({ id: callbackId }).catch(() => {})
            return
          }
          watches.set(id, callbackId)
        })
        .catch((err) => error?.(toError(err)))
      return id
    },
    clearWatch(id) {
      const callbackId = watches.get(id)
      if (callbackId === undefined) {
        cancelled.add(id)
        return
      }
      watches.delete(id)
      loadGeolocation()
        .then((Geolocation) => Geolocation.clearWatch({ id: callbackId }))
        .catch(() => {})
    },
  }

  try {
    Object.defineProperty(navigator, 'geolocation', {
      value: patched,
      configurable: true,
      enumerable: true,
    })
  } catch {
    // A webview that refuses the override still has the plugin's methods reachable.
    if (current) {
      current.getCurrentPosition = patched.getCurrentPosition
      current.watchPosition = patched.watchPosition
      current.clearWatch = patched.clearWatch
    }
  }
}
