/**
 * Tools on a phone: the same list the desktop shows, one row per tool.
 * A tool with a site of its own opens there; the media bench opens in the app.
 */
import { useNavigate } from 'react-router-dom'
import { TOOLS_LIST } from '../components/toolsList'

export default function MobileTools() {
  const navigate = useNavigate()

  function openTool(tool) {
    if (tool.native === 'forensics') {
      navigate('/forensics')
      return
    }
    if (tool.embedUrl) window.open(tool.embedUrl, '_blank', 'noopener,noreferrer')
  }

  return (
    <div className="mob-stack">
      <section className="mob-card">
        <p className="mob-card-kicker">Tools</p>
        <p className="mob-card-text">
          Each tool opens on its own site, or in this app when it runs here. The console embeds stay on the desktop.
        </p>
      </section>

      <ul className="mob-list mob-list--cards">
        {TOOLS_LIST.map((tool) => (
          <li key={tool.id}>
            <button type="button" className="mob-row" onClick={() => openTool(tool)}>
              <span className="mob-row-title">{tool.title}</span>
              <span className="mob-row-meta">{tool.desc}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
