// This tab's id. Sent with every write as `X-Sidenote-Client`; the live stream echoes it on
// the change the write causes, so the tab that made a change (and already showed it in
// place) doesn't refetch it.

export const clientId: string =
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
