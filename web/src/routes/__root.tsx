import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { Link, Outlet, createRootRouteWithContext, redirect, useNavigate, useRouterState } from '@tanstack/react-router'
import { useEffect, useState } from 'react'

import { CaptureLine } from '../components/CaptureLine'
import { CommandPalette } from '../components/CommandPalette'
import { AgentsIcon, Calendar, Desk, Hash, Plus, Search, SidebarIcon, Sliders } from '../components/Icons'
import { PreferencesModal } from '../components/PreferencesModal'
import { ToastProvider } from '../components/Toast'
import { UrgentModal, urgentWaiting } from '../components/UrgentModal'
import { api, type Me } from '../lib/api'
import { ownerKey, useOwnerKey } from '../lib/auth'
import { useKeys } from '../lib/keyboard'
import { keys, useHome, useLabels } from '../lib/queries'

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
      <div className="app">
        {key ? <SignedIn /> : <Outlet />}
      </div>
    </ToastProvider>
  )
}

/** Keeps my timezone on the server in step with the device I'm using. */
function useTimezoneSync() {
  const client = useQueryClient()
  useEffect(() => {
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

function SignedIn() {
  useTimezoneSync()
  const { data } = useHome()
  const { data: labels } = useLabels()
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

  const urgentElsewhere = path !== '/' && urgentWaiting(data?.feed)

  useKeys({ '/': () => setPaletteOpen(true) })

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

  const navItems = [
    { to: '/' as const, label: 'Today', dot: urgentElsewhere, icon: <Desk size={16} /> },
    { to: '/days' as const, label: 'Days', dot: false, icon: <Calendar size={16} /> },
    { to: '/agents' as const, label: 'Agents', dot: false, icon: <AgentsIcon size={16} /> },
    { to: '/search' as const, label: 'Archive', dot: false, icon: <Search size={16} /> },
  ]

  const mobileTabs = navItems.slice(0, 3)

  return (
    <div className="shell" data-collapsed={collapsed || undefined}>
      {/* Desktop collapsible warm-paper left rail */}
      <aside className="sidebar" aria-label="Workspace navigation">
        <div className="sidebar-head">
          <Link to="/" className="wordmark">Sidenote</Link>
          <button
            type="button"
            className="icon-btn sidebar-toggle"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={toggleSidebar}
          >
            <SidebarIcon size={16} />
          </button>
        </div>

        <button
          type="button"
          className="sidebar-search"
          onClick={() => setPaletteOpen(true)}
          aria-label="Search or jump (⌘K)"
        >
          <Search size={15} />
          <span className="sidebar-search-label">Jump or search…</span>
          <kbd className="kbd">⌘K</kbd>
        </button>

        <nav className="sidebar-nav" aria-label="Sections">
          {navItems.map((t) => (
            <Link
              key={t.to}
              to={t.to}
              search={t.to === '/agents' || t.to === '/search' ? {} : { label }}
              className="sidebar-item"
              activeOptions={{ exact: t.to === '/', includeSearch: false }}
            >
              <span className="sidebar-item-icon">{t.icon}</span>
              <span className="sidebar-item-label">{t.label}</span>
              {t.dot && <span className="urgent-dot" aria-label="Something urgent is waiting" />}
            </Link>
          ))}
        </nav>

        {labels && labels.length > 0 && (
          <div className="sidebar-section">
            <div className="sidebar-section-head">
              <span className="sidebar-section-title">Labels</span>
              <Link to="/labels" className="sidebar-section-more">Manage</Link>
            </div>
            <ul className="sidebar-labels">
              {labels.slice(0, 7).map((l) => (
                <li key={l.id}>
                  <Link
                    to="/"
                    search={{ label: label === l.name ? undefined : l.name }}
                    className="sidebar-label"
                    data-active={label === l.name || undefined}
                  >
                    <Hash size={13} />
                    <span className="sidebar-label-name">{l.name}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="sidebar-foot">
          <button type="button" className="sidebar-item sidebar-prefs" onClick={() => setPrefsOpen(true)}>
            <span className="sidebar-item-icon"><Sliders size={16} /></span>
            <span className="sidebar-item-label">Preferences</span>
          </button>
        </div>
      </aside>

      {/* Collapsed desktop re-open trigger */}
      {collapsed && (
        <button
          type="button"
          className="sidebar-reopen"
          aria-label="Expand sidebar"
          title="Expand sidebar"
          onClick={toggleSidebar}
        >
          <SidebarIcon size={16} />
        </button>
      )}

      {/* Mobile compact paper header */}
      <header className="mobile-bar">
        <Link to="/" className="wordmark">Sidenote</Link>
        <div className="mobile-bar-actions">
          <button type="button" className="circle-btn" aria-label="Search" onClick={() => setPaletteOpen(true)}>
            <Search size={16} />
          </button>
          <button type="button" className="circle-btn" aria-label="Preferences" onClick={() => setPrefsOpen(true)}>
            <Sliders size={16} />
          </button>
        </div>
      </header>

      <div className="shell-main">
        <Outlet />
      </div>

      {/* Mobile floating frosted-paper pill tab bar + circular capture button */}
      <div className="tabbar-wrap">
        <nav className="tabbar" aria-label="Sections">
          {mobileTabs.map((t) => (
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
        <button
          type="button"
          className="tabbar-add"
          aria-label="Write something down"
          onClick={() => setCapturing(true)}
        >
          <Plus size={22} />
        </button>
      </div>

      {capturing && (
        <>
          <div className="sheet-backdrop" onClick={() => setCapturing(false)} aria-hidden="true" />
          <div className="sheet" role="dialog" aria-label="Write something down" onKeyDown={(e) => e.key === 'Escape' && setCapturing(false)}>
            <div className="sheet-handle" aria-hidden="true" />
            <CaptureLine autoFocus label={label} onSaved={() => setCapturing(false)} />
          </div>
        </>
      )}

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onCapture={() => setCapturing(true)}
        onPreferences={() => setPrefsOpen(true)}
      />

      <PreferencesModal open={prefsOpen} onClose={() => setPrefsOpen(false)} />

      <UrgentModal />
    </div>
  )
}
