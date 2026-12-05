// What changed between two versions of an entry, shown in the rendered body itself: blocks
// (paragraphs, list items, table rows, code, headings) are matched first, then words
// inside a block that changed. Both sides are the server's sanitized HTML, and the result
// only adds `<ins>`, `<del>` and `data-diff` / `data-hunk` attributes to it.

export type OpType = 'equal' | 'added' | 'removed'

interface Op<T> {
  type: OpType
  item: T
}

// Bodies are tens to hundreds of blocks, and a block a few hundred words; past this a
// table would be too big to be worth it and the change shows as a rewrite instead.
const MAX_CELLS = 4_000_000

/** A longest-common-subsequence diff, with the common ends trimmed first. */
export function diffSeq<T>(a: T[], b: T[], eq: (x: T, y: T) => boolean = Object.is): Op<T>[] {
  let start = 0
  while (start < a.length && start < b.length && eq(a[start]!, b[start]!)) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && eq(a[endA - 1]!, b[endB - 1]!)) {
    endA--
    endB--
  }
  // Equal items are always the new side's, so callers can anchor on them in the new version.
  const head = b.slice(0, start).map((item) => ({ type: 'equal' as const, item }))
  const tail = b.slice(endB).map((item) => ({ type: 'equal' as const, item }))
  const midA = a.slice(start, endA)
  const midB = b.slice(start, endB)
  const n = midA.length
  const m = midB.length

  if (n * m > MAX_CELLS) {
    return [
      ...head,
      ...midA.map((item) => ({ type: 'removed' as const, item })),
      ...midB.map((item) => ({ type: 'added' as const, item })),
      ...tail,
    ]
  }

  const width = m + 1
  const table = new Uint32Array((n + 1) * width)
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * width + j] = eq(midA[i]!, midB[j]!)
        ? table[(i + 1) * width + j + 1]! + 1
        : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!)
    }
  }

  const mid: Op<T>[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (eq(midA[i]!, midB[j]!)) {
      mid.push({ type: 'equal', item: midB[j]! })
      i++
      j++
    } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) {
      mid.push({ type: 'removed', item: midA[i++]! })
    } else {
      mid.push({ type: 'added', item: midB[j++]! })
    }
  }
  while (i < n) mid.push({ type: 'removed', item: midA[i++]! })
  while (j < m) mid.push({ type: 'added', item: midB[j++]! })
  return [...head, ...mid, ...tail]
}

// Numbers like 1,020ms or 3.5% stay whole, so a changed figure reads as one replacement.
const tokenize = (text: string) =>
  text.match(/\s+|\p{N}+(?:[.,:]\p{N}+)*[\p{L}%]*|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? []

export interface Part {
  type: OpType
  text: string
}

/** Words that changed between two strings, merged into runs. A space between two changes
 * joins them, so "a b → c d" reads as one replacement rather than four. */
export function diffWords(before: string, after: string): Part[] {
  const ops = diffSeq(tokenize(before), tokenize(after))
  for (let k = 1; k < ops.length - 1; k++) {
    const op = ops[k]!
    if (op.type === 'equal' && !op.item.trim() && ops[k - 1]!.type !== 'equal' && ops[k + 1]!.type !== 'equal') {
      ops.splice(k, 1, { type: 'removed', item: op.item }, { type: 'added', item: op.item })
      k++
    }
  }
  // Within a run of changes, all removals read first, then all additions.
  const parts: Part[] = []
  let removed = ''
  let added = ''
  const flush = () => {
    if (removed) parts.push({ type: 'removed', text: removed })
    if (added) parts.push({ type: 'added', text: added })
    removed = ''
    added = ''
  }
  for (const op of ops) {
    if (op.type === 'removed') removed += op.item
    else if (op.type === 'added') added += op.item
    else {
      flush()
      const last = parts[parts.length - 1]
      if (last?.type === 'equal') last.text += op.item
      else parts.push({ type: 'equal', text: op.item })
    }
  }
  flush()
  return parts
}

/** How much of the longer text a diff changed, from 0 to 1. */
function changedShare(parts: Part[]) {
  let changed = 0
  let total = 0
  for (const p of parts) {
    if (p.type !== 'equal') changed += p.text.length
    if (p.type !== 'removed') total += p.text.length
  }
  return changed / Math.max(total, 1)
}

// Lists, tables and quotes are containers: their items and rows are what changes.
const CONTAINERS = new Set(['UL', 'OL', 'TABLE', 'THEAD', 'TBODY', 'BLOCKQUOTE'])

function leaves(root: Element): Element[] {
  const out: Element[] = []
  for (const child of Array.from(root.children)) {
    if (CONTAINERS.has(child.tagName)) out.push(...leaves(child))
    else out.push(child)
  }
  return out
}

const sameBlock = (a: Element, b: Element) => a.outerHTML === b.outerHTML

/** Wraps the changed words of `parts` into `el`'s text, keeping its inline markup. */
function markWords(doc: Document, el: Element, parts: Part[]) {
  const inserts: [number, number][] = []
  const deletes: { at: number; text: string }[] = []
  let pos = 0
  for (const p of parts) {
    if (p.type === 'equal') pos += p.text.length
    else if (p.type === 'added') {
      inserts.push([pos, pos + p.text.length])
      pos += p.text.length
    } else deletes.push({ at: pos, text: p.text })
  }

  const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text)
  const total = nodes.reduce((sum, n) => sum + n.data.length, 0)

  let offset = 0
  nodes.forEach((node, index) => {
    const start = offset
    const end = start + node.data.length
    offset = end
    const isLast = index === nodes.length - 1
    const cuts = new Set<number>([start, end])
    for (const [a, b] of inserts) {
      if (a > start && a < end) cuts.add(a)
      if (b > start && b < end) cuts.add(b)
    }
    const dels = deletes.filter((d) => (d.at >= start && d.at < end) || (isLast && d.at === total))
    for (const d of dels) cuts.add(Math.min(d.at, end))
    if (cuts.size === 2 && !dels.length && !inserts.some(([a, b]) => a < end && b > start)) return

    const points = [...cuts].sort((x, y) => x - y)
    const frag = doc.createDocumentFragment()
    for (let k = 0; k < points.length; k++) {
      const at = points[k]!
      for (const d of dels.filter((d) => d.at === at)) {
        const del = doc.createElement('del')
        del.className = 'df-del'
        del.textContent = d.text
        frag.append(del)
      }
      const next = points[k + 1]
      if (next === undefined || next === at) continue
      const text = node.data.slice(at - start, next - start)
      if (inserts.some(([a, b]) => a <= at && b >= next)) {
        const ins = doc.createElement('ins')
        ins.className = 'df-ins'
        ins.textContent = text
        frag.append(ins)
      } else {
        frag.append(text)
      }
    }
    node.replaceWith(frag)
  })
  // A block that had text and now has none (or the reverse) has no text node to carry it.
  if (!nodes.length && deletes.length) {
    const del = doc.createElement('del')
    del.className = 'df-del'
    del.textContent = deletes.map((d) => d.text).join('')
    el.append(del)
  }
}

/** Marks `next` against `prev` word by word. False when too much changed to read as edits. */
function markChanged(doc: Document, prev: Element, next: Element): boolean {
  if (next.tagName === 'TR' && prev.children.length === next.children.length) {
    let any = false
    Array.from(next.children).forEach((cell, k) => {
      const parts = diffWords(prev.children[k]!.textContent ?? '', cell.textContent ?? '')
      if (parts.some((p) => p.type !== 'equal')) {
        markWords(doc, cell, parts)
        any = true
      }
    })
    return any || prev.outerHTML !== next.outerHTML
  }
  const parts = diffWords(prev.textContent ?? '', next.textContent ?? '')
  if (changedShare(parts) > 0.6) return false
  markWords(doc, next, parts)
  return true
}

/** Puts `removed`, a block of the old version, next to `anchor` in the new one, climbing
 * out of containers it doesn't belong in (a paragraph doesn't go inside a list). */
function place(removed: Element, parentTag: string, anchor: Element, where: 'before' | 'after') {
  let target = anchor
  while (target.parentElement && target.parentElement.tagName !== parentTag && target.parentElement.tagName !== 'BODY') {
    target = target.parentElement
  }
  if (where === 'before') target.before(removed)
  else target.after(removed)
}

const inside = (el: Element | null, parentTag: string) => el?.parentElement?.tagName === parentTag

export interface BodyDiff {
  html: string
  /** Runs of changed blocks, each marked `data-hunk` on its first block, in order. */
  hunks: number
}

export function diffHtml(beforeHtml: string, afterHtml: string): BodyDiff {
  const parser = new DOMParser()
  const prevDoc = parser.parseFromString(beforeHtml, 'text/html')
  const doc = parser.parseFromString(afterHtml, 'text/html')
  const ops = diffSeq(leaves(prevDoc.body), leaves(doc.body), sameBlock)

  let hunks = 0
  let lastNew: Element | null = null
  let k = 0
  while (k < ops.length) {
    if (ops[k]!.type === 'equal') {
      lastNew = ops[k]!.item
      k++
      continue
    }
    const removed: Element[] = []
    const added: Element[] = []
    while (k < ops.length && ops[k]!.type !== 'equal') {
      const op = ops[k++]!
      if (op.type === 'removed') removed.push(op.item)
      else added.push(op.item)
    }
    const following = ops[k]?.item ?? null

    const marks: Element[] = []
    const gone: Element[] = []
    removed.forEach((prev, idx) => {
      const next = added[idx]
      if (next && next.tagName === prev.tagName && markChanged(doc, prev, next)) {
        next.setAttribute('data-diff', 'changed')
      } else {
        gone.push(prev)
      }
    })
    for (const next of added) if (!next.hasAttribute('data-diff')) next.setAttribute('data-diff', 'added')

    // A removed list item goes back into its list: after the item before it, or before
    // the one after it, whichever is still in a list of that kind.
    let after = lastNew
    for (const prev of gone) {
      const parentTag = prev.parentElement?.tagName ?? 'BODY'
      const copy = doc.importNode(prev, true) as Element
      copy.setAttribute('data-diff', 'removed')
      copy.removeAttribute('id')
      copy.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'))
      const before = added[0] ?? following
      if (before && (inside(before, parentTag) || !inside(after, parentTag))) place(copy, parentTag, before, 'before')
      else if (after) {
        place(copy, parentTag, after, 'after')
        after = copy
      } else doc.body.append(copy)
      marks.push(copy)
    }
    marks.push(...added)

    const [first] = marks.sort((x, y) => (x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    first?.setAttribute('data-hunk', String(hunks))
    hunks++
    if (added.length) lastNew = added[added.length - 1]!
  }

  return { html: doc.body.innerHTML, hunks }
}
