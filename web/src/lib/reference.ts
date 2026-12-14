import { useToast } from '../components/Toast'

type Referable = { id: number; title: string }

// One line an agent can act on before fetching: the id, what the entry is, and a link back.
export function referenceLine(entry: Referable, origin = window.location.origin) {
  const title = entry.title.replace(/\s+/g, ' ').trim()
  return `Sidenote #${entry.id} · ${title} · ${origin}/entries/${entry.id}`
}

// A passage as a markdown quote, then the reference line, so the agent has the words and where they came from.
export function citation(entry: Referable, quote: string, origin = window.location.origin) {
  const lines = quote
    .trim()
    .split(/\n+/)
    .map((line) => `> ${line.trim()}`)
    .join('\n')
  return `${lines}\n\n— ${referenceLine(entry, origin)}`
}

export function useCopyReference() {
  const toast = useToast()
  return (entry: Referable) =>
    navigator.clipboard.writeText(referenceLine(entry)).then(
      () => toast({ message: `Copied a reference to #${entry.id}` }),
      () => toast({ message: 'Couldn’t copy the reference' }),
    )
}
