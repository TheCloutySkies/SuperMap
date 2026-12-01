import { Fragment, useMemo } from 'react'
import { parseMarkdown } from '../lib/markdownBlocks'
import './MarkdownDoc.css'

const BOLD = /\*\*([^*]+)\*\*/
const CODE = /`([^`]+)`/

/**
 * Bold and inline code read as themselves; everything else stays text, so a
 * note can never carry markup the browser would run.
 */
function inlineNodes(text, keyBase) {
  const nodes = []
  let rest = String(text == null ? '' : text)
  let index = 0
  while (rest) {
    const bold = BOLD.exec(rest)
    const code = CODE.exec(rest)
    const match = [bold, code].filter(Boolean).sort((a, b) => a.index - b.index)[0]
    if (!match) break
    if (match.index > 0) nodes.push(<Fragment key={`${keyBase}-t${index}`}>{rest.slice(0, match.index)}</Fragment>)
    index += 1
    if (match === bold) {
      nodes.push(<strong key={`${keyBase}-b${index}`}>{inlineNodes(match[1], `${keyBase}-b${index}`)}</strong>)
    } else {
      nodes.push(<code key={`${keyBase}-c${index}`}>{match[1]}</code>)
    }
    rest = rest.slice(match.index + match[0].length)
  }
  if (rest) nodes.push(<Fragment key={`${keyBase}-end`}>{rest}</Fragment>)
  return nodes
}

function renderList(block, key) {
  const counters = []
  return (
    <ul className="md-list" key={key}>
      {block.items.map((item, index) => {
        counters[item.depth] = item.ordered ? (counters[item.depth] || 0) + 1 : 0
        const marker = item.ordered ? `${counters[item.depth]}.` : '\u2022'
        return (
          <li key={`${key}-i${index}`} className={`md-item md-item--d${item.depth}`}>
            <span className="md-marker">{marker}</span>
            <span className="md-item-text">{inlineNodes(item.text, `${key}-i${index}`)}</span>
          </li>
        )
      })}
    </ul>
  )
}

/**
 * A Markdown document drawn as page text: headings, lists, code, quotes.
 * @param {{ text: string, className?: string }} props
 */
export default function MarkdownDoc({ text, className = '' }) {
  const blocks = useMemo(() => parseMarkdown(text), [text])

  return (
    <div className={['md-doc', className].filter(Boolean).join(' ')}>
      {blocks.map((block, index) => {
        const key = `md-${index}`
        if (block.type === 'heading') {
          const level = Math.min(3, Math.max(1, block.level))
          const Tag = `h${level}`
          return (
            <Tag key={key} className={`md-heading md-heading--${level}`}>
              {inlineNodes(block.text, key)}
            </Tag>
          )
        }
        if (block.type === 'paragraph') return <p key={key}>{inlineNodes(block.text, key)}</p>
        if (block.type === 'list') return renderList(block, key)
        if (block.type === 'quote') return <blockquote key={key}>{inlineNodes(block.text, key)}</blockquote>
        if (block.type === 'code') {
          return (
            <pre key={key} className="md-code">
              <code>{block.lines.join('\n')}</code>
            </pre>
          )
        }
        if (block.type === 'rule') return <hr key={key} className="md-rule" />
        return null
      })}
    </div>
  )
}
