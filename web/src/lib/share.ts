// PWA share target: sharing a link or text to Sidenote opens `/?title=…&text=…&url=…`. This
// turns it into a capture draft and asks the shell to open the capture sheet. It runs before
// the router starts, so the params are gone from the address before anything validates them.

import { readDraft, writeDraft } from './drafts'

const OPEN_FLAG = 'sidenote.share.open'

export function consumeShare() {
  if (location.pathname !== '/') return
  const params = new URLSearchParams(location.search)
  if (!params.has('title') && !params.has('text') && !params.has('url')) return

  const parts: string[] = []
  for (const name of ['title', 'text', 'url']) {
    const value = params.get(name)?.trim()
    if (value && !parts.some((p) => p.includes(value))) parts.push(value)
  }
  history.replaceState(history.state, '', '/')
  if (!parts.length) return

  const existing = readDraft<string>('capture')?.trim()
  writeDraft('capture', existing ? `${existing}\n${parts.join('\n')}` : parts.join('\n'))
  try {
    sessionStorage.setItem(OPEN_FLAG, '1')
  } catch {
    // The draft is still there when capture is opened by hand.
  }
}

let taken: boolean | null = null

/** True when this page load began with a share, so the shell opens the capture sheet. A later
 * reload doesn't reopen it. */
export function takeShareOpen(): boolean {
  if (taken === null) {
    try {
      taken = sessionStorage.getItem(OPEN_FLAG) === '1'
      sessionStorage.removeItem(OPEN_FLAG)
    } catch {
      taken = false
    }
  }
  return taken
}
