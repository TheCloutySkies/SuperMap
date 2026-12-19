/**
 * ThielBot Analysis — ask the desk, read the answer, and open what it cited.
 *
 * The answer comes from `/api/desk/ask`, which retrieves from the same index the
 * overview searches, and a cited id is resolved against the index already in
 * memory: a chip opens the record it came from without a second fetch.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { askDesk, providerLabel } from './askDeskClient'
import { THIELBOT_LOGO_SRC } from '../../lib/thielbotCopy'
import { requestAddToCase } from './caseStore'

export default function AskDesk({ index, onOpen, seed }) {
  const [question, setQuestion] = useState('')
  const [result, setResult] = useState(null)
  const [pending, setPending] = useState(false)
  const askedSeed = useRef(null)

  const ask = useCallback(async (text) => {
    const q = String(text || '').trim()
    if (!q) return
    setPending(true)
    try {
      setResult(await askDesk(q, { index }))
    } finally {
      setPending(false)
    }
  }, [index])

  // A record's "Ask about this" arrives with the question already written, so
  // the panel answers it rather than asking the visitor to type it again. A
  // suggestion carries its own stamp, so asking the same example twice asks twice.
  useEffect(() => {
    const text = String(seed?.question || '').trim()
    if (!text) return
    const key = `${seed?.at || ''}::${text}`
    if (askedSeed.current === key) return
    askedSeed.current = key
    setQuestion(text)
    ask(text)
  }, [seed, ask])

  const submit = (event) => {
    event.preventDefault()
    if (!pending) ask(question)
  }

  const fileCited = useCallback(() => {
    const record = result?.records?.[0]
    if (record) requestAddToCase(record)
  }, [result])

  const tokens = result?.tokens || { prompt: 0, answer: 0 }

  return (
    <section className="gm-ask">
      <form className="gm-ask-form" onSubmit={submit} role="search">
        <img className="thielbot-logo thielbot-logo--form" src={THIELBOT_LOGO_SRC} alt="" />
        <input
          type="text"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder="Ask about a place, a person, a source, or a theater"
          aria-label="Ask ThielBot about published records"
          autoComplete="off"
        />
        <button type="submit" className="gm-btn gm-btn-primary" disabled={pending || !question.trim()}>
          {pending ? 'Reading…' : 'Ask'}
        </button>
      </form>

      {result ? (
        <div className="gm-ask-answer">
          <p className="gm-ask-text">{result.answer}</p>
          {result.cited.length ? (
            <div className="gm-ask-cites">
              <span className="gm-query-label">Cited</span>
              {result.cited.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  className="gm-chip"
                  onClick={() => onOpen?.(row)}
                  title={`${row.kind} · ${row.source || 'unknown source'}`}
                >
                  {row.title}
                </button>
              ))}
            </div>
          ) : null}
          <div className="gm-ask-meta">
            <span className="gm-badge">{providerLabel(result.provider)}</span>
            <span className="gm-hint">≈{tokens.prompt + tokens.answer} tokens</span>
            {result.cached ? <span className="gm-hint">answered from cache</span> : null}
            {result.local ? <span className="gm-hint">answered without the API</span> : null}
            {result.records.length ? (
              <button type="button" className="gm-btn" onClick={fileCited}>
                <Plus size={13} strokeWidth={1.5} aria-hidden /> File as case
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  )
}
