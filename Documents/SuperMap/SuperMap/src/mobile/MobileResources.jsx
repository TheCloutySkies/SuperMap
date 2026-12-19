/**
 * Resources on a phone: the desk's own directories, folded into sections.
 * Every entry is a link out; the desktop keeps the search and the previews.
 */
import { RESOURCE_SECTIONS } from '../components/ResourcesView'

export default function MobileResources() {
  return (
    <div className="mob-stack">
      <section className="mob-card">
        <p className="mob-card-kicker">Resources</p>
        <p className="mob-card-text">
          The sites Good Palantir links to, by kind. Open a section, then a link, and it opens in the browser.
        </p>
      </section>

      <div className="mob-sections">
        {RESOURCE_SECTIONS.map((section) => (
          <details className="mob-details" key={section.id}>
            <summary>
              <span>{section.title}</span>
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
    </div>
  )
}
