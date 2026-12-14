import { Button } from '@ui-sdk/react/button'
import { useEffect, useRef, useState } from 'react'

import { Close, Plus } from '../../components/Icons'
import { useToast } from '../../components/Toast'
import { citation, Reader, useKey, useSelectionIn } from './shared'

type Clip = { id: number; text: string; range: Range }

// Axis: collect, then copy once. Selections go to a Clippings list beside the text.
export function Clippings() {
  const bodyRef = useRef<HTMLDivElement>(null)
  const sel = useSelectionIn(bodyRef)
  const [clips, setClips] = useState<Clip[]>([])
  const nextId = useRef(1)
  const toast = useToast()

  useEffect(() => {
    if (!('highlights' in CSS)) return
    CSS.highlights.set('pc-clip', new Highlight(...clips.map((c) => c.range)))
    return () => {
      CSS.highlights.delete('pc-clip')
    }
  }, [clips])

  function clip() {
    if (!sel || clips.some((c) => c.text === sel.text)) return
    setClips((cs) => [...cs, { id: nextId.current++, text: sel.text, range: sel.range }])
    window.getSelection()?.removeAllRanges()
  }

  function copyAll() {
    if (!clips.length) return
    navigator.clipboard.writeText(citation(clips.map((c) => c.text))).then(() =>
      toast({ message: `Copied ${clips.length === 1 ? 'a citation' : `${clips.length} citations`} from #412` }),
    )
  }

  useKey('q', (e) => {
    if (!sel) return
    e.preventDefault()
    clip()
  })
  useKey('c', (e) => {
    if (sel) {
      e.preventDefault()
      navigator.clipboard.writeText(citation([sel.text])).then(() => toast({ message: 'Copied a citation from #412' }))
    } else if (clips.length) {
      e.preventDefault()
      copyAll()
    }
  })

  return (
    <Reader
      bodyRef={bodyRef}
      side={
        <div className="pc-clips">
          <div className="pc-clips-head">
            <span className="pc-eyebrow">Clippings{clips.length ? ` · ${clips.length}` : ''}</span>
            {clips.length > 0 && (
              <Button className="pc-text-btn" onClick={() => setClips([])}>
                Clear
              </Button>
            )}
          </div>

          <div className="pc-pending" data-empty={!sel || undefined}>
            {sel ? (
              <>
                <p className="pc-pending-quote">“{sel.text}”</p>
                <Button className="pill pill-small" onClick={clip}>
                  <Plus size={12} /> Clip <kbd className="pc-kbd">Q</kbd>
                </Button>
              </>
            ) : (
              <p className="pc-pending-hint">Select a passage and press Q to clip it. Clip several, then copy them for an agent in one go.</p>
            )}
          </div>

          <ol className="pc-clip-list">
            {clips.map((c, i) => (
              <li key={c.id} className="pc-clip">
                <span className="pc-clip-n">{String(i + 1).padStart(2, '0')}</span>
                <p className="pc-clip-text">{c.text}</p>
                <Button
                  className="pc-icon-btn"
                  aria-label={`Remove clipping ${i + 1}`}
                  onClick={() => setClips((cs) => cs.filter((x) => x.id !== c.id))}
                >
                  <Close size={12} />
                </Button>
              </li>
            ))}
          </ol>

          <div className="pc-clips-foot">
            <Button className="pill pill-small pill-primary" disabled={!clips.length} onClick={copyAll}>
              Copy {clips.length > 1 ? `${clips.length} citations` : 'citation'} for an agent
            </Button>
            <kbd className="pc-kbd">C</kbd>
          </div>
        </div>
      }
    />
  )
}
