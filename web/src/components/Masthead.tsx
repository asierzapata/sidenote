// The desktop masthead: the logo, the sections as a hanging tab in the middle, Preferences on
// the right. At rest the tab is part of the desk; once a page scrolls it drops into a tab
// hung from the top edge, and scrolling down folds its labels to icons until you scroll up.
// Labels also fold when the bar is too narrow for them (a container query in ledger.css).

import { Button as BaseButton } from '@ui-sdk/react/button'
import { Tabs, TabsIndicator, TabsList, TabsTab } from '@ui-sdk/react/tabs'
import { useEffect, useState, type ReactElement, type ReactNode } from 'react'

import { Button } from '../design-system/primitives/Button/Button'
import { Kbd } from '../design-system/primitives/Kbd/Kbd'
import { Search, Sliders } from '../design-system/icons/Icons'

export type NavItem = {
  /** The section's value: its route, like `/days`. */
  id: string
  label: string
  /** Shown in the phone's tab bar when `label` is too long for a column there. */
  shortLabel?: string
  icon: ReactNode
  /** A dot on the tab: something urgent waits (Today), or an agent missed a run (Agents). */
  dot?: 'urgent' | 'needs'
  dotLabel?: string
  /** The element the tab renders as, usually a router link to the section. */
  render: ReactElement<Record<string, unknown>>
}

/** How far the page's own scroller has gone and which way it last moved. Pages scroll in
 * different places (the document on Days and Attention, a pane on Today, Search, Agents),
 * so this listens for scroll on every element, in the capture phase. */
function usePageScroll(resetKey: string) {
  const [state, setState] = useState({ scrolled: false, folded: false })
  useEffect(() => {
    setState({ scrolled: false, folded: false })
    const last = new WeakMap<object, number>()
    const onScroll = (e: Event) => {
      const el = e.target === document ? document.scrollingElement : (e.target as Element)
      // Only page content counts: not a popover list or the palette.
      if (!el || (el !== document.scrollingElement && !el.closest('.lg-canvas'))) return
      if (el.scrollHeight - el.clientHeight < 80) return
      const y = el.scrollTop
      const prev = last.get(el) ?? 0
      if (Math.abs(y - prev) < 6 && y > 0) return
      last.set(el, y)
      const scrolled = y > 8
      const folded = y > 120 && y > prev
      setState((s) => (s.scrolled === scrolled && s.folded === folded ? s : { scrolled, folded }))
    }
    document.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => document.removeEventListener('scroll', onScroll, { capture: true })
  }, [resetKey])
  return state
}

export function Masthead({
  items,
  value,
  home,
  keyHints = false,
  shortcutLabel = '⌘',
  resetKey = '',
  onSearch,
  onPreferences,
  onTabPointerDown,
}: {
  items: NavItem[]
  /** The selected section's id, or null on pages that belong to none (an entry, Search). */
  value: string | null
  /** The logo link, back to Today. */
  home: ReactElement
  /** Holding ⌘ turns each tab's icon into its shortcut, in place. */
  keyHints?: boolean
  shortcutLabel?: string
  /** Changes when the page changes, so the tab opens up again on a new page. */
  resetKey?: string
  onSearch: () => void
  onPreferences: () => void
  onTabPointerDown?: () => void
}) {
  const { scrolled, folded } = usePageScroll(resetKey)

  return (
    <header
      className="lg-masthead"
      data-key-hints={keyHints || undefined}
      data-scrolled={scrolled || undefined}
      data-folded={folded || undefined}
    >
      <div className="lg-mast-start">{home}</div>

      <nav className="lg-tab" aria-label="Sections">
        {/* Manual activation: arrow keys belong to the page (days, the score), so a tab
            left focused by a click never navigates on its own. */}
        <Tabs value={value} activation="manual">
          <TabsList aria-label="Sections" className="lg-tab-items" onPointerDown={onTabPointerDown}>
            {items.map((t, i) => (
              <TabsTab key={t.id} value={t.id} className="lg-tab-item" title={t.label} render={t.render}>
                {t.icon}
                <Kbd className="lg-tab-key" tone={t.id === value ? 'primary' : undefined} aria-hidden="true">
                  {shortcutLabel}
                  {i + 1}
                </Kbd>
                {/* Folded, the name stays in the tab for screen readers and the title tooltip. */}
                <span className="lg-tab-label">
                  <span>{t.label}</span>
                </span>
                {t.dot && <span className="urgent-dot lg-tab-dot" data-tone={t.dot} aria-label={t.dotLabel} />}
              </TabsTab>
            ))}
            <TabsIndicator className="lg-tab-ind" />
          </TabsList>
        </Tabs>
        <span className="lg-tab-sep" aria-hidden="true" />
        <BaseButton className="lg-tab-item lg-tab-search" title="Jump or search archive" onClick={onSearch}>
          <Search size={15} />
          <span className="visually-hidden">Jump or search archive</span>
          <span className="lg-tab-label" aria-hidden="true">
            <span>
              <Kbd>{shortcutLabel}K</Kbd>
            </span>
          </span>
        </BaseButton>
      </nav>

      <div className="lg-mast-end">
        <Button variant="quiet" iconOnly aria-label="Open preferences" title="Preferences" onClick={onPreferences}>
          <Sliders size={15} />
        </Button>
      </div>
    </header>
  )
}
