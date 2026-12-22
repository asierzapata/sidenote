// Stylesheets first: tokens.css declares the cascade layer order, and a component's own
// stylesheet (imported through the route tree) must not declare a layer before it.
import '@ui-sdk/core/web.css'
import './styles/tokens.css'
import './styles/base.css'
import './styles/ledger.css'
import './styles/days.css'
import './styles/entry.css'
import './styles/agents.css'
import './styles/context.css'
import './styles/search.css'
import './styles/palette.css'
import './styles/prefs.css'
import './styles/urgent.css'
import './styles/prose.css'
import './styles/attention.css'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createRouter } from '@tanstack/react-router'
import { MotionConfig } from 'motion/react'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { ApiError } from './lib/api'
import { isLive } from './lib/live'
import { registerWorker } from './lib/offline'
import { consumeShare } from './lib/share'
import { initTheme } from './lib/theme'
import { routeTree } from './routeTree.gen'

initTheme()
consumeShare()
registerWorker()

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // Changes arrive over the live stream; coming back to the app refetches only while
      // the stream is down. Never on a timer.
      refetchOnWindowFocus: () => !isLive(),
      retry: (count, error) => !(error instanceof ApiError && error.status < 500 && error.status > 0) && count < 2,
    },
  },
})

const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultPreload: 'intent',
  scrollRestoration: true,
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </MotionConfig>
  </StrictMode>,
)
