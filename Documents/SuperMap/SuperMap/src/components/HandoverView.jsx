import { useNavigate } from 'react-router-dom'
import handoverNotes from '../docs/handover.md?raw'
import MarkdownDoc from './MarkdownDoc'
import './HandoverView.css'

function downloadNotes() {
  const blob = new Blob([handoverNotes], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'HANDOVER.md'
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

/**
 * The handover note as a page, so it travels with the build it describes
 * instead of living in a folder only the person who wrote it can see.
 */
export default function HandoverView() {
  const navigate = useNavigate()

  return (
    <div className="handover-page">
      <div className="xp-page-tools">
        <span className="handover-title">HANDOVER.MD</span>
        <span className="handover-crumb">where this build stands, and what is left</span>
        <span className="xp-spacer" />
        <button type="button" onClick={downloadNotes}>Download .md</button>
        <button type="button" onClick={() => navigate('/dashboard')}>Back to the desk</button>
      </div>
      <div className="handover-sheet">
        <MarkdownDoc text={handoverNotes} />
      </div>
    </div>
  )
}
