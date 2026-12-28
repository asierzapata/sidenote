import { Button as BaseButton } from '@ui-sdk/react/button'
import { Button } from '../design-system/primitives/Button/Button'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Textarea } from '@ui-sdk/react/textarea'
import { forwardRef, useEffect, useRef, useState } from 'react'

import type { Parsed, Token } from '../lib/api'
import { useDraft } from '../lib/drafts'
import { dayDate, relativeDay, when } from '../lib/format'
import { previewCapture, useCapture } from '../lib/queries'
import { IMAGE_ACCEPT, imageFilesFromDataTransfer, useImageUpload } from '../lib/uploads'
import { ImageIcon, Plus } from '../design-system/icons/Icons'
import { useToast } from './Toast'
import { Kbd } from '../design-system/primitives/Kbd/Kbd'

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
    case 'remind':
      return parsed.remind_at ? `Remind ${when(parsed.remind_at)}` : 'Remind'
    case 'later':
      return 'Later'
  }
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function removeToken(text: string, token: Token) {
  const [first, ...rest] = text.split('\n')
  let line = first ?? ''
  if (token.kind === 'task') {
    line = line.replace(/^(\s*!?\s*)\[\]\s*/, '$1')
  } else if (token.kind === 'attention') {
    // It counts at the start, or as a word of its own at the end, before or after a date.
    const start = /^(\s*(?:\[\]\s*)?)!\s*/
    line = start.test(line) ? line.replace(start, '$1') : line.replace(/\s+!(?=\s|$)(?!.*\s!(?:\s|$))/, '')
  } else if (token.kind === 'due' || token.kind === 'remind' || token.kind === 'later') {
    line = line.replace(new RegExp(`(?:^|\\s+)${escapeRe(token.text)}(\\s+!)?\\s*$`), '$1').trimStart()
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
    const [draft, setDraft] = useDraft('capture')
    const [focused, setFocused] = useState(false)
    const [dragging, setDragging] = useState(false)
    const [parsed, setParsed] = useState<Parsed | null>(null)
    const capture = useCapture()
    const toast = useToast()
    const { uploading, upload } = useImageUpload()
    const inner = useRef<HTMLTextAreaElement | null>(null)
    const fileInputRef = useRef<HTMLInputElement | null>(null)
    const draftRef = useRef(draft)
    draftRef.current = draft

    function appendImage(markdown: string) {
      const current = draftRef.current
      const next = current.trim() ? `${current.trimEnd()}\n${markdown}` : markdown
      draftRef.current = next
      setDraft(next)
      inner.current?.focus()
    }

    function handlePaste(e: React.ClipboardEvent) {
      const files = imageFilesFromDataTransfer(e.clipboardData)
      if (files.length > 0) {
        e.preventDefault()
        void upload(files, appendImage)
      }
    }

    function handleDragOver(e: React.DragEvent) {
      if (Array.from(e.dataTransfer.types).includes('Files')) {
        e.preventDefault()
        if (!dragging) setDragging(true)
      }
    }

    function handleDragLeave(e: React.DragEvent) {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
        setDragging(false)
      }
    }

    function handleDrop(e: React.DragEvent) {
      setDragging(false)
      const files = imageFilesFromDataTransfer(e.dataTransfer)
      if (files.length > 0) {
        e.preventDefault()
        void upload(files, appendImage)
      }
    }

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
            toast({
              message: entry.later_at ? 'Added to Later' : entry.kind === 'task' ? 'Added to your tasks' : 'Added to the desk',
            })
            onSaved?.()
          },
          onError: (e) => toast({ message: e.message }),
        },
      )
    }

    const tokens = parsed?.tokens ?? []
    const filtered = label && draft.trim() && !parsed?.labels.includes(label) ? label : null
    const hasChips = tokens.length > 0 || !!filtered

    const fileInput = (
      <input
        ref={fileInputRef}
        type="file"
        accept={IMAGE_ACCEPT}
        multiple
        className="visually-hidden"
        tabIndex={-1}
        aria-label="Attach image"
        onChange={(e) => {
          const files = e.target.files
          if (files?.length) void upload(files, appendImage)
          e.target.value = ''
        }}
      />
    )

    if (variant === 'bar') {
      return (
        <div
          className="lg-capture"
          data-busy={capture.isPending || uploading || undefined}
          data-dragging={dragging || undefined}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          {fileInput}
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
              onPaste={handlePaste}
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

          <div className="lg-capture-trail">
            <Button
              variant="quiet" tone="muted" size="sm" iconOnly className="lg-capture-attach"
              aria-label={uploading ? 'Uploading image…' : 'Attach image'}
              title={uploading ? 'Uploading image…' : 'Attach image'}
              disabled={uploading}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => fileInputRef.current?.click()}
            >
              <ImageIcon size={15} />
            </Button>

            {draft.trim() ? (
              <Button
                variant="primary" size="sm"
                disabled={capture.isPending || uploading}
                onMouseDown={(e) => e.preventDefault()}
                onClick={save}
              >
                Save ↵
              </Button>
            ) : (
              !focused && <Kbd>N</Kbd>
            )}
          </div>
        </div>
      )
    }

    return (
      <div className="capture">
        {fileInput}
        <div
          className="capture-box"
          data-busy={capture.isPending || uploading || undefined}
          data-dragging={dragging || undefined}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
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
                onPaste={handlePaste}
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
            <div className="capture-tray-actions">
              <Button
                variant="quiet" tone="muted" size="sm" iconOnly
                aria-label={uploading ? 'Uploading image…' : 'Attach image'}
                title={uploading ? 'Uploading image…' : 'Attach image'}
                disabled={uploading}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => fileInputRef.current?.click()}
              >
                <ImageIcon size={15} />
              </Button>
              <Button
                variant="primary" size="sm"
                disabled={!draft.trim() || capture.isPending || uploading}
                onMouseDown={(e) => e.preventDefault()}
                onClick={save}
              >
                Save
              </Button>
            </div>
          </div>
        </div>
      </div>
    )
  },
)
