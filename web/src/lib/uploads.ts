import { useCallback, useState } from 'react'

import { useToast } from '../components/Toast'
import { uploadAttachment } from './api'

export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif'
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

export function imageFilesFromDataTransfer(data: DataTransfer | null | undefined): File[] {
  if (!data) return []
  const files: File[] = []
  if (data.items && data.items.length > 0) {
    for (const item of Array.from(data.items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const f = item.getAsFile()
        if (f) files.push(f)
      }
    }
  }
  if (files.length === 0 && data.files && data.files.length > 0) {
    for (const f of Array.from(data.files)) {
      if (f.type.startsWith('image/')) files.push(f)
    }
  }
  return files
}

export function insertMarkdownAtCursor(
  textarea: HTMLTextAreaElement | null,
  current: string,
  markdown: string,
): { next: string; caret: number } {
  if (!textarea) {
    const next = current.trim() ? `${current.trimEnd()}\n${markdown}` : markdown
    return { next, caret: next.length }
  }
  const start = textarea.selectionStart ?? current.length
  const end = textarea.selectionEnd ?? start
  const before = current.slice(0, start)
  const after = current.slice(end)
  const prefix = before.length > 0 && !before.endsWith('\n') ? '\n' : ''
  const suffix = after.length > 0 && !after.startsWith('\n') ? '\n' : ''
  const inserted = `${prefix}${markdown}${suffix}`
  const next = `${before}${inserted}${after}`
  return { next, caret: before.length + inserted.length }
}

export function useImageUpload() {
  const [inFlight, setInFlight] = useState(0)
  const toast = useToast()

  const upload = useCallback(
    async (files: FileList | File[] | null | undefined, onInsert: (markdown: string) => void) => {
      const list = files ? Array.from(files) : []
      if (list.length === 0) return

      for (const file of list) {
        if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
          toast({ message: 'Only PNG, JPEG, WebP, or GIF images can be uploaded.' })
          continue
        }
        if (file.size > MAX_IMAGE_BYTES) {
          toast({ message: `${file.name || 'Image'} exceeds the 10 MB limit.` })
          continue
        }
        setInFlight((n) => n + 1)
        try {
          const att = await uploadAttachment(file)
          onInsert(att.markdown)
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Could not upload image'
          toast({ message })
        } finally {
          setInFlight((n) => Math.max(0, n - 1))
        }
      }
    },
    [toast],
  )

  return { uploading: inFlight > 0, upload }
}
