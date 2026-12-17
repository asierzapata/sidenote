import { useLayoutEffect, useRef, useState } from 'react'
import { expect, fn, screen } from 'storybook/test'

import preview from '../../.storybook/preview'
import '../styles/ledger.css'
import { CiteBubble } from './CiteBubble'
import { ToastProvider } from './Toast'

const PASSAGE = 'The margin is where the reader talks back.'

/** A paragraph with a passage selected, and the bubble open over it. */
function Selected({ onQuote, copy, copied = false }: { onQuote?: (text: string) => void; copy: () => void; copied?: boolean }) {
  const ref = useRef<HTMLParagraphElement>(null)
  const [range, setRange] = useState<Range | null>(null)
  useLayoutEffect(() => {
    const r = document.createRange()
    r.selectNodeContents(ref.current!)
    setRange(r)
  }, [])
  return (
    <ToastProvider>
      <p ref={ref} style={{ marginTop: 80 }}>
        {PASSAGE}
      </p>
      {range && (
        <CiteBubble citation={{ selected: { range, text: PASSAGE }, open: true, copied, copy }} onQuote={onQuote} />
      )}
    </ToastProvider>
  )
}

const meta = preview.meta({
  component: Selected,
  parameters: { screenshot: 'page' },
  args: { copy: fn() },
})

/** On an entry: quote into a margin note, or cite for an agent, side by side in one bubble. */
export const QuoteAndCite = meta.story({
  args: { onQuote: fn() },
  play: async ({ args, userEvent }) => {
    const quote = await findButton('Quote')
    await userEvent.click(quote)
    await expect(args.onQuote).toHaveBeenCalledWith(PASSAGE)
    await userEvent.click(await findButton('Cite for agent'))
    await expect(args.copy).toHaveBeenCalled()
  },
})

/** Without a margin to quote into, only the citation is offered. */
export const CiteOnly = meta.story({
  play: async () => {
    await findButton('Cite for agent')
    await expect(screen.queryByRole('button', { name: 'Quote' })).toBeNull()
  },
})

/** After copying, the citation reads as done. */
export const Cited = meta.story({
  args: { onQuote: fn(), copied: true },
  play: async () => {
    await findButton('Cited')
  },
})

function findButton(name: string) {
  return screen.findByRole('button', { name })
}
