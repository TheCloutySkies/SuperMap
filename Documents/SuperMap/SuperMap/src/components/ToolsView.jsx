import { useEffect, useRef } from 'react'
import './ToolsView.css'
import { TOOLS_LIST } from './toolsList'
import ForensicsView from './ForensicsView'
import ResourcesView from './ResourcesView'

/**
 * Tools and resources in one place: the tool tabs and the link directory
 * share one page, so nothing is split across two windows or two buttons.
 */
export default function ToolsView({ activeToolId, onToolChange, resourcesScrollRef }) {
  const activeTool = activeToolId || 'adsb'
  const tool = TOOLS_LIST.find((t) => t.id === activeTool) || TOOLS_LIST.find((t) => t.id === 'adsb')
  const linksRef = useRef(null)

  useEffect(() => {
    if (!resourcesScrollRef) return
    resourcesScrollRef.current = {
      ...(resourcesScrollRef.current || {}),
      scrollToTools: () => linksRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    }
  }, [resourcesScrollRef])

  return (
    <div className="xp-page tools-resources">
      <div className="xp-page-tools">
        <menu role="tablist" className="xp-tabs" aria-label="Select tool">
          {TOOLS_LIST.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={activeTool === t.id}
              onClick={() => onToolChange && onToolChange(t.id)}
            >
              {t.title}
            </button>
          ))}
        </menu>
        <span className="xp-spacer" />
        <button type="button" onClick={() => linksRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
          Resources
        </button>
      </div>
      <div className={`xp-page-body tools-resources-body${tool?.native === 'forensics' ? ' tools-resources-body--bench' : ''}`}>
        {tool?.native === 'forensics' ? (
          <div className="tools-resources-bench">
            <ForensicsView />
          </div>
        ) : (
          <>
            <p className="xp-note">
              {tool?.desc}
              {tool?.apiDocsUrl ? (
                <>
                  {' '}
                  <a href={tool.apiDocsUrl} target="_blank" rel="noopener noreferrer">API docs</a>
                </>
              ) : null}
            </p>
            <div className="tools-view-embed-wrap">
              <iframe
                title={tool?.title || 'Tool'}
                src={tool?.embedUrl}
                className="tools-view-iframe"
                sandbox="allow-scripts allow-same-origin allow-popups allow-forms allow-modals"
                referrerPolicy="no-referrer-when-downgrade"
              />
            </div>
          </>
        )}

        <section className="tools-resources-links" ref={linksRef} aria-label="Resources">
          <h2 className="tools-resources-heading">Resources</h2>
          <p className="xp-note">Links to sources and tools, by kind. Open one here or in a new tab.</p>
          <ResourcesView embedded resourcesScrollRef={resourcesScrollRef} />
        </section>
      </div>
    </div>
  )
}
