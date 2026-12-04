import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { Link, Outlet, createRootRouteWithContext, redirect, useNavigate, useRouterState } from '@tanstack/react-router'
import { Button } from '@ui-sdk/react/button'
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
} from '@ui-sdk/react/dialog'
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control'
import { Separator } from '@ui-sdk/react/separator'
import { createContext, useContext, useEffect, useState } from 'react'

import { CaptureLine } from '../components/CaptureLine'
import { CommandPalette } from '../components/CommandPalette'
import { AgentsIcon, Calendar, Close, Desk, Hash, Plus, Search, SidebarIcon, Sliders } from '../components/Icons'
import { PreferencesDrawer } from '../components/PreferencesDrawer'
import { ToastProvider } from '../components/Toast'
import { UrgentModal, urgentWaiting } from '../components/UrgentModal'
import { api, type Me } from '../lib/api'
import { ownerKey, useOwnerKey } from '../lib/auth'
import { readBreakMode } from '../lib/breakFixtures'
import { ago } from '../lib/format'
import { useKeys } from '../lib/keyboard'
import { keys, useHome, useLabels } from '../lib/queries'

interface ShellContextValue {
  collapsed: boolean
  toggleSidebar: () => void
  openPalette: () => void
  openPrefs: () => void
}

const ShellContext = createContext<ShellContextValue>({
  collapsed: false,
  toggleSidebar: () => {},
  openPalette: () => {},
  openPrefs: () => {},
})

export const useShell = () => useContext(ShellContext)

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  beforeLoad: ({ location }) => {
    if (!ownerKey() && location.pathname !== '/key') throw redirect({ to: '/key' })
  },
  component: Layout,
})

function Layout() {
  const key = useOwnerKey()
  const navigate = useNavigate()

  useEffect(() => {
    if (!key) navigate({ to: '/key' })
  }, [key, navigate])

  return (
    <ToastProvider>
      <div className="app">{key ? <SignedIn /> : <Outlet />}</div>
    </ToastProvider>
  )
}

function useTimezoneSync() {
  const client = useQueryClient()
  useEffect(() => {
    if (readBreakMode()) return
    const local = Intl.DateTimeFormat().resolvedOptions().timeZone
    api<Me>('GET', '/me')
      .then((me) => {
        if (me.kind === 'owner' && local && me.timezone !== local) {
          return api('PATCH', '/settings', { timezone: local }).then(() =>
            client.invalidateQueries({ queryKey: keys.home }),
          )
        }
      })
      .catch(() => {})
  }, [client])
}

function compactAgo(iso: string | null) {
  return ago(iso).replace(' min ago', 'm').replace(' h ago', 'h')
}

function SignedIn() {
  useTimezoneSync()
  const { data: home } = useHome()
  const { data: labels } = useLabels()
  const navigate = useNavigate()
  const path = useRouterState({ select: (s) => s.location.pathname })
  const label = useRouterState({ select: (s) => (s.location.search as { label?: string }).label })
  const [capturing, setCapturing] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [prefsOpen, setPrefsOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('sidenote.sidebar') === 'collapsed'
    } catch {
      return false
    }
  })

  const urgentElsewhere = path !== '/' && urgentWaiting(home?.feed)

  const toggleSidebar = () => {
    setCollapsed((c) => {
      const next = !c
      try {
        localStorage.setItem('sidenote.sidebar', next ? 'collapsed' : 'open')
      } catch {
        // ignore
      }
      return next
    })
  }

  useKeys({
    '/': () => setPaletteOpen(true),
    '[': () => toggleSidebar(),
  })

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const navItems = [
    { to: '/' as const, label: 'Today', dot: urgentElsewhere, icon: <Desk size={15} /> },
    { to: '/days' as const, label: 'Days', dot: false, icon: <Calendar size={15} /> },
    { to: '/agents' as const, label: 'Agents', dot: false, icon: <AgentsIcon size={15} /> },
  ]

  // Today, Days, Entry Detail, Agents, and Search sit on the framed sheet and carry their own expand-sidebar button.
  const onSheet =
    path === '/' ||
    path.startsWith('/days') ||
    path.startsWith('/entries/') ||
    path === '/agents' ||
    path === '/search'

  return (
    <ShellContext.Provider
      value={{
        collapsed,
        toggleSidebar,
        openPalette: () => setPaletteOpen(true),
        openPrefs: () => setPrefsOpen(true),
      }}
    >
      <div className="shell" data-collapsed={collapsed || undefined}>
        <aside className="lg-rail" aria-label="Workspace navigation">
          <div className="lg-rail-head">
            <Link to="/" className="lg-wordmark">
              Sidenote
            </Link>
            <Button
              className="icon-btn"
              aria-label="Collapse sidebar"
              title="Collapse sidebar ([)"
              onClick={toggleSidebar}
            >
              <SidebarIcon size={15} />
            </Button>
          </div>

          <nav className="lg-nav" aria-label="Sections">
            {navItems.map((t) => (
              <Link
                key={t.to}
                to={t.to}
                search={t.to === '/agents' ? {} : { label }}
                className="lg-nav-item"
                activeOptions={{ exact: t.to === '/', includeSearch: false }}
              >
                <span className="lg-nav-icon">{t.icon}</span>
                <span className="lg-nav-label">{t.label}</span>
                {t.dot && <span className="urgent-dot" aria-label="Something urgent is waiting" />}
              </Link>
            ))}
            <Button
              className="lg-nav-item"
              aria-label="Jump or search archive"
              onClick={() => setPaletteOpen(true)}
            >
              <span className="lg-nav-icon">
                <Search size={15} />
              </span>
              <span className="lg-nav-label">Archive</span>
              <kbd className="lg-kbd">⌘K</kbd>
            </Button>
          </nav>

          {labels && labels.length > 0 && (
            <>
              <Separator className="lg-sep" />
              <div className="lg-rail-section">
                <div className="lg-rail-section-head">
                  <span className="lg-rail-label">Labels</span>
                  <Link to="/labels" className="lg-rail-manage">
                    Manage
                  </Link>
                </div>
                <SegmentedControl
                  orientation="vertical"
                  aria-label="Filter by label"
                  className="lg-rail-seg"
                  value={label ?? '__all__'}
                  onValueChange={(val) => {
                    const next = val === '__all__' || !val ? undefined : val
                    if (path.startsWith('/days') || path === '/search') {
                      navigate({ to: '.', search: (s: Record<string, unknown>) => ({ ...s, label: next }) })
                    } else {
                      navigate({ to: '/', search: { label: next } })
                    }
                  }}
                >
                  <SegmentedControlIndicator className="lg-rail-indicator" />
                  <SegmentedControlItem value="__all__" className="lg-rail-chip">
                    <span className="lg-rail-chip-text">All entries</span>
                  </SegmentedControlItem>
                  {labels.slice(0, 7).map((l) => (
                    <SegmentedControlItem key={l.id} value={l.name} className="lg-rail-chip" title={`#${l.name}`}>
                      <Hash size={12} />
                      <span className="lg-rail-chip-text">{l.name}</span>
                    </SegmentedControlItem>
                  ))}
                </SegmentedControl>
              </div>
            </>
          )}

          {home && home.agents.length > 0 && (
            <>
              <Separator className="lg-sep" />
              <div className="lg-rail-section">
                <div className="lg-rail-section-head">
                  <span className="lg-rail-label">Correspondents</span>
                  <Link to="/agents" className="lg-rail-manage">
                    All
                  </Link>
                </div>
                <ul className="lg-rail-list">
                  {home.agents.map((a) => (
                    <li key={a.id}>
                      <Link to="/search" search={{ author: a.name }} className="lg-agent" title={a.name}>
                        <span className="dot" style={{ background: a.color }} aria-hidden="true" />
                        <span className="lg-agent-name">{a.name}</span>
                        <span className="lg-agent-meta" data-quiet={a.quiet || undefined}>
                          {a.quiet ? 'missed' : compactAgo(a.last_seen_at)}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}

          <div className="lg-rail-foot">
            <Separator className="lg-sep" />
            <Button
              className="lg-nav-item"
              aria-label="Open preferences"
              onClick={() => setPrefsOpen(true)}
            >
              <span className="lg-nav-icon">
                <Sliders size={15} />
              </span>
              <span className="lg-nav-label">Preferences</span>
            </Button>
          </div>
        </aside>

        {collapsed && !onSheet && (
          <Button
            className="sidebar-reopen"
            aria-label="Expand sidebar"
            title="Expand sidebar ([)"
            onClick={toggleSidebar}
          >
            <SidebarIcon size={15} />
          </Button>
        )}

        <header className="mobile-bar">
          <Link to="/" className="wordmark">
            Sidenote
          </Link>
          <div className="mobile-bar-actions">
            <Button className="circle-btn" aria-label="Jump or search" onClick={() => setPaletteOpen(true)}>
              <Search size={16} />
            </Button>
            <Button className="circle-btn" aria-label="Preferences" onClick={() => setPrefsOpen(true)}>
              <Sliders size={16} />
            </Button>
          </div>
        </header>

        <div className="lg-stage">
          <div className="lg-canvas" data-sheet={onSheet || undefined}>
            <Outlet />
          </div>
        </div>

        <div className="tabbar-wrap">
          <nav className="tabbar" aria-label="Sections">
            {navItems.map((t) => (
              <Link
                key={t.to}
                to={t.to}
                search={t.to === '/agents' ? {} : { label }}
                className="tabbar-item"
                activeOptions={{ exact: t.to === '/', includeSearch: false }}
              >
                {t.icon}
                <span>{t.label}</span>
                {t.dot && <span className="urgent-dot" aria-label="Something urgent is waiting" />}
              </Link>
            ))}
          </nav>
          <Button
            className="tabbar-add"
            aria-label="Write something down"
            onClick={() => setCapturing(true)}
          >
            <Plus size={22} />
          </Button>
        </div>

        <Dialog open={capturing} onOpenChange={setCapturing} presentation="sheet">
          <DialogBackdrop className="ui-dialog-backdrop" />
          <DialogContent className="mobile-capture-sheet" initialFocus=".mobile-capture-sheet textarea">
            <div className="sheet-handle" aria-hidden="true" />
            <div className="mobile-capture-head">
              <DialogTitle className="mobile-capture-title">Write something down</DialogTitle>
              <DialogClose className="icon-btn" aria-label="Close capture">
                <Close size={15} />
              </DialogClose>
            </div>
            <CaptureLine autoFocus label={label} variant="sheet" onSaved={() => setCapturing(false)} />
          </DialogContent>
        </Dialog>

        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          onCapture={() => setCapturing(true)}
          onPreferences={() => setPrefsOpen(true)}
        />

        <PreferencesDrawer open={prefsOpen} onClose={() => setPrefsOpen(false)} />

        <UrgentModal />
      </div>
    </ShellContext.Provider>
  )
}
