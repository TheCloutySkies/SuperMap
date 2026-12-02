import { useState, useEffect } from 'react'
import { BASEMAPS } from '../constants'
import OverpassConsole from './OverpassConsole'
import LiveuamapRssWidget from './LiveuamapRssWidget'
import './RightSidebar.css'

const OSINT_LAYER_SECTIONS = [
  {
    title: 'Live Threat Monitoring',
    layers: [
      { key: 'liveWildfires', label: 'Live Wildfires' },
      { key: 'usgsEarthquakes', label: 'USGS Earthquakes' },
      { key: 'ucdpEvents', label: 'UCDP conflict events', hint: 'Georeferenced events · snapshot' },
      { key: 'warspottingLosses', label: 'Equipment losses', hint: 'WarSpotting · snapshot' },
      { key: 'satelliteTracks', label: 'Satellite tracks', hint: 'CelesTrak ground tracks · snapshot' },
      { key: 'radiationSafecast', label: 'Radiation (Safecast)', hint: 'Citizen sensors · snapshot' },
      { key: 'weatherBalloons', label: 'Weather balloons', hint: 'SondeHub · snapshot' },
      { key: 'emscEarthquakes', label: 'EMSC Earthquakes (global)' },
      { key: 'usgsVolcanoes', label: 'USGS Elevated Volcanoes', hint: 'Active alert notices · free' },
      { key: 'nwsAlerts', label: 'NWS Weather Alerts (US)', hint: 'Watches / warnings · free' },
      { key: 'nhcTropical', label: 'NHC Tropical Cyclones', hint: 'Atlantic / EP / CP centers' },
      { key: 'iodaOutages', label: 'Internet Outages (IODA)' },
    ],
  },
  {
    title: 'Transportation (Tactical)',
    layers: [
      { key: 'milAircraft', label: 'Military Aircraft (adsb.lol)' },
      { key: 'milShips', label: 'Military Ships (Open Waters)' },
    ],
  },
  {
    title: 'Environment & Weather',
    layers: [
      { key: 'noaaRadar', label: 'Weather radar' },
      { key: 'dayNightTerminator', label: 'Day / Night Terminator' },
      { key: 'sentinel2BurnScars', label: 'NASA GIBS (MODIS True Color)', hasTimeFilter: true },
    ],
  },
  {
    title: 'Conflict Overlays',
    layers: [
      { key: 'ukraineFrontline', label: 'Ukraine Frontline (DeepState)' },
    ],
  },
  {
    title: 'Surveillance & Utilities',
    layers: [
      { key: 'dataCenters', label: 'Data Centers (ATLAS)', hint: '6,266+ locations worldwide' },
      { key: 'utilityOutages', label: 'Utility Outages (US)', hint: 'US only; use Power Grid for worldwide' },
    ],
  },
  {
    title: 'FCC & Towers',
    layers: [
      { key: 'fccTowers', label: 'FCC / Towers', hint: 'Backend or Overpass cell towers' },
      { key: 'odintRegions', label: 'ODINT Recon Regions', hint: 'Digital infrastructure recon (ringmast4r/ODINT)' },
      { key: 'surveillanceCapabilities', label: 'Surveillance Capabilities (US)', hint: 'EFF Atlas + contracts (ringmast4r)' },
    ],
  },
  {
    title: 'Areas of Interest (AOI)',
    layers: [
      { key: 'aoiDraw', label: 'Draw Tool' },
    ],
  },
]

const CONFLICT_LAYER_SECTIONS = [
  {
    title: 'Conflict & Disasters',
    layers: [
      { key: 'gdacs', label: 'GDACS (Disasters)' },
      { key: 'emscEarthquakes', label: 'EMSC Earthquakes (global)' },
      { key: 'usgsVolcanoes', label: 'USGS Elevated Volcanoes' },
      { key: 'nwsAlerts', label: 'NWS Weather Alerts (US)' },
      { key: 'nhcTropical', label: 'NHC Tropical Cyclones' },
      { key: 'sentinel2BurnScars', label: 'NASA GIBS (MODIS True Color)', hasTimeFilter: true },
    ],
  },
]

const CRIME_LAYER_SECTIONS = [
  {
    title: 'Crime layers',
    layers: [
      { key: 'crimeStateRates', label: 'State violent crime rates', hint: 'Choropleth · FBI UCR / PlainCrime' },
      { key: 'crimeCityHighlight', label: 'Highlight selected city', hint: 'After city search fly-to' },
    ],
  },
]

const SENTINEL_TIME_OPTIONS = [
  { value: '24h', label: '24h ago' },
  { value: '1w', label: '1 week ago' },
  { value: '1m', label: '1 month ago' },
]

const EVENT_COUNTRY_OPTIONS = [
  { value: '', label: 'All countries' },
  { value: 'US', label: 'United States' },
  { value: 'GB', label: 'United Kingdom' },
  { value: 'UA', label: 'Ukraine' },
  { value: 'RU', label: 'Russia' },
  { value: 'IL', label: 'Israel' },
  { value: 'PS', label: 'Palestine' },
  { value: 'SY', label: 'Syria' },
  { value: 'IQ', label: 'Iraq' },
  { value: 'AF', label: 'Afghanistan' },
  { value: 'CN', label: 'China' },
  { value: 'TW', label: 'Taiwan' },
  { value: 'DE', label: 'Germany' },
  { value: 'FR', label: 'France' },
  { value: 'PL', label: 'Poland' },
  { value: 'TR', label: 'Turkey' },
  { value: 'IR', label: 'Iran' },
  { value: 'SA', label: 'Saudi Arabia' },
  { value: 'YE', label: 'Yemen' },
  { value: 'ET', label: 'Ethiopia' },
  { value: 'SD', label: 'Sudan' },
  { value: 'SS', label: 'South Sudan' },
  { value: 'LY', label: 'Libya' },
  { value: 'ML', label: 'Mali' },
  { value: 'NG', label: 'Nigeria' },
]

export default function RightSidebar({
  visible,
  onClose,
  isMapView,
  activeView,
  basemapId,
  onBasemapChange,
  overlayBasemapId = null,
  onOverlayBasemapChange,
  overlayOpacity = 0.6,
  onOverlayOpacityChange,
  layerToggles = {},
  onLayerTogglesChange,
  onOverpassResults,
  onOverpassLoading,
  sentinelTime = '24h',
  onSentinelTimeChange,
  eventCountry = '',
  eventFilterByView = false,
  onEventCountryChange,
  onEventFilterByViewChange,
}) {
  const [overpassOpen, setOverpassOpen] = useState(false)
  const handleLayerToggle = (key, checked) => {
    onLayerTogglesChange?.((prev) => ({ ...prev, [key]: checked }))
  }

  useEffect(() => {
    const open = () => setOverpassOpen(true)
    window.addEventListener('supermap-open-overpass', open)
    return () => window.removeEventListener('supermap-open-overpass', open)
  }, [])

  if (!visible) return null

  const isConflictMap = activeView === 'conflict-map'
  const isCrimeMap = activeView === 'crime-map'
  const isExploreMap = activeView === 'explore-map'
  const isGeolocateMap = activeView === 'geolocate-map'
  const isFlockMap = activeView === 'flock-map'
  const isLiveWebcams = activeView === 'live-webcams'
  const sections = isCrimeMap
    ? CRIME_LAYER_SECTIONS
    : isConflictMap
      ? CONFLICT_LAYER_SECTIONS
      : OSINT_LAYER_SECTIONS

  return (
    <aside className="sidebar sidebar-right">
      {onClose && (
        <div className="sidebar-right-mobile-header">
          <span className="sidebar-right-mobile-title">Layers</span>
          <button type="button" className="sidebar-right-close" onClick={onClose} aria-label="Close layers" title="Close">−</button>
        </div>
      )}
      {isMapView && !isGeolocateMap && (
        <section className="right-sidebar-section">
          <h3>Base layer</h3>
          <div className="basemap-list">
            {BASEMAPS.map((b) => (
              <label
                key={b.id}
                className={`basemap-option ${b.type === 'placeholder' ? 'disabled' : ''} ${basemapId === b.id ? 'active' : ''}`}
              >
                <input
                  type="radio"
                  name="basemap"
                  value={b.id}
                  checked={basemapId === b.id}
                  onChange={() => b.type !== 'placeholder' && onBasemapChange(b.id)}
                  disabled={b.type === 'placeholder'}
                />
                <span className="basemap-label">{b.label}</span>
                {b.type === 'placeholder' && b.description && (
                  <span className="basemap-hint">{b.description}</span>
                )}
              </label>
            ))}
          </div>
          {onOverlayBasemapChange && (
            <>
              <h3 className="right-sidebar-overlay-heading">Overlay (stack on base)</h3>
              <div className="basemap-list overlay-list">
                <label className={`basemap-option ${!overlayBasemapId ? 'active' : ''}`}>
                  <input
                    type="radio"
                    name="overlay"
                    checked={!overlayBasemapId}
                    onChange={() => onOverlayBasemapChange(null)}
                  />
                  <span className="basemap-label">None</span>
                </label>
                {BASEMAPS.filter((b) => b.type === 'raster' && b.id !== basemapId).map((b) => (
                  <label key={b.id} className={`basemap-option ${overlayBasemapId === b.id ? 'active' : ''}`}>
                    <input
                      type="radio"
                      name="overlay"
                      value={b.id}
                      checked={overlayBasemapId === b.id}
                      onChange={() => onOverlayBasemapChange(b.id)}
                    />
                    <span className="basemap-label">{b.label}</span>
                  </label>
                ))}
              </div>
              {overlayBasemapId && onOverlayOpacityChange && (
                <div className="overlay-opacity-row">
                  <label className="overlay-opacity-label">
                    Overlay opacity
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      value={overlayOpacity}
                      onChange={(e) => onOverlayOpacityChange(Number(e.target.value))}
                      className="overlay-opacity-slider"
                    />
                    <span className="overlay-opacity-value">{Math.round(overlayOpacity * 100)}%</span>
                  </label>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {isMapView && isExploreMap && (
        <>
          <section className="right-sidebar-section">
            <h3>Explore mode</h3>
            <p className="layers-hint">Draw, measure, minimap. Weather and coordinates follow map center.</p>
          </section>
          <section className="right-sidebar-section intelligence-layer-manager">
            <h3>Layers</h3>
            {sections.map((section) => (
              <div key={section.title} className="layer-subsection">
                <h4>{section.title}</h4>
                <div className="toggle-list">
                  {section.layers.map(({ key, label, placeholder, statusKey, hasTimeFilter, hint }) => (
                    <div key={key} className="toggle-option-wrapper">
                      <label className={`toggle-option ${placeholder ? 'placeholder' : ''}`}>
                        <input
                          type="checkbox"
                          checked={!!layerToggles[key]}
                          onChange={(e) => handleLayerToggle(key, e.target.checked)}
                          disabled={placeholder}
                        />
                        <span>{label}</span>
                        {placeholder && <span className="layer-placeholder-tag">Placeholder</span>}
                      </label>
                      {hint && layerToggles[key] && (
                        <span className="layer-hint">{hint}</span>
                      )}
                      {key === 'powerGrid' && layerToggles[key] && (
                        <span className="layer-hint">Zoom 14+ to load</span>
                      )}
                      {key === 'sentinel2BurnScars' && layerToggles[key] && (
                        <span className="layer-hint">NASA GIBS MODIS Terra true-color tiles</span>
                      )}
                      {hasTimeFilter && layerToggles[key] && (
                        <div className="sentinel-time-filter">
                          <span className="sentinel-time-label">Historical:</span>
                          <div className="sentinel-time-btns">
                            {SENTINEL_TIME_OPTIONS.map(({ value, label: l }) => (
                              <button
                                key={value}
                                type="button"
                                className={`sentinel-time-btn ${sentinelTime === value ? 'active' : ''}`}
                                onClick={() => onSentinelTimeChange?.(value)}
                              >
                                {l}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </section>
        </>
      )}
      {isMapView && isGeolocateMap && (
        <>
          <section className="right-sidebar-section">
            <h3>Geolocate</h3>
            <p className="layers-hint">
              Street basemap with Overpass presets for the visible area.
              Open the <strong>⚒ map tools</strong> button, then tap <strong>Presets</strong> to run queries.
              Use <strong>Locate</strong> in the same menu to center on your position.
            </p>
          </section>
        </>
      )}

      {isMapView && isFlockMap && (
        <section className="right-sidebar-section">
          <h3>Flock Cameras</h3>
          <p className="layers-hint">
            ALPR camera locations for the United States. Pan and zoom to explore an area.
            Zoom in past level 14 to see the wedge each camera faces through, where the
            record gives a direction (about 40° over 30 m, estimated).
            Data: DeFlock Maps (FoggedLens/deflockhopper_maps) · OSM-derived.
          </p>
        </section>
      )}

      {isMapView && isLiveWebcams && (
        <section className="right-sidebar-section">
          <h3>Live Webcams</h3>
          <p className="layers-hint">
            Windy webcams for the visible area. Zoom to level 8+ to load cameras; pan to refresh.
            Click a marker for a preview and link to the Windy player.
          </p>
        </section>
      )}

      {isMapView && !isConflictMap && !isExploreMap && !isGeolocateMap && !isFlockMap && !isLiveWebcams && (
        <>
          <section className="right-sidebar-section">
            <button
              type="button"
              className="overpass-console-btn"
              onClick={() => setOverpassOpen(true)}
            >
              Open Overpass Console
            </button>
          </section>

          <section className="right-sidebar-section intelligence-layer-manager">
            <h3>Intelligence Layer Manager</h3>
            <p className="layers-hint">Layers are added/removed from the map when toggled.</p>
            {sections.map((section) => (
              <div key={section.title} className="layer-subsection">
                <h4>{section.title}</h4>
                <div className="toggle-list">
                  {section.layers.map(({ key, label, placeholder, statusKey, hasTimeFilter, hint }) => (
                    <div key={key} className="toggle-option-wrapper">
                      <label className={`toggle-option ${placeholder ? 'placeholder' : ''}`}>
                        <input
                          type="checkbox"
                          checked={!!layerToggles[key]}
                          onChange={(e) => handleLayerToggle(key, e.target.checked)}
                          disabled={placeholder}
                        />
                        <span>{label}</span>
                        {placeholder && <span className="layer-placeholder-tag">Placeholder</span>}
                      </label>
                      {hint && layerToggles[key] && (
                        <span className="layer-hint">{hint}</span>
                      )}
                      {key === 'powerGrid' && layerToggles[key] && (
                        <span className="layer-hint">Zoom 14+ to load</span>
                      )}
                      {key === 'sentinel2BurnScars' && layerToggles[key] && (
                        <span className="layer-hint">NASA GIBS MODIS Terra true-color tiles</span>
                      )}
                      {hasTimeFilter && layerToggles[key] && (
                        <div className="sentinel-time-filter">
                          <span className="sentinel-time-label">Historical:</span>
                          <div className="sentinel-time-btns">
                            {SENTINEL_TIME_OPTIONS.map(({ value, label: l }) => (
                              <button
                                key={value}
                                type="button"
                                className={`sentinel-time-btn ${sentinelTime === value ? 'active' : ''}`}
                                onClick={() => onSentinelTimeChange?.(value)}
                              >
                                {l}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </section>
        </>
      )}

      {isMapView && isConflictMap && (
        <>
          <section className="right-sidebar-section">
            <h3>Event filters</h3>
            <p className="layers-hint">High-confidence events only. Filter by country or current map view.</p>
            <div className="toggle-list">
              <div className="toggle-option-wrapper">
                <label className="toggle-option">
                  <input
                    type="checkbox"
                    checked={!!eventFilterByView}
                    onChange={(e) => onEventFilterByViewChange?.(e.target.checked)}
                  />
                  <span>Only current view</span>
                </label>
                <span className="layer-hint">Show events inside visible map area</span>
              </div>
              <div className="toggle-option-wrapper">
                <label className="layer-subsection-label">Country</label>
                <select
                  className="event-country-select"
                  value={eventCountry || ''}
                  onChange={(e) => onEventCountryChange?.(e.target.value)}
                >
                  {EVENT_COUNTRY_OPTIONS.map(({ value, label }) => (
                    <option key={value || 'all'} value={value}>{label}</option>
                  ))}
                </select>
              </div>
            </div>
          </section>
          <section className="right-sidebar-section intelligence-layer-manager">
            <h3>Conflict Map Layers</h3>
            <p className="layers-hint">GDACS disasters and NASA GIBS imagery for conflict views.</p>
            {sections.map((section) => (
              <div key={section.title} className="layer-subsection">
                <h4>{section.title}</h4>
                <div className="toggle-list">
                  {section.layers.map(({ key, label, hasTimeFilter }) => (
                    <div key={key} className="toggle-option-wrapper">
                      <label className="toggle-option">
                        <input
                          type="checkbox"
                          checked={!!layerToggles[key]}
                          onChange={(e) => handleLayerToggle(key, e.target.checked)}
                        />
                        <span>{label}</span>
                      </label>
                      {key === 'sentinel2BurnScars' && layerToggles[key] && (
                        <span className="layer-hint">NASA GIBS MODIS Terra true-color tiles</span>
                      )}
                      {hasTimeFilter && layerToggles[key] && (
                        <div className="sentinel-time-filter">
                          <span className="sentinel-time-label">Historical:</span>
                          <div className="sentinel-time-btns">
                            {SENTINEL_TIME_OPTIONS.map(({ value, label: l }) => (
                              <button
                                key={value}
                                type="button"
                                className={`sentinel-time-btn ${sentinelTime === value ? 'active' : ''}`}
                                onClick={() => onSentinelTimeChange?.(value)}
                              >
                                {l}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </section>
        </>
      )}

      {overpassOpen && (
        <OverpassConsole
          onClose={() => setOverpassOpen(false)}
          onResults={(geojson) => {
            onOverpassResults?.(geojson)
            setOverpassOpen(false)
          }}
          onLoading={onOverpassLoading}
        />
      )}
    </aside>
  )
}
