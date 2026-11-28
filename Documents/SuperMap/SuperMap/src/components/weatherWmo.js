const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW']

export function wmoKind(code) {
  const n = Number(code)
  if (!Number.isFinite(n)) return 'overcast'
  if (n === 0 || n === 1) return 'clear'
  if (n === 2) return 'partly'
  if (n === 3) return 'overcast'
  if (n === 45 || n === 48) return 'fog'
  if (n >= 51 && n <= 57) return 'drizzle'
  if ((n >= 61 && n <= 67) || (n >= 80 && n <= 82)) return 'rain'
  if ((n >= 71 && n <= 77) || n === 85 || n === 86) return 'snow'
  if (n >= 95) return 'storm'
  return 'overcast'
}

export function compassFromDeg(deg) {
  if (deg == null || Number.isNaN(Number(deg))) return ''
  const i = Math.round(Number(deg) / 22.5) % 16
  return COMPASS[(i + 16) % 16]
}


/** The words the weather desk uses for a WMO code, for every other surface. */
export const WMO_LABELS = {
  0: 'Clear',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Rime fog',
  51: 'Light drizzle',
  53: 'Drizzle',
  55: 'Heavy drizzle',
  61: 'Light rain',
  63: 'Rain',
  65: 'Heavy rain',
  71: 'Light snow',
  73: 'Snow',
  75: 'Heavy snow',
  80: 'Rain showers',
  81: 'Rain showers',
  82: 'Violent showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm + hail',
  99: 'Severe thunderstorm',
}

export function wmoLabel(code) {
  if (code == null) return '—'
  return WMO_LABELS[code] || `WMO ${code}`
}
