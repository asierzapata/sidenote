// The capture line. The server parses the grammar ([] task, ! attention, #label, a due
// word at the end); the chips under the line are its preview, so every client agrees.
// Enter saves, Shift+Enter starts a body on the next line.

import { forwardRef, useEffect, useRef, useState } from 'react'

import type { Parsed, Token } from '../lib/api'
import { dayDate, relativeDay } from '../lib/format'
import { previewCapture, useCapture } from '../lib/queries'
import { Plus } from './Icons'
import { useToast } from './Toast'

function chipLabel(token: Token, parsed: Parsed) {
  switch (token.kind) {
    case 'task':
      return 'Task'
    case 'attention':
      return 'Needs you'
    case 'label':
      return `#${token.text.slice(1).toLowerCase()}`
    case 'due':
      return parsed.due_on ? `Due ${relativeDay(dayDate(parsed.due_on))}` : 'Due'
  }
}

/** Takes one token out of the first line of the text. */
function remove(text: string, token: Token) {
  const [first, ...rest] = text.split('\n')
  let line = first ?? ''
  if (token.kind === 'task' || token.kind === 'attention') {
    line = line.replace(token.kind === 'task' ? /^(\s*!?\s*)\[\]\s*/ : /^(\s*(?:\[\]\s*)?)!\s*/, '$1')
  } else if (token.kind === 'due') {
    line = line.replace(new RegExp(`\\s+${escape(token.text)}\\s*$`), '')
  } else {
    line = line.replace(new RegExp(`(^|\\s)${escape(token.text)}(?=\\s|$)`), '$1').replace(/\s{2,}/g, ' ')
  }
  return [line, ...rest].join('\n')
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

type Props = {
  onSaved?: () => void
  autoFocus?: boolean
  /** The label the screen is filtered by. What I write here gets it too, so it stays in view. */
  label?: string
}

export const CaptureLine = forwardRef<HTMLTextAreaElement, Props>(
  function CaptureLine({ onSaved, autoFocus, label }, ref) {
    const [draft, setDraft] = useState('')
    const [parsed, setParsed] = useState<Parsed | null>(null)
    const capture = useCapture()
    const toast = useToast()
    const inner = useRef<HTMLTextAreaElement | null>(null)

    // The preview follows the text, a beat behind typing.
    useEffect(() => {
      if (!/\[\]|!|#|\S\s+\S+\s*$/.test(draft)) {
        setParsed(null)
        return
      }
      let current = true
      const t = window.setTimeout(() => {
        previewCapture(draft).then((p) => current && setParsed(p), () => {})
      }, 150)
      return () => {
        current = false
        window.clearTimeout(t)
      }
    }, [draft])

    // Grows with its content.
    useEffect(() => {
      const el = inner.current
      if (!el) return
      el.style.height = 'auto'
      el.style.height = `${el.scrollHeight}px`
    }, [draft])

    function save() {
      if (!draft.trim() || capture.isPending) return
      capture.mutate({ text: draft, label }, {
        onSuccess: (entry) => {
          setDraft('')
          setParsed(null)
          toast({ message: entry.kind === 'task' ? 'Added to your tasks' : 'Added to the feed' })
          onSaved?.()
        },
        onError: (e) => toast({ message: e.message }),
      })
    }

    const tokens = parsed?.tokens ?? []
    // The filter's label, unless the text already names it.
    const filtered = label && draft.trim() && !parsed?.labels.includes(label) ? label : null

    return (
      <div className="capture">
        <div className="capture-box" data-busy={capture.isPending || undefined}>
          <Plus />
          <label htmlFor="capture" className="visually-hidden">
            Write something down
          </label>
          <textarea
            id="capture"
            ref={(el) => {
              inner.current = el
              if (typeof ref === 'function') ref(el)
              else if (ref) ref.current = el
            }}
            rows={1}
            value={draft}
            autoFocus={autoFocus}
            enterKeyHint="done"
            placeholder="Write it down, or  ! [] task  #label  fri"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                save()
              }
              if (e.key === 'Escape') e.currentTarget.blur()
            }}
          />
          {draft ? <span className="capture-hint">Enter ↵</span> : <kbd className="capture-key">N</kbd>}
        </div>
        {((parsed && tokens.length > 0) || filtered) && (
          <div className="chips">
            {filtered && (
              <span className="chip" data-kind="filter" title="From the label filter">
                #{filtered}
              </span>
            )}
            {parsed && tokens.map((t, i) => (
              <button
                key={`${t.kind}-${t.text}-${i}`}
                type="button"
                className="chip"
                data-kind={t.kind}
                aria-label={`Remove ${chipLabel(t, parsed)}`}
                onClick={() => {
                  setDraft(remove(draft, t))
                  inner.current?.focus()
                }}
              >
                {chipLabel(t, parsed)}
                <span aria-hidden="true">×</span>
              </button>
            ))}
          </div>
        )}
      </div>
    )
  },
)
