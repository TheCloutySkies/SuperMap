/**
 * Tabs inside a panel that can be dragged into a new order.
 *
 * Native drag events keep this small: a tab is picked up, another tab accepts
 * the drop, and the order is handed back to whoever owns it (persisted there).
 * A tab is either its own id, which is also its words, or `{ id, label }`, so a
 * surface whose ids are lowercase keys can still show a word on each tab.
 */
import { useState } from 'react'

function idOf(tab) {
  return typeof tab === 'string' ? tab : tab?.id
}

function labelOf(tab) {
  if (typeof tab === 'string') return tab
  return tab?.label ?? tab?.id ?? ''
}

export default function DraggableTabs({ tabs, active, onChange, onReorder, label = 'Tabs' }) {
  const [from, setFrom] = useState(null)
  const [over, setOver] = useState(null)

  return (
    <div className="op-tabs" role="tablist" aria-label={label}>
      {tabs.map((tab, index) => {
        const id = idOf(tab)
        return (
          <button
            key={id}
            type="button"
            role="tab"
            draggable
            aria-selected={active === id}
            className={`${active === id ? 'is-on' : ''}${over === index && from != null && from !== index ? ' is-drop' : ''}`}
            onClick={() => onChange(id)}
            onDragStart={(event) => {
              setFrom(index)
              event.dataTransfer?.setData('text/plain', id)
              if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
            }}
            onDragOver={(event) => {
              event.preventDefault()
              setOver(index)
            }}
            onDragLeave={() => setOver((current) => (current === index ? null : current))}
            onDrop={(event) => {
              event.preventDefault()
              if (from != null && from !== index) onReorder?.(from, index)
              setFrom(null)
              setOver(null)
            }}
            onDragEnd={() => { setFrom(null); setOver(null) }}
          >
            {labelOf(tab)}
          </button>
        )
      })}
    </div>
  )
}
