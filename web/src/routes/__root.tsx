import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { Link, Outlet, createRootRouteWithContext, redirect, useNavigate, useRouterState } from '@tanstack/react-router'
import { Button as BaseButton } from '@ui-sdk/react/button'
import { Button } from '../design-system/primitives/Button/Button'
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
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@ui-sdk/react/popover'
import { Tabs, TabsIndicator, TabsList, TabsTab } from '@ui-sdk/react/tabs'
import { useEffect, useRef, useState, type CSSProperties } from 'react'

import { CaptureLine } from '../components/CaptureLine'
import { CommandPalette } from '../components/CommandPalette'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { AgentsIcon, AttentionIcon, Calendar, Chevron, CompassIcon, Close, Desk, Hash, Plus, Search, Sliders } from '../design-system/icons/Icons'
import { PreferencesDrawer } from '../components/PreferencesDrawer'
import { ShortcutsDialog } from '../components/ShortcutsDialog'
import { ToastProvider } from '../components/Toast'
import { UrgentModal, urgentWaiting } from '../components/UrgentModal'
import { api, type Me } from '../lib/api'
import { ownerKey, useOwnerKey } from '../lib/auth'
import { readBreakMode } from '../lib/breakFixtures'
import { ago } from '../lib/format'
import { hasOpenOverlay, useKeys } from '../lib/keyboard'
import { useLiveUpdates } from '../lib/live'
import { useConnection } from '../lib/offline'
import { takeShareOpen } from '../lib/share'
import { useUpdateWatcher } from '../lib/update'
import { keys, useHome, useLabels } from '../lib/queries'
import { MOD, useSectionKeys } from '../lib/keyboard'
import { ShellContext } from '../lib/shell'
import { Eyebrow } from '../design-system/primitives/Eyebrow/Eyebrow'


export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  beforeLoad: ({ location }) => {
    if (!ownerKey() && location.pathname !== '/key') {
      // Signing in from a chat app's connect link comes back to the consent page.
      const next = location.pathname === '/oauth/authorize' ? location.href : undefined
      throw redirect({ to: '/key', search: next ? { next } : {} })
    }
  },
  component: Layout,
})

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

const count = new Intl.NumberFormat()

function compactAgo(iso: string | null) {
  return ago(iso).replace(' min ago', 'm').replace(' h ago', 'h')
}

function SignedIn() {
  useTimezoneSync()
  useLiveUpdates()
  useUpdateWatcher()
  const { data: home } = useHome()
  const { data: labels } = useLabels()
  const navigate = useNavigate()
  const path = useRouterState({ select: (s) => s.location.pathname })
  const label = useRouterState({ select: (s) => (s.location.search as { label?: string }).label })
  const [capturing, setCapturing] = useState(takeShareOpen)
  const connection = useConnection()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [prefsOpen, setPrefsOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [labelsOpen, setLabelsOpen] = useState(false)
  const [peopleOpen, setPeopleOpen] = useState(false)

  const urgentElsewhere = path !== '/' && urgentWaiting(home?.feed)
  const missed = home?.agents.filter((a) => a.quiet).length ?? 0
  // Entry, Search and Labels belong to no section, so no tab is selected there.
  const section =
    path === '/' ? '/' : path.startsWith('/days') ? '/days' : path === '/context' ? '/context' : path === '/agents' ? '/agents' : path === '/attention' ? '/attention' : null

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

  const navItems = [
    { to: '/' as const, label: 'Today', dot: urgentElsewhere, icon: <Desk size={15} /> },
    { to: '/days' as const, label: 'Days', dot: false, icon: <Calendar size={15} /> },
    { to: '/context' as const, label: 'Context', dot: false, icon: <CompassIcon size={15} /> },
    { to: '/agents' as const, label: 'Agents', dot: false, icon: <AgentsIcon size={15} /> },
    { to: '/attention' as const, label: 'Attention', dot: false, icon: <AttentionIcon size={15} /> },
  ]

  // A tab clicked with the mouse would keep focus and swallow the arrow keys the page
  // uses (days, the score), so a pointer navigation hands focus back to the page.
  const pointed = useRef(false)
  useEffect(() => {
    const el = document.activeElement
    if (pointed.current && el instanceof HTMLElement && el.closest('.lg-mast-tabs')) el.blur()
    pointed.current = false
  }, [path])

  const keyHints = useSectionKeys(navItems.map((t) => () => navigate({ to: t.to, search: t.to === '/agents' || t.to === '/context' || t.to === '/attention' ? {} : { label } })))

  const activeTab = navItems.findIndex((t) =>
    t.to === '/' ? path === '/' : path === t.to || path.startsWith(`${t.to}/`),
  )

  // Today, Days, Entry Detail, Agents, Context, Labels and Search sit on the framed sheet.
  const onSheet =
    path === '/' ||
    path.startsWith('/days') ||
    path.startsWith('/entries/') ||
    path === '/agents' ||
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
        <header className="lg-masthead" data-key-hints={keyHints || undefined}>
          <Link to="/" className="lg-wordmark">
            Sidenote
          </Link>

          {/* Manual activation: arrow keys belong to the page (days, the score), so a tab
              left focused by a click never navigates on its own. */}
          <Tabs value={section} activation="manual">
            <TabsList aria-label="Sections" className="lg-mast-tabs" onPointerDown={() => (pointed.current = true)}>
              {navItems.map((t, i) => (
                <TabsTab
                  key={t.to}
                  value={t.to}
                  className="lg-mast-tab"
                  render={<Link to={t.to} search={t.to === '/agents' || t.to === '/context' || t.to === '/attention' ? {} : { label }} />}
                >
                  {t.icon}
                  <kbd className="lg-kbd lg-mast-key" aria-hidden="true">
                    {MOD}
                    {i + 1}
                  </kbd>
                  <span>{t.label}</span>
                  {t.dot && <span className="urgent-dot lg-mast-dot" aria-label="Something urgent is waiting" />}
                </TabsTab>
              ))}
              <TabsIndicator className="lg-mast-indicator" />
            </TabsList>
          </Tabs>

          <div className="lg-mast-tools">
            {labels && labels.length > 0 && (
              <Popover open={labelsOpen} onOpenChange={setLabelsOpen}>
                <PopoverTrigger
                  className="lg-mast-tool"
                  data-on={label ? '' : undefined}
                  aria-label={label ? `Label filter: #${label}` : 'Label filter: all labels'}
                  title={label ? `#${label}` : undefined}
                >
                  <Hash size={13} />
                  <span className="lg-mast-tool-text">{label ?? 'All labels'}</span>
                  <Chevron open={labelsOpen} />
                </PopoverTrigger>
                <PopoverContent side="bottom" align="end" sideOffset={6} className="lg-mast-pop">
                  <PopoverTitle className="lg-mast-pop-title">
                    <Eyebrow tone="secondary">Labels</Eyebrow>
                    <Link to="/labels" className="lg-mast-pop-link" onClick={() => setLabelsOpen(false)}>
                      Manage
                    </Link>
                  </PopoverTitle>
                  <SegmentedControl
                    orientation="vertical"
                    aria-label="Filter by label"
                    className="lg-rail-seg"
                    value={label ?? '__all__'}
                    onValueChange={(val) => {
                      const next = val === '__all__' || !val ? undefined : val
                      setLabelsOpen(false)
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
                    {labels.map((l) => (
                      <SegmentedControlItem key={l.id} value={l.name} className="lg-rail-chip" title={`#${l.name}`}>
                        <Hash size={12} />
                        <span className="lg-rail-chip-text">{l.name}</span>
                        <span className="lg-mast-count">{count.format(l.count)}</span>
                      </SegmentedControlItem>
                    ))}
                  </SegmentedControl>
                </PopoverContent>
              </Popover>
            )}

            {home && home.agents.length > 0 && (
              <Popover open={peopleOpen} onOpenChange={setPeopleOpen}>
                <PopoverTrigger
                  className="lg-mast-tool"
                  aria-label={`Correspondents${missed ? `, ${missed} missed a run` : ''}`}
                >
                  <span className="lg-mast-stack" aria-hidden="true">
                    {home.agents.slice(0, 4).map((a) => (
                      <span key={a.id} className="dot" style={{ background: a.color }} />
                    ))}
                  </span>
                  {missed > 0 ? <span className="lg-mast-missed">{missed} missed</span> : <span className="lg-mast-tool-word">Correspondents</span>}
                </PopoverTrigger>
                <PopoverContent side="bottom" align="end" sideOffset={6} className="lg-mast-pop">
                  <PopoverTitle className="lg-mast-pop-title">
                    <Eyebrow tone="secondary">Correspondents</Eyebrow>
                    <Link to="/agents" className="lg-mast-pop-link" onClick={() => setPeopleOpen(false)}>
                      All
                    </Link>
                  </PopoverTitle>
                  <ul className="lg-rail-list">
                    {home.agents.map((a) => (
                      <li key={a.id}>
                        <Link
                          to="/search"
                          search={{ author: a.name }}
                          className="lg-agent"
                          title={a.name}
                          onClick={() => setPeopleOpen(false)}
                        >
                          <span className="dot" style={{ background: a.color }} aria-hidden="true" />
                          <span className="lg-agent-name">{a.name}</span>
                          <span className="lg-agent-meta" data-quiet={a.quiet || undefined}>
                            {a.quiet ? 'missed' : compactAgo(a.last_seen_at)}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </PopoverContent>
              </Popover>
            )}

            <BaseButton className="lg-mast-tool lg-mast-search" aria-label="Jump or search archive" onClick={() => setPaletteOpen(true)}>
              <Search size={13} />
              <span className="lg-mast-tool-word">Archive</span>
              <kbd className="lg-kbd lg-mast-tool-word">⌘K</kbd>
            </BaseButton>
            <Button variant="quiet" iconOnly aria-label="Open preferences" title="Preferences" onClick={() => setPrefsOpen(true)}>
              <Sliders size={15} />
            </Button>
          </div>
        </header>

        <header className="mobile-bar">
          <Link to="/" className="wordmark">
            Sidenote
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
          <div className="lg-canvas" data-sheet={onSheet || undefined}>
            <ErrorBoundary resetKey={path}>
              <Outlet />
            </ErrorBoundary>
          </div>
        </div>

        <div className="tabbar-wrap">
          <nav className="tabbar" aria-label="Sections">
            <span
              className="tabbar-ind"
              aria-hidden="true"
              data-hidden={activeTab < 0 || undefined}
              style={{ '--tab-i': Math.max(activeTab, 0) } as CSSProperties}
            />
            {navItems.map((t) => (
              <Link
                key={t.to}
                to={t.to}
                search={t.to === '/agents' || t.to === '/context' || t.to === '/attention' ? {} : { label }}
                className="tabbar-item"
                activeOptions={{ exact: t.to === '/', includeSearch: false }}
              >
                {t.icon}
                <span>{t.label}</span>
                {t.dot && <span className="urgent-dot" aria-label="Something urgent is waiting" />}
              </Link>
            ))}
          </nav>
          <BaseButton
            className="tabbar-add"
            aria-label="Write something down"
            onClick={() => setCapturing(true)}
          >
            <Plus size={22} />
          </BaseButton>
        </div>

        <Dialog open={capturing} onOpenChange={setCapturing} presentation="sheet">
          <DialogBackdrop className="ui-dialog-backdrop" />
          <DialogContent className="mobile-capture-sheet" initialFocus=".mobile-capture-sheet textarea">
            <div className="sheet-handle" aria-hidden="true" />
            <div className="mobile-capture-head">
              <DialogTitle className="mobile-capture-title">Write something down</DialogTitle>
              <DialogClose render={<Button variant="quiet" iconOnly />} aria-label="Close capture">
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

        <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />

        <UrgentModal />
      </div>
    </ShellContext.Provider>
  )
}
