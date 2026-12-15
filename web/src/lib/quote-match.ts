export interface ProseQuote {
  noteId: number
  text: string
}

const TASK_ITEM_RE = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/
const FENCE_RE = /^\s*(```|~~~)/

export function toggleMarkdownCheckbox(body: string, targetIndex: number): string | null {
  const lines = body.split('\n')
  let inFence = false
  let fenceChar = ''
  let count = 0

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const fence = line.match(FENCE_RE)
    if (fence) {
      if (!inFence) {
        inFence = true
        fenceChar = fence[1]![0]!
      } else if (fence[1]![0] === fenceChar) {
        inFence = false
      }
      continue
    }
    if (inFence) continue

    const m = line.match(TASK_ITEM_RE)
    if (!m) continue
    if (count === targetIndex) {
      const nextMark = m[2] === ' ' ? 'x' : ' '
      lines[i] = line.replace(TASK_ITEM_RE, `$1${nextMark}$3`)
      return lines.join('\n')
    }
    count += 1
  }
  return null
}

/** Extracts the leading `> ...` blockquote text from a margin note's markdown body. */
export function extractLeadingQuote(body: string): string | null {
  const lines = body.replace(/\r\n/g, '\n').split('\n')
  let i = 0
  while (i < lines.length && lines[i]!.trim() === '') i += 1
  if (i >= lines.length || !lines[i]!.trimStart().startsWith('>')) return null

  const quoted: string[] = []
  while (i < lines.length) {
    const trimmed = lines[i]!.trimStart()
    if (!trimmed.startsWith('>')) break
    quoted.push(trimmed.replace(/^>\s?/, ''))
    i += 1
  }
  const normalized = quoted.join(' ').replace(/\s+/g, ' ').trim()
  return normalized.length > 0 ? normalized : null
}

/** Splits a margin note's rendered HTML into its leading blockquote HTML (if any) and remaining HTML. */
export function splitLeadingBlockquoteHtml(rawHtml: string): { quoteHtml: string | null; restHtml: string } {
  if (!rawHtml.trim() || typeof DOMParser === 'undefined') {
    return { quoteHtml: null, restHtml: rawHtml }
  }
  const doc = new DOMParser().parseFromString(rawHtml, 'text/html')
  const first = doc.body.firstElementChild
  if (!first || first.tagName.toLowerCase() !== 'blockquote') {
    return { quoteHtml: null, restHtml: rawHtml }
  }
  const quoteHtml = first.innerHTML
  first.remove()
  return { quoteHtml, restHtml: doc.body.innerHTML }
}

function normalizeWhitespaceWithMap(container: HTMLElement): {
  text: string
  nodes: { node: Text; offset: number }[]
} {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement
      if (!parent) return NodeFilter.FILTER_REJECT
      if (parent.closest('.prose-code-actions, .prose-heading-anchor')) return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_ACCEPT
    },
  })

  let text = ''
  const nodes: { node: Text; offset: number }[] = []
  let prevSpace = true

  let current = walker.nextNode() as Text | null
  while (current) {
    const raw = current.data
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i]!
      if (/\s/.test(ch)) {
        if (!prevSpace) {
          text += ' '
          nodes.push({ node: current, offset: i })
          prevSpace = true
        }
      } else {
        text += ch
        nodes.push({ node: current, offset: i })
        prevSpace = false
      }
    }
    current = walker.nextNode() as Text | null
  }

  return { text, nodes }
}

export function clearQuoteMarks(container: HTMLElement) {
  const marks = container.querySelectorAll('mark.prose-quote-mark')
  const parents = new Set<Node>()
  marks.forEach((mark) => {
    const parent = mark.parentNode
    if (!parent) return
    parents.add(parent)
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark)
    parent.removeChild(mark)
  })
  parents.forEach((p) => p.normalize())
}

/** Highlights matching passages for quoted margin notes and returns the set of matched note IDs. */
export function applyQuoteMarks(container: HTMLElement, quotes: ProseQuote[]): Set<number> {
  clearQuoteMarks(container)
  const matched = new Set<number>()
  if (quotes.length === 0) return matched

  for (const quote of quotes) {
    const needle = quote.text.replace(/\s+/g, ' ').trim()
    if (!needle) continue

    const { text, nodes } = normalizeWhitespaceWithMap(container)
    let startIdx = text.indexOf(needle)
    if (startIdx < 0) {
      startIdx = text.toLowerCase().indexOf(needle.toLowerCase())
    }
    if (startIdx < 0) continue

    const endIdx = startIdx + needle.length - 1
    const startPos = nodes[startIdx]
    const endPos = nodes[endIdx]
    if (!startPos || !endPos) continue

    const segments = new Map<Text, { start: number; end: number }>()
    for (let i = startIdx; i <= endIdx; i++) {
      const pos = nodes[i]
      if (!pos) continue
      const existing = segments.get(pos.node)
      if (!existing) {
        segments.set(pos.node, { start: pos.offset, end: pos.offset + 1 })
      } else {
        existing.end = pos.offset + 1
      }
    }

    // Wrap each text node slice without crossing element boundaries.
    for (const [textNode, { start, end }] of segments) {
      if (!textNode.parentNode || textNode.parentElement?.closest('mark.prose-quote-mark')) continue
      let target = textNode
      if (end < target.data.length) {
        target.splitText(end)
      }
      if (start > 0) {
        target = target.splitText(start)
      }
      const mark = document.createElement('mark')
      mark.className = 'prose-quote-mark'
      mark.dataset.quoteNote = String(quote.noteId)
      target.parentNode!.insertBefore(mark, target)
      mark.appendChild(target)
    }

    matched.add(quote.noteId)
  }

  return matched
}
