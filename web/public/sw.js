// Sidenote service worker: keeps the app shell and the latest Today so the installed app opens
// on a weak or missing connection, displays urgent web push notifications and opens the entry
// on tap.
//
// The build step (web/vite.config.ts) fills in BUILD and PRECACHE, so every build ships a
// different sw.js. The browser sees the change, installs the new worker, which saves the new
// shell under its own cache name, and activation deletes the old one. The shell is therefore
// always one consistent build: index.html and the hashed assets it names.

const BUILD = '__BUILD__'
const PRECACHE = ['__PRECACHE__']
const SHELL = `sidenote-shell-${BUILD}`
const DATA = 'sidenote-data'
const ENABLED = !BUILD.startsWith('__') // false under the Vite dev server
const HOME_WAIT_MS = 4000
const STATIC = /\.(?:js|css|svg|png|ico|woff2?|webmanifest)$/

async function precache() {
  const cache = await caches.open(SHELL)
  const res = await fetch('/', { cache: 'reload' })
  if (!res.ok) throw new Error(`shell: ${res.status}`)
  await cache.put('/', res)
  await Promise.all(
    PRECACHE.filter((p) => p.startsWith('/')).map((p) =>
      cache.add(new Request(p, { cache: 'reload' })).catch(() => {}),
    ),
  )
}

self.addEventListener('install', (event) => {
  event.waitUntil(ENABLED ? precache().then(() => self.skipWaiting()) : self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith('sidenote-shell-') && name !== SHELL) await caches.delete(name)
      }
      await self.clients.claim()
    })(),
  )
})

async function shell() {
  const cached = await caches.match('/', { cacheName: SHELL })
  return cached || fetch('/')
}

async function asset(request, immutable) {
  const cache = await caches.open(SHELL)
  const cached = await cache.match(request)
  if (cached && immutable) return cached
  const refresh = fetch(request).then((res) => {
    if (res.ok) cache.put(request, res.clone())
    return res
  })
  if (!cached) return refresh
  refresh.catch(() => {})
  return cached
}

// Today: the network when it answers, the last copy when it doesn't answer in time.
async function home(event) {
  const cache = await caches.open(DATA)
  const key = event.request.url
  const network = fetch(event.request).then((res) => {
    if (res.ok) cache.put(key, res.clone())
    return res
  })
  event.waitUntil(network.catch(() => {}))
  const cached = await cache.match(key)
  if (!cached) return network
  return Promise.race([
    network.catch(() => cached),
    new Promise((resolve) => setTimeout(() => resolve(cached), HOME_WAIT_MS)),
  ])
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (!ENABLED || request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  const path = url.pathname
  if (path === '/api/v1/home') return event.respondWith(home(event))
  if (/^\/(?:api|oauth|mcp|\.well-known)(?:\/|$)/.test(path) || path === '/sw.js' || path === '/version.json') return
  if (request.mode === 'navigate') return event.respondWith(shell())
  if (path.startsWith('/assets/')) return event.respondWith(asset(request, true))
  if (STATIC.test(path)) return event.respondWith(asset(request, false))
})

self.addEventListener('push', (event) => {
  let data = { title: 'Sidenote', body: 'Something urgent needs you.', url: '/' }
  if (event.data) {
    try {
      const parsed = event.data.json()
      data = {
        title: parsed.title || data.title,
        body: parsed.body || data.body,
        url: parsed.url || data.url,
        tag: parsed.entry_id ? `sidenote-${parsed.entry_id}` : 'sidenote-urgent',
      }
    } catch {
      data.body = event.data.text() || data.body
    }
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      tag: data.tag || 'sidenote-urgent',
      icon: '/icon.svg',
      data: { url: data.url },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL(event.notification.data?.url || '/', self.location.origin).href
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          client.focus()
          if ('navigate' in client) return client.navigate(target)
          return client
        }
      }
      return self.clients.openWindow(target)
    }),
  )
})
