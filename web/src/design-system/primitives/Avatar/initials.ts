const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const first = (word: string) => segmenter.segment(word)[Symbol.iterator]().next().value?.segment ?? ''

/**
 * The letters an avatar shows for a name: the first letter of the first and last word, or the
 * first letter of a single word. A name that starts with an emoji shows just that emoji.
 * Leading punctuation is skipped; a name with nothing to show gives "?".
 */
export function initialsOf(name: string, max: 1 | 2 = 2): string {
  const words = name
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}\p{Extended_Pictographic}]+/u, ''))
    .filter(Boolean)
  if (words.length === 0) return '?'
  const lead = first(words[0] ?? '')
  if (/\p{Extended_Pictographic}/u.test(lead)) return lead
  if (max === 1 || words.length === 1) return lead.toLocaleUpperCase()
  const last = first(words[words.length - 1] ?? '')
  return (lead + (/\p{Extended_Pictographic}/u.test(last) ? '' : last)).toLocaleUpperCase()
}
