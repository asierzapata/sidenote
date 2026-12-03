// Browser Web Push helpers: service worker registration, VAPID key conversion, and
// subscribing or unsubscribing this device against /api/v1/push/*.

import { api, type PushSubscriptionRecord } from './api'

export type PushSupport =
  | { kind: 'ready' }
  | { kind: 'ios-browser' }
  | { kind: 'denied' }
  | { kind: 'unsupported' }

export function pushSupport(): PushSupport {
  if (typeof window === 'undefined') return { kind: 'unsupported' }
  const ua = navigator.userAgent || ''
  const isIos = /iPad|iPhone|iPod/.test(ua)
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  if (isIos && !standalone) return { kind: 'ios-browser' }
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return { kind: 'unsupported' }
  }
  if (Notification.permission === 'denied') return { kind: 'denied' }
  return { kind: 'ready' }
}

function base64UrlToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4)
  const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64)
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

async function ensureWorker(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration('/sw.js')
  if (existing) return existing
  return navigator.serviceWorker.register('/sw.js', { scope: '/' })
}

export async function currentBrowserEndpoint(): Promise<string | null> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null
  const reg = await navigator.serviceWorker.getRegistration('/sw.js')
  if (!reg) return null
  const sub = await reg.pushManager.getSubscription()
  return sub?.endpoint ?? null
}

export async function enablePushOnThisDevice(): Promise<PushSubscriptionRecord> {
  if (Notification.permission === 'default') {
    const result = await Notification.requestPermission()
    if (result !== 'granted') {
      throw new Error('Notifications were not allowed in this browser.')
    }
  } else if (Notification.permission === 'denied') {
    throw new Error('Notifications are blocked for this site in your browser settings.')
  }

  const reg = await ensureWorker()
  await navigator.serviceWorker.ready
  const { public_key } = await api<{ public_key: string }>('GET', '/push/vapid-key')

  let sub = await reg.pushManager.getSubscription()
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: base64UrlToUint8Array(public_key),
    })
  }
  const json = sub.toJSON()
  const p256dh = json.keys?.p256dh
  const auth = json.keys?.auth
  if (!json.endpoint || !p256dh || !auth) {
    throw new Error('Browser returned an incomplete push subscription.')
  }
  return api<PushSubscriptionRecord>('POST', '/push/subscriptions', {
    endpoint: json.endpoint,
    p256dh,
    auth,
    user_agent: deviceLabel(),
  })
}

export async function disablePushOnThisDevice(serverId?: number): Promise<void> {
  if ('serviceWorker' in navigator) {
    const reg = await navigator.serviceWorker.getRegistration('/sw.js')
    const sub = await reg?.pushManager.getSubscription()
    if (sub) await sub.unsubscribe().catch(() => {})
  }
  if (serverId !== undefined) {
    await api<void>('DELETE', `/push/subscriptions/${serverId}`)
  }
}

function deviceLabel(): string {
  const ua = navigator.userAgent || ''
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua)) return 'iPad'
  if (/Macintosh/.test(ua)) {
    if (/Safari/.test(ua) && !/Chrome|Chromium/.test(ua)) return 'Mac Safari'
    if (/Chrome/.test(ua)) return 'Mac Chrome'
    if (/Firefox/.test(ua)) return 'Mac Firefox'
    return 'Mac'
  }
  return ua.slice(0, 80) || 'Browser'
}
