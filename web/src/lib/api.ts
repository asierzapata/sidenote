// The one way the web app talks to the server. Types mirror src/store.rs and src/api.rs.

import { activeSpace, forgetSpace } from './spaces'

export type ItemType = 'brief' | 'report' | 'todo' | 'question'
export type Status = 'new' | 'read' | 'done'

export interface Item {
  id: number
  title: string
  body: string
  type: ItemType
  source: string
  date: string
  status: Status
  needs_action: boolean
  link: string | null
  created_at: string
  updated_at: string
}

export interface Note {
  id: number
  body: string
  body_html: string
  item_id: number | null
  created_at: string
}

export interface ItemDetail extends Item {
  body_html: string
  notes?: Note[]
}

export interface Task {
  id: number
  title: string
  item_id: number | null
  created_at: string
}

export interface Today {
  needs_action: Item[]
  new_by_source: { source: string; items: Item[] }[]
  open_tasks: Task[]
}

export interface SpaceInfo {
  name: string
  role: 'owner' | 'agent'
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

async function request<T>(method: string, path: string, key: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${key}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, "Can't reach Sidenote. Check your connection.")
  }
  if (!res.ok) {
    const payload = (await res.json().catch(() => null)) as { error?: { message?: string } } | null
    throw new ApiError(res.status, payload?.error?.message ?? res.statusText)
  }
  return (await res.json()) as T
}

/** Calls the API with the active space's key. A 401 means the key was rekeyed or is
 * gone, so the browser forgets it and the app returns to the key screen. */
export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const space = activeSpace()
  if (!space) throw new ApiError(401, 'No space selected')
  try {
    return await request<T>(method, path, space.key, body)
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) forgetSpace(space.name)
    throw e
  }
}

/** Checks a key before it is saved. */
export function checkKey(key: string) {
  return request<SpaceInfo>('GET', '/space', key)
}
