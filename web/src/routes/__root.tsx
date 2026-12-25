import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { Link, Outlet, createRootRouteWithContext, redirect, useNavigate, useRouterState } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'

import { EmptyState } from '../design-system/patterns/EmptyState/EmptyState'
import { Button } from '../design-system/primitives/Button/Button'
import { Dialog, DialogBackdrop, DialogCloseButton, DialogContent, DialogTitle } from '../design-system/primitives/Dialog/Dialog'
import { AgentsIcon, AttentionIcon, Calendar, CompassIcon, Desk, Search, Sliders } from '../design-system/icons/Icons'
import { CaptureLine } from '../components/CaptureLine'
import { CommandPalette } from '../components/CommandPalette'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { Logo } from '../components/Logo'
import { Masthead, type NavItem } from '../components/Masthead'
import { PreferencesDrawer } from '../components/PreferencesDrawer'
import { ShortcutsDialog } from '../components/ShortcutsDialog'
import { TabBar } from '../components/TabBar'
import { ToastProvider } from '../components/Toast'
import { UrgentModal, urgentWaiting } from '../components/UrgentModal'
import { api, type Me } from '../lib/api'
import { ownerKey, useOwnerKey } from '../lib/auth'
import { readBreakMode } from '../lib/breakMode'
import { hasOpenOverlay, MOD, useKeys, useSectionKeys } from '../lib/keyboard'
import { useLiveUpdates } from '../lib/live'
import { useConnection } from '../lib/offline'
import { keys, useHome } from '../lib/queries'
import { takeShareOpen } from '../lib/share'
import { ShellContext } from '../lib/shell'
import { useUpdateWatcher } from '../lib/update'

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  beforeLoad: ({ location }) => {
    if (!ownerKey() && location.pathname !== '/key') {
      // Signing in from a chat app's connect link comes back to the consent page.
      const next = location.pathname === '/oauth/authorize' ? location.href : undefined
      throw redirect({ to: '/key', search: next ? { next } : {} })
    }
  },
  component: Layout,
  notFoundComponent: NotFound,
})

function NotFound() {
  return (
    <EmptyState
      title="Page not found"
      action={
        <Button variant="primary" render={<Link to="/" />}>
          Back to Today
        </Button>
      }
    >
      This address doesn't match anything in Sidenote.
    </EmptyState>
  )
}

function Layout() {
  const key = useOwnerKey()
  const navigate = useNavigate()
  const path = useRouterState({ select: (s) => s.location.pathname })
  const bare = path === '/oauth/authorize'

  useEffect(() => {
    if (!key && path !== '/key') navigate({ to: '/key' })
  }, [key, path, navigate])

  return (
    <ToastProvider>
      <div className="app">
        {key && !bare ? (
          <SignedIn />
        ) : (
          <ErrorBoundary resetKey={path}>
            <Outlet />
          </ErrorBoundary>
        )}
      </div>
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
          return api('PATCH', '/settings', { timezone: local }).then(() => {
            client.invalidateQueries({ queryKey: keys.home })
            client.invalidateQueries({ queryKey: keys.me })
          })
        }
      })
      .catch(() => {})
  }, [client])
}

type SectionPath = '/' | '/days' | '/context' | '/agents' | '/attention'
const SECTIONS: string[] = ['/', '/days', '/context', '/agents', '/attention']

function SignedIn() {
  useTimezoneSync()
  useLiveUpdates()
  useUpdateWatcher()
  const { data: home } = useHome()
  const navigate = useNavigate()
  const path = useRouterState({ select: (s) => s.location.pathname })
  const label = useRouterState({ select: (s) => (s.location.search as { label?: string }).label })
  const [capturing, setCapturing] = useState(takeShareOpen)
  const connection = useConnection()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [prefsOpen, setPrefsOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)

  const urgentElsewhere = path !== '/' && urgentWaiting(home?.feed)
  const missed = home?.agents.filter((a) => a.quiet).length ?? 0
  // Entry, Search and Labels belong to no section, so no tab is selected there.
  const section =
    path === '/' ? '/' : path.startsWith('/days') ? '/days' : path === '/context' ? '/context' : path === '/agents' || path === '/destinations' ? '/agents' : path === '/attention' ? '/attention' : null

  useKeys({
    '/': () => {
      if (!hasOpenOverlay()) setPaletteOpen(true)
    },
    '?': () => {
      if (shortcutsOpen || !hasOpenOverlay()) setShortcutsOpen((v) => !v)
    },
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

  const sectionSearch = (to: string) => (to === '/agents' || to === '/context' || to === '/attention' ? {} : { label })
  const navItems: (NavItem & { to: SectionPath })[] = [
    { to: '/', id: '/', label: 'Today', icon: <Desk size={15} />, dot: urgentElsewhere ? 'urgent' : undefined, dotLabel: 'Something urgent is waiting' },
    { to: '/days', id: '/days', label: 'Days', icon: <Calendar size={15} /> },
    { to: '/context', id: '/context', label: 'Context', icon: <CompassIcon size={15} /> },
    { to: '/agents', id: '/agents', label: 'Connections', shortLabel: 'Connect', icon: <AgentsIcon size={15} />, dot: missed > 0 ? 'needs' : undefined, dotLabel: `${missed} missed a run` },
    { to: '/attention', id: '/attention', label: 'Attention', icon: <AttentionIcon size={15} /> },
  ].map((t) => ({ ...(t as NavItem & { to: SectionPath }), render: <Link to={t.to} search={sectionSearch(t.to)} /> }))

  // A tab clicked with the mouse would keep focus and swallow the arrow keys the page
  // uses (days, the score), so a pointer navigation hands focus back to the page.
  const pointed = useRef(false)
  useEffect(() => {
    const el = document.activeElement
    if (pointed.current && el instanceof HTMLElement && el.closest('.lg-tab')) el.blur()
    pointed.current = false
  }, [path])

  const goSection = (i: number) => {
    const t = navItems[i]
    if (t) navigate({ to: t.to, search: sectionSearch(t.to) })
  }
  const keyHints = useSectionKeys(navItems.map((_, i) => () => goSection(i)))

  const activeTab = navItems.findIndex((t) => t.id === section)

  // Switching section, the new page arrives from the side of the tab you moved toward.
  const [switched, setSwitched] = useState({ section, dir: 0 })
  if (switched.section !== section) {
    const from = SECTIONS.indexOf(switched.section ?? '')
    const to = SECTIONS.indexOf(section ?? '')
    setSwitched({ section, dir: from >= 0 && to >= 0 ? Math.sign(to - from) : 0 })
  }

  // Today, Days, Entry Detail, Connections, Context, Labels and Search sit on the framed sheet.
  const onSheet =
    path === '/' ||
    path.startsWith('/days') ||
    path.startsWith('/entries/') ||
    path === '/agents' ||
    path === '/destinations' ||
    path === '/attention' ||
    path === '/context' ||
    path === '/labels' ||
    path === '/search'

  return (
    <ShellContext.Provider
      value={{
        openPalette: () => setPaletteOpen(true),
        openPrefs: () => setPrefsOpen(true),
      }}
    >
      <div className="shell">
        {connection && (
          <p className="conn-note" role="status" data-state={connection}>
            {connection === 'offline' ? 'Offline · saved copy' : 'Reconnecting…'}
          </p>
        )}
        <Masthead
          items={navItems}
          value={section}
          keyHints={keyHints}
          shortcutLabel={MOD}
          resetKey={path}
          home={
            <Link to="/" className="lg-logo" aria-label="Sidenote, back to Today">
              <Logo />
            </Link>
          }
          onSearch={() => setPaletteOpen(true)}
          onPreferences={() => setPrefsOpen(true)}
          onTabPointerDown={() => (pointed.current = true)}
        />

        <header className="mobile-bar">
          <Link to="/" className="lg-logo" aria-label="Sidenote, back to Today">
            <Logo size={26} />
          </Link>
          <div className="mobile-bar-actions">
            <Button iconOnly aria-label="Jump or search" onClick={() => setPaletteOpen(true)}>
              <Search size={16} />
            </Button>
            <Button iconOnly aria-label="Preferences" onClick={() => setPrefsOpen(true)}>
              <Sliders size={16} />
            </Button>
          </div>
        </header>

        <div className="lg-stage">
          <div
            className="lg-canvas"
            key={section ?? 'page'}
            data-sheet={onSheet || undefined}
            data-switch={switched.dir > 0 ? 'next' : switched.dir < 0 ? 'prev' : undefined}
          >
            <ErrorBoundary resetKey={path}>
              <Outlet />
            </ErrorBoundary>
          </div>
        </div>

        <TabBar items={navItems} active={activeTab} onSelect={goSection} onCapture={() => setCapturing(true)} />

        <Dialog open={capturing} onOpenChange={setCapturing} presentation="sheet">
          <DialogBackdrop />
          <DialogContent className="mobile-capture-sheet" initialFocus=".mobile-capture-sheet textarea">
            <div className="sheet-handle" aria-hidden="true" />
            <div className="mobile-capture-head">
              <DialogTitle>Write something down</DialogTitle>
              <DialogCloseButton aria-label="Close capture" size="md" />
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

        <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />

        <UrgentModal />
      </div>
    </ShellContext.Provider>
  )
}
