// The phone's tab bar: the sections, then the round capture button. A tap opens a
// section. Dragging across the bar scrubs: the selected pill follows the finger 1:1, and on
// release it is thrown toward where the finger was heading (momentum projection), lands on
// the nearest tab with a spring that starts at the finger's speed, and opens that section.
// Labels sit under the icons when each column has room for them (a container query).

import { Button } from '../design-system/primitives/Button/Button'
import { animate, motion, useMotionValue, useReducedMotion } from 'motion/react'
import { cloneElement, useCallback, useEffect, useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'

import { Plus } from '../design-system/icons/Icons'
import type { NavItem } from './Masthead'

/** Where a flick would come to rest, the way a scroll view decelerates (Apple's projection). */
const project = (velocity: number, rate = 0.995) => ((velocity / 1000) * rate) / (1 - rate)

/** Past the ends the pill resists instead of stopping dead. */
function rubberband(over: number, size: number, c = 0.55) {
  return (over * size * c) / (size + c * Math.abs(over))
}

const DRAG_START = 10

export function TabBar({
  items,
  active,
  onSelect,
  onCapture,
}: {
  items: NavItem[]
  /** The selected section's index, or -1 on pages that belong to none. */
  active: number
  /** Opens a section chosen by dragging (a tap follows the item's own link). */
  onSelect: (index: number) => void
  onCapture: () => void
}) {
  const bar = useRef<HTMLElement>(null)
  const slots = useRef<{ x: number; w: number }[]>([])
  const x = useMotionValue(0)
  const width = useMotionValue(0)
  const reduce = useReducedMotion()
  const drag = useRef<{ id: number; startX: number; grab: number; on: boolean; last: number } | null>(null)
  const suppressClick = useRef(false)
  const hover = useRef(-1)

  const measure = useCallback(() => {
    const el = bar.current
    if (!el) return
    slots.current = [...el.querySelectorAll<HTMLElement>('.tabbar-item')].map((n) => ({ x: n.offsetLeft, w: n.offsetWidth }))
  }, [])

  const settle = useCallback(
    (i: number, velocity = 0, instant = false) => {
      const slot = slots.current[i]
      if (!slot) return
      width.set(slot.w)
      if (instant || reduce) x.set(slot.x)
      // Bounce only when a flick threw it; a tap lands without overshoot.
      else animate(x, slot.x, { type: 'spring', visualDuration: 0.25, bounce: velocity ? 0.18 : 0, velocity })
    },
    [reduce, width, x],
  )

  // Place the pill without motion on first paint and on resize; slide it when the section changes.
  const placed = useRef(false)
  useLayoutEffect(() => {
    measure()
    if (active >= 0) settle(active, 0, !placed.current)
    placed.current = true
  }, [active, measure, settle])

  useEffect(() => {
    const el = bar.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      measure()
      if (active >= 0) settle(active, 0, true)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [active, measure, settle])

  const indexAt = (center: number) => {
    let best = 0
    slots.current.forEach((s, i) => {
      const b = slots.current[best]!
      if (Math.abs(s.x + s.w / 2 - center) < Math.abs(b.x + b.w / 2 - center)) best = i
    })
    return best
  }

  const setHover = (i: number) => {
    if (hover.current === i) return
    if (hover.current !== -1) navigator.vibrate?.(8)
    hover.current = i
    bar.current?.querySelectorAll('.tabbar-item').forEach((n, j) => n.toggleAttribute('data-scrub', j === i))
  }

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    measure()
    const slot = slots.current[Math.max(active, 0)]
    drag.current = { id: e.pointerId, startX: e.clientX, grab: slot ? slot.w / 2 : 0, on: false, last: e.clientX }
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current
    const el = bar.current
    if (!d || d.id !== e.pointerId || !el) return
    if (!d.on) {
      if (Math.abs(e.clientX - d.startX) < DRAG_START) return
      d.on = true
      el.setPointerCapture(e.pointerId)
      el.setAttribute('data-dragging', '')
      x.stop()
      if (active < 0) width.set(slots.current[0]?.w ?? 0)
      hover.current = active
    }
    const box = el.getBoundingClientRect()
    const w = width.get()
    const min = slots.current[0]?.x ?? 0
    const last = slots.current[slots.current.length - 1]
    const max = last ? last.x : 0
    // The pill's centre stays under the finger.
    let target = e.clientX - box.left - d.grab
    if (target < min) target = min + rubberband(target - min, w)
    if (target > max) target = max + rubberband(target - max, w)
    x.set(target)
    setHover(indexAt(target + w / 2))
  }

  const end = (e: ReactPointerEvent<HTMLElement>, cancelled = false) => {
    const d = drag.current
    drag.current = null
    const el = bar.current
    if (!d || d.id !== e.pointerId || !d.on || !el) return
    el.removeAttribute('data-dragging')
    setHover(-1)
    suppressClick.current = true
    const velocity = x.getVelocity()
    if (cancelled) {
      if (active >= 0) settle(active)
      return
    }
    const w = width.get()
    const i = indexAt(x.get() + project(velocity) + w / 2)
    settle(i, velocity)
    if (i !== active) onSelect(i)
  }

  return (
    <div className="tabbar-wrap">
      <nav
        ref={bar}
        className="tabbar"
        aria-label="Sections"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => end(e)}
        onPointerCancel={(e) => end(e, true)}
        onClickCapture={(e) => {
          // The release that ends a drag is not a tap on the tab under it.
          if (suppressClick.current) {
            e.preventDefault()
            e.stopPropagation()
            suppressClick.current = false
          }
        }}
      >
        <motion.span className="tabbar-ind" aria-hidden="true" data-hidden={active < 0 || undefined} style={{ x, width }} />
        {items.map((t, i) => (
          // A link, not a button: the item is the section's own link, so it can open in a new tab.
          cloneElement(
            t.render,
            {
              key: t.id,
              className: 'tabbar-item',
              'aria-current': i === active ? 'page' : undefined,
              'data-active': i === active || undefined,
              draggable: false,
            },
            t.icon,
            <span className="tabbar-label">
              {t.shortLabel ? (
                <>
                  <span aria-hidden="true">{t.shortLabel}</span>
                  <span className="visually-hidden">{t.label}</span>
                </>
              ) : (
                t.label
              )}
            </span>,
            t.dot && <span className="urgent-dot" data-tone={t.dot} aria-label={t.dotLabel} />,
          )
        ))}
      </nav>
      <Button variant="primary" iconOnly touch className="tabbar-add" aria-label="Write something down" onClick={onCapture}>
        <Plus size={18} />
      </Button>
    </div>
  )
}
