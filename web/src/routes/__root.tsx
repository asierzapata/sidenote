import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { Link, Outlet, createRootRouteWithContext, redirect, useNavigate, useRouterState } from '@tanstack/react-router'
import { useEffect, useState } from 'react'

import { CaptureLine } from '../components/CaptureLine'
import { Plus, Search } from '../components/Icons'
import { ToastProvider } from '../components/Toast'
import { UrgentModal, urgentWaiting } from '../components/UrgentModal'
import { api, type Me } from '../lib/api'
import { forgetKey, ownerKey, useOwnerKey } from '../lib/auth'
import { useKeys } from '../lib/keyboard'
import { keys, useHome } from '../lib/queries'

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  beforeLoad: ({ location }) => {
    if (!ownerKey() && location.pathname !== '/key') throw redirect({ to: '/key' })
  },
  component: Layout,
})

function Layout() {
  const key = useOwnerKey()
  const navigate = useNavigate()

  // Forgetting the key, or a key that stopped working, returns to the key screen.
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

/** Keeps my timezone on the server in step with the device I'm using, so "today" and
 * "fri" mean what I mean. */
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
  const path = useRouterState({ select: (s) => s.location.pathname })
  // The label filter follows me between Home and Days.
  const label = useRouterState({ select: (s) => (s.location.search as { label?: string }).label })
  const [capturing, setCapturing] = useState(false)
  const urgentElsewhere = path !== '/' && urgentWaiting(data?.feed)

  const navigate = useNavigate()
  useKeys({ '/': () => navigate({ to: '/search' }) })

  const tabs = [
    { to: '/' as const, label: 'Home', dot: urgentElsewhere },
    { to: '/days' as const, label: 'Days', dot: false },
    { to: '/agents' as const, label: 'Agents', dot: false },
  ]

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/" className="wordmark">Sidenote</Link>
          <nav className="tabs" aria-label="Sections">
            {tabs.map((t) => (
              <Link key={t.to} to={t.to} search={t.to === '/agents' ? {} : { label }} className="tab" activeOptions={{ exact: t.to === '/', includeSearch: false }}>
                {t.label}
                {t.dot && <span className="urgent-dot" aria-label="Something urgent is waiting" />}
              </Link>
            ))}
          </nav>
          <Link to="/search" className="ghost topbar-search" aria-label="Search">
            <Search />
            <span className="topbar-search-label">Search</span>
            <kbd className="kbd">/</kbd>
          </Link>
          <button
            type="button"
            className="ghost topbar-signout"
            onClick={() => {
              if (confirm('Sign out of Sidenote in this browser? You will need the owner key to sign in again.')) forgetKey()
            }}
          >
            Sign out
          </button>
        </div>
      </header>

      <Outlet />

      <nav className="tabbar" aria-label="Sections">
        {tabs.map((t) => (
          <Link key={t.to} to={t.to} search={t.to === '/agents' ? {} : { label }} className="tabbar-item" activeOptions={{ exact: t.to === '/', includeSearch: false }}>
            {t.label}
            {t.dot && <span className="urgent-dot" aria-label="Something urgent is waiting" />}
          </Link>
        ))}
        <button type="button" className="tabbar-add" aria-label="Write something down" onClick={() => setCapturing(true)}>
          <Plus size={22} />
        </button>
      </nav>

      {capturing && (
        <>
          <div className="sheet-backdrop" onClick={() => setCapturing(false)} aria-hidden="true" />
          <div className="sheet" role="dialog" aria-label="Write something down" onKeyDown={(e) => e.key === 'Escape' && setCapturing(false)}>
            <CaptureLine autoFocus label={label} onSaved={() => setCapturing(false)} />
          </div>
        </>
      )}

      <UrgentModal />
    </>
  )
}
