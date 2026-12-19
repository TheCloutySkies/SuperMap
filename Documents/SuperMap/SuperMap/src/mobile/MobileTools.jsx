/**
 * Tools/Resources on a phone: the tool list and the link directory in one
 * place, with one search field over both. A tool with its own site opens
 * there; media forensics opens in the app.
 */
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { TOOLS_LIST } from '../components/toolsList'
import { RESOURCE_SECTIONS } from '../components/ResourcesView'
import { openExternal } from '../lib/nativeActions'

export default function MobileTools() {
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()

  const tools = useMemo(() => TOOLS_LIST.filter((tool) => {
    if (!needle) return true
    return `${tool.title} ${tool.desc}`.toLowerCase().includes(needle)
  }), [needle])

  const sections = useMemo(() => RESOURCE_SECTIONS.map((section) => {
    if (!needle) return section
    const sectionMatch = section.title.toLowerCase().includes(needle)
    const items = section.items.filter((item) => (
      `${item.name} ${item.desc || ''}`.toLowerCase().includes(needle)
    ))
    return { ...section, items: sectionMatch ? section.items : items }
  }).filter((section) => section.items.length > 0), [needle])

  function openTool(tool) {
    if (tool.native === 'forensics') {
      navigate('/forensics')
      return
    }
    if (tool.embedUrl) openExternal(tool.embedUrl)
  }

  return (
    <div className="mob-stack">
      <section className="mob-card">
        <p className="mob-card-kicker">Tools/Resources</p>
        <p className="mob-card-text">
          Tools open on their own site or in this app. Links below open in the browser.
        </p>
        <input
          type="search"
          className="mob-repo-search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search tools and links"
          aria-label="Search tools and resources"
        />
      </section>

      {tools.length ? (
        <ul className="mob-list mob-list--cards">
          {tools.map((tool) => (
            <li key={tool.id}>
              <button type="button" className="mob-row" onClick={() => openTool(tool)}>
                <span className="mob-row-title">{tool.title}</span>
                <span className="mob-row-meta">{tool.desc}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mob-card-text">No tools match that search.</p>
      )}

      <h2 className="mob-repo-heading">Resources</h2>
      {sections.length ? (
        <div className="mob-sections">
          {sections.map((section) => (
            <details className="mob-details" key={section.id}>
              <summary>
                <span>{section.title.replace(/^[^A-Za-z0-9]+/, '')}</span>
                <span className="mob-details-count">{section.items.length}</span>
              </summary>
              <ul>
                {section.items.map((item) => (
                  <li key={`${section.id}-${item.name}`}>
                    <a href={item.url} target="_blank" rel="noopener noreferrer">{item.name}</a>
                    {item.desc ? <small>{item.desc}</small> : null}
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </div>
      ) : (
        <p className="mob-card-text">No resources match that search.</p>
      )}
    </div>
  )
}
