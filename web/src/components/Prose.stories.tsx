import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { expect } from 'storybook/test'

import preview from '../../.storybook/preview'
import '../styles/prose.css'
import { Prose } from './Prose'

// Prose links navigate inside the app, so it renders under a router. A one-route memory
// router is enough: the story never leaves the page.
function InRouter({ html, readerSize }: { html: string; readerSize?: 'default' | 'large' }) {
  const rootRoute = createRootRoute({
    component: () => (
      <div
        className="en-body"
        style={readerSize === 'large' ? ({ '--reader-size': '21px', '--reader-line': '33px' } as React.CSSProperties) : undefined}
      >
        <Prose html={html} />
      </div>
    ),
  })
  const router = createRouter({ routeTree: rootRoute, history: createMemoryHistory({ initialEntries: ['/'] }) })
  return <RouterProvider router={router} />
}

const HEADINGS = `
<h1>Quarterly review of the checkout service</h1>
<p>Body text sits at the reading size. Every heading above it must read as a heading at a glance, not only by weight.</p>
<h2>What changed this quarter</h2>
<p>Latency on POST /checkout rose from 310ms to 440ms after 8f3a2c went out. The error rate is flat.</p>
<h3>Rollback options</h3>
<p>Rolling back is the fast fix; the likely cause is the new retry policy in the payment client.</p>
<h4>Owner</h4>
<p>Lena, until the RFC lands.</p>
<h5>A fifth-level heading</h5>
<p>Rare in agent reports, but it must still look like a label.</p>
<h6>A sixth-level heading</h6>
<p>Same as h5.</p>
`

const DOCUMENT = `
<h1>Week meal prep for one person, with a heading long enough to wrap onto a second line</h1>
<p>Cook Sunday, about 75 minutes. Eat Monday to Friday from boxes. Saturday and Sunday are leftover remixes.</p>
<h2>Menu</h2>
<table><thead><tr><th>Day</th><th>Lunch</th><th>Dinner</th></tr></thead>
<tbody><tr><td>Mon</td><td>Chicken rice bowl with peanut sauce</td><td>Japanese curry with rice</td></tr>
<tr><td>Tue</td><td>Chicken rice bowl with chili-lime</td><td>Garlic salmon, broccoli, rice</td></tr></tbody></table>
<h2>Sunday order</h2>
<ol><li>Rice cooker on first (4 cups).</li><li>Chicken thighs in the oven at 200°C.</li><li>Curry on the stove while that simmers.</li></ol>
<h3>Shopping list</h3>
<ul><li>Chicken thighs, 1.2 kg</li><li>Salmon, 2 fillets</li><li>Broccoli, carrots, cucumber</li></ul>
<blockquote><p>Fish doesn't keep: cook the salmon fresh on the day.</p></blockquote>
<h3>Notes</h3>
<p>Inline <code>code</code>, a <a href="/days">link to Days</a> and <strong>strong text</strong> in one line.</p>
<pre><code>rice: 4 cups
water: to the line</code></pre>
`

const meta = preview.meta({
  component: InRouter,
  parameters: { screenshot: 'page' },
})

/** Every heading level against body text at the default reading size. */
export const Headings = meta.story({
  args: { html: HEADINGS },
  play: async ({ canvas }) => {
    const body = canvas.getByText(/Body text sits at the reading size/)
    const bodySize = parseFloat(getComputedStyle(body).fontSize)
    const size = (name: RegExp) => parseFloat(getComputedStyle(canvas.getByRole('heading', { name })).fontSize)
    // Each level steps down, and h1 to h3 never fall below the body text.
    await expect(size(/Quarterly review/)).toBeGreaterThan(size(/What changed/))
    await expect(size(/What changed/)).toBeGreaterThan(bodySize)
    await expect(size(/Rollback options/)).toBeGreaterThanOrEqual(bodySize)
    await expect(size(/Owner/)).toBeLessThan(bodySize)
  },
})

/** The largest reader text size: headings scale with it and stay above the body. */
export const HeadingsLargeText = meta.story({
  name: 'Headings, large text',
  args: { html: HEADINGS, readerSize: 'large' },
  play: async ({ canvas }) => {
    const body = canvas.getByText(/Body text sits at the reading size/)
    const bodySize = parseFloat(getComputedStyle(body).fontSize)
    const h2 = canvas.getByRole('heading', { name: /What changed/ })
    await expect(bodySize).toBe(21)
    await expect(parseFloat(getComputedStyle(h2).fontSize)).toBeGreaterThan(bodySize)
  },
})

/** A realistic agent document: a wrapping title, a table, lists, a quote and code. */
export const Document = meta.story({
  args: { html: DOCUMENT },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('table')).toBeVisible()
    await expect(canvas.getAllByRole('heading', { level: 2 })).toHaveLength(2)
  },
})
