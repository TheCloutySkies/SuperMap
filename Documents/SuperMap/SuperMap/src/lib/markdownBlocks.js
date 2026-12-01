/**
 * A small Markdown reader for the pages the app shows inside itself.
 *
 * It covers what a handover note or a README actually uses — headings, nested
 * bullet and numbered lists, fenced code, quotes, rules — and returns blocks
 * rather than HTML, so the renderer never needs `dangerouslySetInnerHTML` and a
 * note can carry no markup of its own.
 */

const HEADING = /^(#{1,6})\s+(.+)$/
const BULLET = /^[-*+]\s+(.+)$/
const NUMBERED = /^\d+[.)]\s+(.+)$/
const RULE = /^(?:-{3,}|\*{3,}|_{3,})$/
const FENCE = /^```/

/**
 * Read a Markdown document into blocks.
 * @param {string} source
 * @returns {Array<{type: string}>}
 */
export function parseMarkdown(source) {
  const lines = String(source == null ? '' : source).replace(/\r\n?/g, '\n').split('\n')
  const blocks = []
  let paragraph = null
  let list = null
  let code = null

  const closeParagraph = () => {
    if (paragraph && paragraph.length) blocks.push({ type: 'paragraph', text: paragraph.join(' ') })
    paragraph = null
  }
  const closeList = () => {
    if (list && list.items.length) blocks.push(list)
    list = null
  }

  for (const raw of lines) {
    if (code) {
      if (FENCE.test(raw.trim())) {
        blocks.push(code)
        code = null
      } else {
        code.lines.push(raw)
      }
      continue
    }
    if (FENCE.test(raw.trim())) {
      closeParagraph()
      closeList()
      code = { type: 'code', lines: [] }
      continue
    }
    if (!raw.trim()) {
      closeParagraph()
      closeList()
      continue
    }

    const text = raw.trim()
    if (RULE.test(text)) {
      closeParagraph()
      closeList()
      blocks.push({ type: 'rule' })
      continue
    }

    const heading = HEADING.exec(text)
    if (heading) {
      closeParagraph()
      closeList()
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2].trim() })
      continue
    }

    if (text.startsWith('> ')) {
      closeParagraph()
      closeList()
      blocks.push({ type: 'quote', text: text.slice(2).trim() })
      continue
    }

    const numbered = NUMBERED.exec(text)
    const bulleted = numbered ? null : BULLET.exec(text)
    if (numbered || bulleted) {
      closeParagraph()
      if (!list) list = { type: 'list', items: [] }
      const indent = raw.length - raw.trimStart().length
      list.items.push({
        ordered: Boolean(numbered),
        depth: Math.min(4, Math.floor(indent / 2)),
        text: (numbered || bulleted)[1].trim(),
      })
      continue
    }

    // A wrapped line under an item reads on with that item.
    if (list) {
      const item = list.items[list.items.length - 1]
      item.text = `${item.text} ${text}`
      continue
    }

    if (!paragraph) paragraph = []
    paragraph.push(text)
  }

  if (code) blocks.push(code)
  closeParagraph()
  closeList()
  return blocks
}
