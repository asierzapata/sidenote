// Tactile Capture Slip: server-parsed grammar ([] task, ! attention, #label, trailing due word)
// with an embedded chip tray inside the paper slip frame. Enter saves, Shift+Enter starts a body.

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
    const [focused, setFocused] = useState(false)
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
      }, 140)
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
          toast({ message: entry.kind === 'task' ? 'Added to your tasks' : 'Added to the desk' })
          onSaved?.()
        },
        onError: (e) => toast({ message: e.message }),
      })
    }

    const tokens = parsed?.tokens ?? []
    const filtered = label && draft.trim() && !parsed?.labels.includes(label) ? label : null
    const showTray = focused || !!draft.trim() || tokens.length > 0 || !!filtered

    return (
      <div className="capture">
        <div
          className="capture-box"
          data-busy={capture.isPending || undefined}
          data-open={showTray || undefined}
        >
          <div className="capture-input-row">
            <span className="capture-icon" aria-hidden="true"><Plus size={16} /></span>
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
              placeholder="Jot a thought, or  [] task  ! flag  #label  fri"
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  save()
                }
                if (e.key === 'Escape') e.currentTarget.blur()
              }}
            />
            {!draft && !focused && <kbd className="capture-key">N</kbd>}
          </div>

          {showTray && (
            <div className="capture-tray">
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
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setDraft(remove(draft, t))
                      inner.current?.focus()
                    }}
                  >
                    {chipLabel(t, parsed)}
                    <span aria-hidden="true">×</span>
                  </button>
                ))}
                {!filtered && tokens.length === 0 && (
                  <span className="capture-syntax">
                    <code>[]</code> task · <code>!</code> needs you · <code>#tag</code> · <code>Shift↵</code> body
                  </span>
                )}
              </div>
              <button
                type="button"
                className="pill pill-primary pill-small capture-save"
                disabled={!draft.trim() || capture.isPending}
                onMouseDown={(e) => e.preventDefault()}
                onClick={save}
              >
                Save ↵
              </button>
            </div>
          )}
        </div>
      </div>
    )
  },
)
