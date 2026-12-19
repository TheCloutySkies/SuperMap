/**
 * Crime / FBI UCR data loader (PlainCrime-derived static files).
 * Caches parsed JSON in memory on first read.
 */
const fs = require('fs')
const path = require('path')

const DATA_DIR = path.join(__dirname, '..', 'data', 'crime')

const ATTRIBUTION = {
  source: 'PlainCrime + FBI UCR',
  license: 'PlainCrime CC BY 4.0; FBI UCR public domain',
  cite: 'PlainCrime, "U.S. City Crime Dataset". https://plaincrime.com/data/fbi-ucr-city-crime',
  note: 'Offense counts and rates from FBI Uniform Crime Reporting. Attribute PlainCrime + FBI UCR.',
}

const cache = new Map()

function dataPath(filename) {
  return path.join(DATA_DIR, filename)
}

function loadJson(filename) {
  if (cache.has(filename)) return cache.get(filename)
  const full = dataPath(filename)
  if (!fs.existsSync(full)) {
    const err = new Error(`Crime data file missing: ${filename}`)
    err.code = 'CRIME_DATA_MISSING'
    throw err
  }
  const raw = fs.readFileSync(full, 'utf8')
  const parsed = JSON.parse(raw)
  cache.set(filename, parsed)
  return parsed
}

function withMeta(payload, extra = {}) {
  return {
    ...extra,
    data: payload,
    meta: {
      attribution: ATTRIBUTION,
      generatedAt: new Date().toISOString(),
      ...extra.meta,
    },
  }
}

function getStats() {
  return withMeta(loadJson('stats.json'))
}

// MARK: National series and clean homicide shares

const STATE_FIELDS = [
  'population', 'violentCrime', 'homicide', 'rape', 'robbery', 'aggravatedAssault',
  'propertyCrime', 'burglary', 'larceny', 'motorVehicleTheft',
]

function rateOf(count, population, digits = 1) {
  if (!Number.isFinite(count) || !Number.isFinite(population) || population <= 0) return 0
  const factor = 10 ** digits
  return Math.round((count / population) * 100000 * factor) / factor
}

/** The national totals for one year, summed from the 51 state rows. */
function stateNationalYear(year) {
  const key = `states-national:${year}`
  if (cache.has(key)) return cache.get(key)
  let result = null
  try {
    const trends = loadJson('state-trends.json')
    const sums = { year: Number(year), population: 0, violentCrime: 0, homicide: 0, rape: 0, robbery: 0, aggravatedAssault: 0, propertyCrime: 0, burglary: 0, larceny: 0, motorVehicleTheft: 0 }
    let count = 0
    for (const state of trends) {
      const row = (state.years || []).find((entry) => Number(entry.year) === Number(year))
      if (!row) continue
      count += 1
      for (const field of STATE_FIELDS) sums[field] += Number(row[field]) || 0
    }
    if (count > 0 && sums.population > 0) {
      result = {
        year: Number(year),
        population: sums.population,
        violentCrime: sums.violentCrime,
        violentRate: rateOf(sums.violentCrime, sums.population, 1),
        homicide: sums.homicide,
        homicideRate: rateOf(sums.homicide, sums.population, 2),
        rape: sums.rape,
        robbery: sums.robbery,
        aggravatedAssault: sums.aggravatedAssault,
        propertyCrime: sums.propertyCrime,
        propertyRate: rateOf(sums.propertyCrime, sums.population, 1),
        burglary: sums.burglary,
        larceny: sums.larceny,
        motorVehicleTheft: sums.motorVehicleTheft,
      }
    }
  } catch {
    result = null
  }
  cache.set(key, result)
  return result
}

function filledNationalTrends() {
  if (cache.has('national-trends-filled')) return cache.get('national-trends-filled')
  const raw = loadJson('national-trends.json')
  const rows = Array.isArray(raw) ? raw.map((row) => ({ ...row })) : []
  const years = new Set(rows.map((row) => Number(row.year)))
  const numericYears = rows.map((row) => Number(row.year)).filter(Number.isFinite)
  const minYear = numericYears.length ? Math.min(...numericYears) : 1979
  const maxYear = numericYears.length ? Math.max(...numericYears) : 2024
  const filledYears = []
  for (let year = minYear; year <= maxYear; year += 1) {
    if (years.has(year)) continue
    const computed = stateNationalYear(year)
    if (!computed) continue
    rows.push(computed)
    filledYears.push(year)
  }
  rows.sort((a, b) => Number(a.year) - Number(b.year))
  const result = { rows, filledYears }
  cache.set('national-trends-filled', result)
  return result
}

function getNationalTrends() {
  const { rows, filledYears } = filledNationalTrends()
  const meta = filledYears.length
    ? { filledYears, method: 'Missing years summed from state-trends' }
    : {}
  return withMeta(rows, { meta })
}

const TYPE_COUNT_FIELD = {
  'violent-crime': 'violentCrime',
  murder: 'homicide',
  rape: 'rape',
  robbery: 'robbery',
  'aggravated-assault': 'aggravatedAssault',
  'property-crime': 'propertyCrime',
  burglary: 'burglary',
  larceny: 'larceny',
  'motor-vehicle-theft': 'motorVehicleTheft',
}

const VIOLENT_TYPE_SLUGS = new Set(['violent-crime', 'murder', 'rape', 'robbery', 'aggravated-assault'])
const PROPERTY_TYPE_SLUGS = new Set(['property-crime', 'burglary', 'larceny', 'motor-vehicle-theft'])
const TOTAL_TYPE_SLUGS = new Set(['violent-crime', 'property-crime'])

function filledCrimeTypes() {
  if (cache.has('crime-types-filled')) return cache.get('crime-types-filled')
  const raw = loadJson('crime-types.json')
  const filledSet = new Set()
  const rows = Array.isArray(raw) ? raw.map((type) => {
    const slug = String(type.slug || type.key || '')
    const field = TYPE_COUNT_FIELD[slug]
    const history = Array.isArray(type.nationalHistory) ? type.nationalHistory.map((row) => ({ ...row })) : []
    if (field && history.length) {
      const years = new Set(history.map((row) => Number(row.year)))
      const numericYears = history.map((row) => Number(row.year)).filter(Number.isFinite)
      const minYear = Math.min(...numericYears)
      const maxYear = Math.max(...numericYears)
      for (let year = minYear; year <= maxYear; year += 1) {
        if (years.has(year)) continue
        const computed = stateNationalYear(year)
        if (!computed) continue
        const count = computed[field]
        history.push({ year, count, rate: rateOf(count, computed.population, 1) })
        filledSet.add(year)
      }
      history.sort((a, b) => Number(a.year) - Number(b.year))
    }
    const category = VIOLENT_TYPE_SLUGS.has(slug) ? 'violent' : PROPERTY_TYPE_SLUGS.has(slug) ? 'property' : ''
    return {
      ...type,
      category,
      isTotal: TOTAL_TYPE_SLUGS.has(slug),
      nationalHistory: history,
    }
  }) : []
  const result = { rows, filledYears: [...filledSet].sort((a, b) => a - b) }
  cache.set('crime-types-filled', result)
  return result
}

function getCrimeTypes() {
  const { rows, filledYears } = filledCrimeTypes()
  const meta = filledYears.length
    ? { filledYears, method: 'Missing years summed from state-trends' }
    : {}
  return withMeta(rows, { meta })
}

function getArrests() {
  return withMeta(loadJson('arrest-data.json'))
}

function cleanHomicideLabel(raw) {
  return String(raw || '')
    .replace(/[\d,]+$/, '')
    .replace(/:\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const FIREARM_PART_LABELS = new Set([
  'Handguns', 'Firearms, type not stated', 'Rifles', 'Other guns', 'Shotguns',
])

function cleanHomicideData() {
  if (cache.has('homicide-clean')) return cache.get('homicide-clean')
  const raw = loadJson('homicide-data.json')
  const yearly = Array.isArray(raw.yearlyWeapons) ? raw.yearlyWeapons : []
  const lastYear = yearly.length ? yearly[yearly.length - 1] : null
  const weaponYear = lastYear && Number.isFinite(Number(lastYear.year)) ? Number(lastYear.year) : null
  const victims = Number(raw.totalVictims?.total)
  let weaponTotal = Number.isFinite(victims) && victims > 0 ? victims : 0

  const weaponRows = (Array.isArray(raw.weaponBreakdown) ? raw.weaponBreakdown : []).map((row) => {
    const original = String(row.weapon || '')
    const subtotal = /total firearms/i.test(original) || /:\s*$/.test(original)
    let weapon = cleanHomicideLabel(original)
    if (/^total firearms$/i.test(weapon)) weapon = 'Firearms'
    const group = subtotal || FIREARM_PART_LABELS.has(weapon) ? 'firearms' : 'other'
    return {
      weapon,
      count: Number(row.count) || 0,
      pct: 0,
      subtotal,
      group,
    }
  })

  if (!weaponTotal) {
    weaponTotal = weaponRows
      .filter((row) => row.subtotal || row.group !== 'firearms')
      .reduce((sum, row) => sum + row.count, 0)
  }

  const cleanWeapons = weaponRows.map((row) => ({
    ...row,
    pct: weaponTotal > 0 ? Math.round((row.count / weaponTotal) * 1000) / 10 : 0,
  }))

  const cleanCircumstances = (Array.isArray(raw.circumstanceBreakdown) ? raw.circumstanceBreakdown : []).map((row) => {
    const original = String(row.circumstance || '')
    return {
      ...row,
      circumstance: cleanHomicideLabel(original),
      subtotal: /:\s*$/.test(original),
    }
  })

  const result = {
    ...raw,
    weaponBreakdown: cleanWeapons,
    circumstanceBreakdown: cleanCircumstances,
    weaponYear,
    weaponTotal,
  }
  cache.set('homicide-clean', result)
  return result
}

function getHomicide() {
  return withMeta(cleanHomicideData())
}

function getHateCrime() {
  return withMeta(loadJson('hate-crime-by-state.json'))
}

function getStateByAbbr(abbr) {
  const needle = String(abbr || '').trim().toUpperCase()
  if (!needle) return null
  const summary = loadJson('state-summary.json')
  const base = summary.find((s) => String(s.abbr || '').toUpperCase() === needle)
  if (!base) return null
  let years = []
  try {
    const trends = loadJson('state-trends.json')
    const row = trends.find((s) => String(s.abbr || '').toUpperCase() === needle)
    years = Array.isArray(row?.years) ? row.years : []
  } catch {
    years = []
  }
  return withMeta({ ...base, years }, { meta: { abbr: needle, yearCount: years.length } })
}

function getStateSummary(year) {
  const summary = loadJson('state-summary.json')
  if (!year) return withMeta(summary, { meta: { year: 2024, count: summary.length } })

  const y = Number(year)
  try {
    const trends = loadJson('state-trends.json')
    const fromTrends = trends.map((row) => {
      const series = row.years || row.series || []
      const point = series.find((s) => Number(s.year) === y)
      if (!point) return null
      const base = summary.find((s) => s.abbr === row.abbr) || {}
      return {
        abbr: row.abbr,
        name: row.name,
        population: point.population || base.population,
        violentCrime: point.violentCrime,
        violentRate: point.violentRate,
        propertyCrime: point.propertyCrime,
        propertyRate: point.propertyRate,
        homicide: point.homicide,
        homicideRate: point.homicideRate,
        violentChange: point.violentChange,
        propertyChange: point.propertyChange,
        year: y,
      }
    }).filter(Boolean)
    if (fromTrends.length) {
      return withMeta(fromTrends, { meta: { year: y, count: fromTrends.length, source: 'state-trends' } })
    }
  } catch {
    /* fall through */
  }

  try {
    const history = loadJson('state_crime.json')
    const rows = history
      .filter((r) => Number(r.Year) === y)
      .map((r) => {
        const rates = r.Data?.Rates || {}
        const base = summary.find((s) => s.name === r.State) || {}
        return {
          abbr: base.abbr,
          name: r.State,
          population: r.Data?.Population || base.population,
          violentRate: rates.Violent?.All,
          propertyRate: rates.Property?.All,
          homicideRate: rates.Violent?.Murder,
          year: y,
        }
      })
    if (rows.length) {
      return withMeta(rows, { meta: { year: y, count: rows.length, source: 'state_crime' } })
    }
  } catch {
    /* fall through */
  }

  return withMeta(summary, { meta: { year: 2024, count: summary.length, note: `No rows for year ${y}; returned latest summary` } })
}

function normalizeCity(c) {
  return c
}

function searchCities({ q = '', state = '', limit = 50, offset = 0 } = {}) {
  const cities = loadJson('city-index.json')
  const query = String(q || '').trim().toLowerCase()
  const stateFilter = String(state || '').trim().toLowerCase()
  const lim = Math.min(Math.max(Number(limit) || 50, 1), 200)
  const off = Math.max(Number(offset) || 0, 0)

  let filtered = cities
  if (stateFilter) {
    filtered = filtered.filter((c) => {
      const st = String(c.state || '').toLowerCase()
      const abbr = String(c.abbr || '').toLowerCase()
      return st === stateFilter || abbr === stateFilter || st.includes(stateFilter)
    })
  }
  if (query) {
    filtered = filtered.filter((c) => {
      const hay = `${c.city || ''} ${c.state || ''} ${c.slug || ''}`.toLowerCase()
      return hay.includes(query)
    })
  }

  const total = filtered.length
  const slice = filtered.slice(off, off + lim).map(normalizeCity)
  return withMeta(slice, {
    meta: {
      total,
      limit: lim,
      offset: off,
      q: query || undefined,
      state: stateFilter || undefined,
    },
  })
}

function dataDirExists() {
  return fs.existsSync(DATA_DIR)
}

/** Optional CSV enrichment (2024 PlainCrime city rows) keyed by city|state lower. */
let csvByKey = null
let csvBySlug = null

function slugifyCity(city, state) {
  return `${String(city || '').trim()}-${String(state || '').trim()}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

function ensureCsvIndex() {
  if (csvByKey) return
  csvByKey = new Map()
  csvBySlug = new Map()
  const full = dataPath('plaincrime-city-crime.csv')
  if (!fs.existsSync(full)) return
  const raw = fs.readFileSync(full, 'utf8')
  const lines = raw.split(/\r?\n/).filter((line) => line && !line.startsWith('#'))
  if (lines.length < 2) return
  const header = lines[0].split(',').map((h) => h.trim().replace(/^"|"$/g, ''))
  const idx = (name) => header.findIndex((h) => h.toLowerCase() === name.toLowerCase())
  const iCity = ['city_name', 'city', 'City'].map(idx).find((i) => i >= 0)
  const iState = ['state_abbr', 'state', 'State'].map(idx).find((i) => i >= 0)
  if (iCity == null || iState == null || iCity < 0 || iState < 0) return

  let summaryByAbbr = null
  try {
    summaryByAbbr = new Map(loadJson('state-summary.json').map((s) => [String(s.abbr || '').toUpperCase(), s.name]))
  } catch (_) {
    summaryByAbbr = new Map()
  }

  for (let li = 1; li < lines.length; li++) {
    const cols = lines[li].split(',')
    if (cols.length < header.length) continue
    const row = {}
    for (let i = 0; i < header.length; i++) row[header[i]] = cols[i]?.trim().replace(/^"|"$/g, '')
    const city = row.city_name || row.city || row.City || cols[iCity]
    const stateAbbr = (row.state_abbr || row.state || row.State || cols[iState] || '').toUpperCase()
    const stateName = summaryByAbbr.get(stateAbbr) || stateAbbr
    if (!city || !stateAbbr) continue
    const normalized = {
      ...row,
      city,
      state: stateName,
      stateAbbr,
      population: row.population != null ? Number(row.population) : undefined,
      violent_crime: row.violent_crime != null ? Number(row.violent_crime) : undefined,
      murder: row.murder != null ? Number(row.murder) : undefined,
      rape: row.rape != null ? Number(row.rape) : undefined,
      robbery: row.robbery != null ? Number(row.robbery) : undefined,
      aggravated_assault: row.aggravated_assault != null ? Number(row.aggravated_assault) : undefined,
      property_crime: row.property_crime != null ? Number(row.property_crime) : undefined,
      burglary: row.burglary != null ? Number(row.burglary) : undefined,
      larceny: row.larceny != null ? Number(row.larceny) : undefined,
      motor_vehicle_theft: row.motor_vehicle_theft != null ? Number(row.motor_vehicle_theft) : undefined,
      arson: row.arson != null ? Number(row.arson) : undefined,
      year: row.year != null ? Number(row.year) : undefined,
    }
    const key = `${String(city).toLowerCase()}|${String(stateName).toLowerCase()}`
    const keyAbbr = `${String(city).toLowerCase()}|${stateAbbr.toLowerCase()}`
    const slug = slugifyCity(city, stateName)
    csvByKey.set(key, normalized)
    csvByKey.set(keyAbbr, normalized)
    csvBySlug.set(slug, normalized)
  }
}

function getCityCsvExtras(slugOrCity, state) {
  ensureCsvIndex()
  if (!csvBySlug) return null
  if (state) {
    const key = `${String(slugOrCity).toLowerCase()}|${String(state).toLowerCase()}`
    return csvByKey.get(key) || null
  }
  const slug = String(slugOrCity || '').toLowerCase()
  return csvBySlug.get(slug) || null
}

function getCityBySlug(slug) {
  const cities = loadJson('city-index.json')
  const needle = String(slug || '').trim().toLowerCase()
  const city = cities.find((c) => String(c.slug || '').toLowerCase() === needle)
  if (!city) return null
  const csv = getCityCsvExtras(city.slug) || getCityCsvExtras(city.city, city.state)
  return withMeta({ ...city, csv2024: csv || undefined })
}

module.exports = {
  ATTRIBUTION,
  DATA_DIR,
  dataDirExists,
  getStats,
  getNationalTrends,
  getStateSummary,
  getStateByAbbr,
  searchCities,
  getCityBySlug,
  getCrimeTypes,
  getArrests,
  getHomicide,
  getHateCrime,
  getCityCsvExtras,
  loadJson,
}
