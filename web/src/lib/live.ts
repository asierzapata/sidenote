// Live updates: listens to /api/v1/live and refetches what another tab, device, agent or the
// scheduler changed, so the page is current without waiting for focus.
//
// EventSource can't send the Authorization header, so this reads the stream with fetch and
// keeps the owner key out of URLs and logs. The stream says only what changed (topics, and
// an entry id); the data comes from the usual queries.

import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'

import { forgetKey, ownerKey } from './auth'
import { clientId } from './client'
import { readBreakMode } from './breakMode'
import { setStreamUp } from './offline'
import { keys } from './queries'
import { checkForUpdate } from './update'

type Topic = 'entries' | 'agents' | 'context' | 'labels' | 'settings' | 'destinations' | 'activity'

interface Change {
  topics: Topic[]
  entry?: number
  origin?: string
}

let connected = false

/** Whether the stream is open. While it is, focus doesn't need to refetch. */
export const isLive = () => connected

function setConnected(next: boolean) {
  connected = next
  document.documentElement.dataset.live = next ? 'on' : 'off'
  setStreamUp(next)
}

/** The server pings every 20 s; this long without a byte means the connection is dead
 * (a phone that slept, a network change) even if the socket hasn't said so. */
const SILENCE_MS = 45_000
const MAX_BACKOFF_MS = 30_000

/** Refetches what a change touched. Only queries on screen refetch now; the rest are
 * marked stale and refetch when next shown. */
export function applyChange(client: QueryClient, change: Change) {
  const invalidate = (queryKey: readonly unknown[]) => client.invalidateQueries({ queryKey })
  for (const topic of change.topics) {
    switch (topic) {
      case 'entries':
        // Home also carries the urgent modal, the red dot and the agents' last-seen times.
        invalidate(keys.home)
        invalidate(['entry'])
        invalidate(['history'])
        invalidate(keys.days)
        invalidate(keys.months)
        invalidate(['search'])
        invalidate(keys.labels)
        invalidate(keys.agents)
        break
      case 'agents':
        invalidate(keys.agents)
        invalidate(keys.home)
        invalidate(keys.context)
        break
      case 'context':
        invalidate(keys.context)
        break
      case 'labels':
      case 'settings':
        // Renames and timezones change how everything reads.
        client.invalidateQueries()
        break
      case 'activity':
        // Only today moves; the weeks before are read once per day.
        client.invalidateQueries({ queryKey: [...keys.attention, 'today'] })
        client.invalidateQueries({ queryKey: [...keys.attention, 'threads'] })
        break
      case 'destinations':
        invalidate(keys.destinations)
        break
    }
  }
}

/** Splits an SSE byte stream into events. */
function parse(block: string): { event: string; data: string } | null {
  let event = 'message'
  const data: string[] = []
  for (const line of block.split('\n')) {
    if (!line || line.startsWith(':')) continue
    const at = line.indexOf(':')
    const field = at === -1 ? line : line.slice(0, at)
    const value = at === -1 ? '' : line.slice(at + 1).replace(/^ /, '')
    if (field === 'event') event = value
    else if (field === 'data') data.push(value)
  }
  return data.length || event !== 'message' ? { event, data: data.join('\n') } : null
}

/** Opens the stream for as long as the app is signed in, and reopens it when it drops. */
export function useLiveUpdates() {
  const client = useQueryClient()

  useEffect(() => {
    if (readBreakMode()) return
    let stopped = false
    let controller: AbortController | null = null
    let retry: ReturnType<typeof setTimeout> | undefined
    let watchdog: ReturnType<typeof setTimeout> | undefined
    let backoff = 1_000
    let lastByte = Date.now()

    const schedule = (ms: number) => {
      clearTimeout(retry)
      retry = setTimeout(connect, ms)
    }

    const drop = () => {
      controller?.abort()
      controller = null
      clearTimeout(watchdog)
      setConnected(false)
    }

    const feed = () => {
      lastByte = Date.now()
      clearTimeout(watchdog)
      watchdog = setTimeout(() => {
        drop()
        schedule(0)
      }, SILENCE_MS)
    }

    async function connect() {
      if (stopped) return
      drop()
      const key = ownerKey()
      if (!key) return
      const mine = new AbortController()
      controller = mine
      // Anything fetched before this moment may have missed a change; anything after is
      // covered by the stream.
      const openedAt = Date.now()
      try {
        const res = await fetch('/api/v1/live', {
          headers: { Authorization: `Bearer ${key}`, Accept: 'text/event-stream' },
          signal: mine.signal,
          cache: 'no-store',
        })
        if (res.status === 401) {
          forgetKey()
          return
        }
        if (!res.ok || !res.body) throw new Error(`live: ${res.status}`)
        feed()
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
        let buffer = ''
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          feed()
          buffer += value.replace(/\r\n?/g, '\n')
          let end: number
          while ((end = buffer.indexOf('\n\n')) !== -1) {
            const message = parse(buffer.slice(0, end))
            buffer = buffer.slice(end + 2)
            if (!message) continue
            if (message.event === 'ready') {
              setConnected(true)
              backoff = 1_000
              // A reconnect often means the server restarted, maybe with a new build.
              checkForUpdate(true)
              client.invalidateQueries({ predicate: (q) => q.state.dataUpdatedAt < openedAt })
            } else if (message.event === 'resync') {
              client.invalidateQueries()
            } else if (message.event === 'change') {
              const change = JSON.parse(message.data) as Change
              if (change.origin !== clientId) applyChange(client, change)
            }
          }
        }
        throw new Error('live: stream ended')
      } catch {
        if (controller !== mine || stopped) return // replaced or stopped on purpose
        setConnected(false)
        clearTimeout(watchdog)
        schedule(backoff)
        backoff = Math.min(backoff * 2, MAX_BACKOFF_MS)
      }
    }

    // Coming back to a tab or a network: reconnect now if the stream may have died meanwhile.
    const wake = () => {
      if (document.visibilityState !== 'visible') return
      if (!connected || Date.now() - lastByte > 25_000) {
        backoff = 1_000
        schedule(0)
      }
    }
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('online', wake)
    connect()

    return () => {
      stopped = true
      clearTimeout(retry)
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('online', wake)
      drop()
    }
  }, [client])
}
