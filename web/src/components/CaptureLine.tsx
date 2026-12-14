import { Button as BaseButton } from '@ui-sdk/react/button'
import { Button } from '../design-system/primitives/Button/Button'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Textarea } from '@ui-sdk/react/textarea'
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

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function removeToken(text: string, token: Token) {
  const [first, ...rest] = text.split('\n')
  let line = first ?? ''
  if (token.kind === 'task' || token.kind === 'attention') {
    line = line.replace(token.kind === 'task' ? /^(\s*!?\s*)\[\]\s*/ : /^(\s*(?:\[\]\s*)?)!\s*/, '$1')
  } else if (token.kind === 'due') {
    line = line.replace(new RegExp(`\\s+${escapeRe(token.text)}\\s*$`), '')
  } else {
    line = line.replace(new RegExp(`(^|\\s)${escapeRe(token.text)}(?=\\s|$)`), '$1').replace(/\s{2,}/g, ' ')
  }
  return [line, ...rest].join('\n')
}

type Props = {
  onSaved?: () => void
  autoFocus?: boolean
  label?: string
  variant?: 'bar' | 'sheet'
}

export const CaptureLine = forwardRef<HTMLTextAreaElement, Props>(
  function CaptureLine({ onSaved, autoFocus, label, variant = 'bar' }, ref) {
    const [draft, setDraft] = useState('')
    const [focused, setFocused] = useState(false)
    const [parsed, setParsed] = useState<Parsed | null>(null)
    const capture = useCapture()
    const toast = useToast()
    const inner = useRef<HTMLTextAreaElement | null>(null)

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

    function save() {
      if (!draft.trim() || capture.isPending) return
      capture.mutate(
        { text: draft, label },
        {
          onSuccess: (entry) => {
            setDraft('')
            setParsed(null)
            toast({ message: entry.kind === 'task' ? 'Added to your tasks' : 'Added to the desk' })
            onSaved?.()
          },
          onError: (e) => toast({ message: e.message }),
        },
      )
    }

    const tokens = parsed?.tokens ?? []
    const filtered = label && draft.trim() && !parsed?.labels.includes(label) ? label : null
    const hasChips = tokens.length > 0 || !!filtered

    if (variant === 'bar') {
      return (
        <div className="lg-capture" data-busy={capture.isPending || undefined}>
          <span className="lg-capture-icon" aria-hidden="true">
            <Plus size={15} />
          </span>
          <Field className="lg-capture-field">
            <FieldLabel className="visually-hidden">Write something down</FieldLabel>
            <Textarea
              ref={(el) => {
                inner.current = el
                if (typeof ref === 'function') ref(el)
                else if (ref) ref.current = el
              }}
              autoResize
              rows={1}
              className="lg-capture-input"
              value={draft}
              onValueChange={setDraft}
              autoFocus={autoFocus}
              enterKeyHint="done"
              placeholder="Capture a note, or [] task  ! flag  #label  fri…"
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  save()
                }
                if (e.key === 'Escape') e.currentTarget.blur()
              }}
            />
          </Field>

          {hasChips && (
            <div className="lg-capture-chips">
              {filtered && (
                <span className="chip" data-kind="filter" title="From the label filter">
                  #{filtered}
                </span>
              )}
              {parsed &&
                tokens.map((t) => (
                  <BaseButton
                    key={`${t.kind}-${t.text}`}
                    className="chip"
                    data-kind={t.kind}
                    aria-label={`Remove ${chipLabel(t, parsed)}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setDraft(removeToken(draft, t))
                      inner.current?.focus()
                    }}
                  >
                    <span>{chipLabel(t, parsed)}</span>
                    <span aria-hidden="true">×</span>
                  </BaseButton>
                ))}
            </div>
          )}

          {draft.trim() ? (
            <Button
              variant="primary" size="sm"
              disabled={capture.isPending}
              onMouseDown={(e) => e.preventDefault()}
              onClick={save}
            >
              Save ↵
            </Button>
          ) : (
            !focused && <kbd className="lg-kbd">N</kbd>
          )}
        </div>
      )
    }

    return (
      <div className="capture">
        <div className="capture-box" data-busy={capture.isPending || undefined}>
          <div className="capture-input-row">
            <span className="capture-icon" aria-hidden="true">
              <Plus size={16} />
            </span>
            <Field className="lg-capture-field">
              <FieldLabel className="visually-hidden">Write something down</FieldLabel>
              <Textarea
                ref={(el) => {
                  inner.current = el
                  if (typeof ref === 'function') ref(el)
                  else if (ref) ref.current = el
                }}
                autoResize
                rows={2}
                value={draft}
                onValueChange={setDraft}
                autoFocus={autoFocus}
                enterKeyHint="done"
                placeholder="Jot a thought, or [] task  ! flag  #label  fri"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    save()
                  }
                }}
              />
            </Field>
          </div>
          <div className="capture-tray">
            <div className="chips">
              {filtered && (
                <span className="chip" data-kind="filter">
                  #{filtered}
                </span>
              )}
              {parsed &&
                tokens.map((t) => (
                  <BaseButton
                    key={`${t.kind}-${t.text}`}
                    className="chip"
                    data-kind={t.kind}
                    aria-label={`Remove ${chipLabel(t, parsed)}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setDraft(removeToken(draft, t))
                      inner.current?.focus()
                    }}
                  >
                    <span>{chipLabel(t, parsed)}</span>
                    <span aria-hidden="true">×</span>
                  </BaseButton>
                ))}
              {!hasChips && (
                <span className="capture-syntax">
                  <code>[]</code> task · <code>!</code> needs you · <code>#tag</code> · <code>fri</code>
                </span>
              )}
            </div>
            <Button
              variant="primary" size="sm"
              disabled={!draft.trim() || capture.isPending}
              onMouseDown={(e) => e.preventDefault()}
              onClick={save}
            >
              Save
            </Button>
          </div>
        </div>
      </div>
    )
  },
)
