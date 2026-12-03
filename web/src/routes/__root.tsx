import type { QueryClient } from '@tanstack/react-query'
import { Link, Outlet, createRootRouteWithContext, redirect, useNavigate } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'

import { activeSpace, forgetSpace, switchSpace, useSpaces } from '../lib/spaces'

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  beforeLoad: ({ location }) => {
    if (!activeSpace() && location.pathname !== '/key') throw redirect({ to: '/key' })
  },
  component: Layout,
})

function Layout() {
  const { active } = useSpaces()
  const navigate = useNavigate()

  // Forgetting the last space, or a key that stopped working, returns to the key screen.
  useEffect(() => {
    if (!active) navigate({ to: '/key' })
  }, [active, navigate])

  return (
    <div className="app">
      {active && (
        <header className="app-header">
          <Link to="/" className="wordmark">
            Sidenote
          </Link>
          <SpaceMenu />
        </header>
      )}
      <Outlet />
    </div>
  )
}

function SpaceMenu() {
  const { spaces, active } = useSpaces()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', close)
    }
  }, [open])

  if (!active) return null
  return (
    <div className="space-menu" ref={ref}>
      <button type="button" className="space-menu-trigger" aria-expanded={open} onClick={() => setOpen(!open)}>
        {active.name}
      </button>
      {open && (
        <div className="space-menu-panel" role="menu">
          {spaces.map((s) => (
            <button
              key={s.name}
              type="button"
              role="menuitemradio"
              aria-checked={s.name === active.name}
              className="space-menu-item"
              onClick={() => {
                switchSpace(s.name)
                setOpen(false)
                navigate({ to: '/' })
              }}
            >
              {s.name}
            </button>
          ))}
          <hr />
          <button
            type="button"
            role="menuitem"
            className="space-menu-item"
            onClick={() => {
              setOpen(false)
              navigate({ to: '/key' })
            }}
          >
            Add a space…
          </button>
          <button
            type="button"
            role="menuitem"
            className="space-menu-item space-menu-item-danger"
            onClick={() => {
              if (confirm(`Forget the key for “${active.name}” in this browser? You'll need the key to open it here again.`)) {
                forgetSpace(active.name)
                setOpen(false)
              }
            }}
          >
            Forget this space
          </button>
        </div>
      )}
    </div>
  )
}
