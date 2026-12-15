import { useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link, useNavigate, useRouter } from '@tanstack/react-router'
import { Button as BaseButton } from '@ui-sdk/react/button'
import { Button } from '../design-system/primitives/Button/Button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuItemIcon,
  MenuSeparator,
  MenuTrigger,
} from '@ui-sdk/react/menu'
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from '@ui-sdk/react/popover'
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control'
import { Tabs, TabsIndicator, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs'
import { Textarea } from '@ui-sdk/react/textarea'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import {
  Back,
  Calendar,
  Check,
  Chevron,
  CopyIcon,
  ImageIcon,
  LinkIcon,
  ListIcon,
  MailUnreadIcon,
  MoreIcon,
  Pencil,
  TrashIcon,
  UndoIcon,
} from '../design-system/icons/Icons'
import { CiteBubble, useCitation } from '../components/CiteBubble'
import { DuePopover } from '../components/DuePopover'
import { LabelsPopover } from '../components/LabelsPopover'
import { prepareProse, Prose, type TocHeading } from '../components/Prose'
import { SnoozePopover } from '../components/SnoozePopover'
import { useToast } from '../components/Toast'
import { useAttention } from '../lib/actions'
import { api, type Author, type Entry, type EntryDetail, type EntryEvent, type Kind, type Rendered } from '../lib/api'
import { useDraft, usePersisted } from '../lib/drafts'
import { diffHtml, diffWords, type Part } from '../lib/diff'
import {
  askingLabel,
  authorColor,
  authorName,
  changeSummary,
  describe,
  due,
  fieldName,
  formatCount,
  listOf,
  revertable,

  when,
} from '../lib/format'
import { PHONE } from '../lib/breakpoints'
import { hasOpenOverlay, useKeys } from '../lib/keyboard'
import { getNavList, getSavedScroll, saveScroll } from '../lib/nav-list'
import {
  extractLeadingQuote,
  splitLeadingBlockquoteHtml,
  toggleMarkdownCheckbox,
  type ProseQuote,
} from '../lib/quote-match'
import { useCopyReference } from '../lib/reference'
import {
  applyEntry,
  keys,
  undoLast,
  useAddNote,
  useChangesSeen,
  useDelete,
  useEntry,
  useEntryAction,
  useEvent,
  useHistory,
  useNoteAction,
} from '../lib/queries'
import { Eyebrow } from '../design-system/primitives/Eyebrow/Eyebrow'
import { PageHeader, PageHeaderActions, PageHeaderLeading } from '../design-system/patterns/PageHeader/PageHeader'
import { IMAGE_ACCEPT, imageFilesFromDataTransfer, insertMarkdownAtCursor, useImageUpload } from '../lib/uploads'

export const Route = createFileRoute('/entries/$id')({
  validateSearch: (raw: Record<string, unknown>): { deleted?: string } => ({
    deleted: raw.deleted === '1' || raw.deleted === 1 || raw.deleted === true ? '1' : undefined,
  }),
  component: EntryScreen,
})

type ReaderWidth = 'normal' | 'wide'
type ReaderSize = 'sm' | 'md' | 'lg'
type ReaderFont = 'serif' | 'sans'

interface ReaderPrefs {
  width: ReaderWidth
  size: ReaderSize
  font: ReaderFont
}

const READER_KEY = 'sidenote.reader'
const DEFAULT_PREFS: ReaderPrefs = { width: 'normal', size: 'md', font: 'serif' }

function loadReaderPrefs(): ReaderPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(READER_KEY) ?? 'null') as Partial<ReaderPrefs> | null
    if (!raw) return DEFAULT_PREFS
    return {
      width: raw.width === 'wide' ? 'wide' : 'normal',
      size: raw.size === 'sm' || raw.size === 'lg' ? raw.size : 'md',
      font: raw.font === 'sans' ? 'sans' : 'serif',
    }
  } catch {
    return DEFAULT_PREFS
  }
}

function saveReaderPrefs(prefs: ReaderPrefs) {
  try {
    localStorage.setItem(READER_KEY, JSON.stringify(prefs))
  } catch {
    // ignore storage failures in private browsing
  }
}

const KIND_LABEL: Record<Kind, string> = { note: 'Note', task: 'Task', report: 'Report' }

/** My own entries are notes or tasks; a report is something an agent produced. */
const kindsFor = (entry: Entry): Kind[] =>
  entry.author.kind === 'owner' && entry.kind !== 'report' ? ['note', 'task'] : ['note', 'task', 'report']

function stateBadge(entry: EntryDetail): { label: string; level?: 'normal' | 'urgent' | 'done' } | null {
  if (entry.kind === 'task' && entry.done_at) return { label: 'Done', level: 'done' }
  if (entry.asking) {
    return { label: askingLabel(entry), level: entry.attention === 'urgent' ? 'urgent' : 'normal' }
  }
  if (entry.snoozed_until) return { label: `Snoozed until ${when(entry.snoozed_until)}` }
  if (entry.dismissed_at) return { label: 'Dismissed' }
  return null
}

function EntryScreen() {
  const id = Number(Route.useParams().id)
  const { deleted } = Route.useSearch()
  const { data: entry, isPending, error } = useEntry(id, { includeDeleted: deleted === '1' })
  const router = useRouter()
  const navigate = useNavigate()
  const back = () => (window.history.length > 1 ? router.history.back() : navigate({ to: '/' }))

  useKeys({
    Escape: () => {
      if (!hasOpenOverlay()) back()
    },
    u: () => {
      if (!hasOpenOverlay()) back()
    },
  })

  if (isPending) return <main className="lg-loading" aria-busy="true" />
  if (error) {
    return (
      <main className="en-error">
        <p className="quiet">
          {error.message === 'not found' ? "This entry doesn't exist, or it was deleted." : error.message}
        </p>
        <Button render={<Link to="/" />}>Back to Today</Button>
      </main>
    )
  }

  return <DossierReader key={entry.id} entry={entry} onBack={back} />
}

function DossierReader({ entry, onBack }: { entry: EntryDetail; onBack: () => void }) {
  const attention = useAttention()
  const action = useEntryAction()
  const remove = useDelete()
  const addNote = useAddNote(entry.id)
  // Only the note just saved animates in; the ones already there render settled.
  const [newNoteId, setNewNoteId] = useState<number | null>(null)
  const { data: events = [] } = useHistory(entry.id)
  const client = useQueryClient()
  const toast = useToast()
  const copyReference = useCopyReference()
  const navigate = useNavigate()

  const changesSeen = useChangesSeen(entry.id)
  const unseen = entry.unseen_changes
  const unseenIds = useMemo(() => new Set(unseen?.events ?? []), [unseen])
  const unseenEvents = events.filter((e) => unseenIds.has(e.id))

  // Capture the version the reader opened so live SSE edits don't swap text mid-read.
  const [snapshot, setSnapshot] = useState(() => ({
    title: entry.title,
    body: entry.body,
    body_html: entry.body_html,
    updated_at: entry.updated_at,
  }))
  const selfEditRef = useRef(false)
  const hasExternalUpdate =
    entry.updated_at !== snapshot.updated_at && (entry.body !== snapshot.body || entry.title !== snapshot.title)

  useEffect(() => {
    if (entry.updated_at === snapshot.updated_at) return
    if (selfEditRef.current || (entry.body === snapshot.body && entry.title === snapshot.title)) {
      selfEditRef.current = false
      setSnapshot({
        title: entry.title,
        body: entry.body,
        body_html: entry.body_html,
        updated_at: entry.updated_at,
      })
    }
  }, [entry.updated_at, entry.body, entry.body_html, entry.title, snapshot.updated_at, snapshot.body, snapshot.title])

  const liveUpdate = hasExternalUpdate && !selfEditRef.current

  // Which changes the body shows: none, a live SSE update, unseen edits, or one event of history.
  const [viewing, setViewing] = useState<'live' | 'unseen' | number | null>(null)
  const { data: viewedEvent } = useEvent(typeof viewing === 'number' ? viewing : null)
  const [hunk, setHunk] = useState(0)

  const shown = useMemo(() => {
    if (viewing === 'live' && liveUpdate) {
      const body = diffHtml(snapshot.body_html, entry.body_html)
      const title = snapshot.title !== entry.title ? diffWords(snapshot.title, entry.title) : null
      return { html: body.html, hunks: body.hunks, title }
    }
    if (viewing === 'unseen' && unseen) {
      const body = unseen.before_body_html !== null ? diffHtml(unseen.before_body_html, entry.body_html) : null
      const title = typeof unseen.before.title === 'string' ? diffWords(unseen.before.title, entry.title) : null
      return { html: body?.html ?? entry.body_html, hunks: body?.hunks ?? 0, title }
    }
    if (typeof viewing === 'number' && viewedEvent) {
      const before = viewedEvent.before ?? {}
      const after = viewedEvent.after ?? {}
      const body =
        viewedEvent.before_body_html !== null && viewedEvent.after_body_html !== null
          ? diffHtml(viewedEvent.before_body_html, viewedEvent.after_body_html)
          : null
      const title =
        typeof before.title === 'string' && typeof after.title === 'string' ? diffWords(before.title, after.title) : null
      return { html: body?.html ?? entry.body_html, hunks: body?.hunks ?? 0, title }
    }
    if (liveUpdate) {
      return { html: snapshot.body_html, hunks: 0, title: null }
    }
    return { html: entry.body_html, hunks: 0, title: null }
  }, [viewing, liveUpdate, snapshot.body_html, snapshot.title, unseen, viewedEvent, entry.body_html, entry.title])

  const displayTitle = liveUpdate && viewing === null ? snapshot.title : entry.title
  const displayBody = liveUpdate && viewing === null ? snapshot.body : entry.body

  const { html: preparedHtml, headings } = useMemo(() => prepareProse(shown.html), [shown.html])
  const hasToc = headings.length >= 2
  const [prefs, setPrefs] = useState<ReaderPrefs>(loadReaderPrefs)
  const [sideTab, setSideTab] = useState<'outline' | 'margin' | 'history'>(() =>
    hasToc && entry.notes.length === 0 ? 'outline' : 'margin',
  )
  const [instantTab, setInstantTab] = useState(false)
  const [mobileView, setMobileView] = useState<'brief' | 'margin' | 'history'>('brief')
  const [snoozeOpen, setSnoozeOpen] = useState(false)
  const [labelsOpen, setLabelsOpen] = useState(false)
  const [tocPopoverOpen, setTocPopoverOpen] = useState(false)
  const [activeHeading, setActiveHeading] = useState<string | null>(() => headings[0]?.id ?? null)
  const [draft, setDraft] = useDraft(`note-new.${entry.id}`)
  const [editing, setEditing] = usePersisted<{ title: string; body: string } | null>(
    `entry-edit.${entry.id}`,
    null,
    (v) => v === null,
  )
  const [progress, setProgress] = useState(0)
  const [showProgress, setShowProgress] = useState(false)
  const [selectionQuote, setSelectionQuote] = useState<{ text: string; top: number; left: number } | null>(null)
  const [matchedQuoteIds, setMatchedQuoteIds] = useState<Set<number>>(() => new Set())

  const navList = useMemo(() => getNavList(), [entry.id])
  const navIdx = navList ? navList.ids.indexOf(entry.id) : -1
  const prevId = navIdx > 0 ? navList!.ids[navIdx - 1]! : null
  const nextId = navIdx >= 0 && navIdx < navList!.ids.length - 1 ? navList!.ids[navIdx + 1]! : null
  const goToEntry = (targetId: number) => navigate({ to: '/entries/$id', params: { id: String(targetId) } })

  const proseQuotes = useMemo<ProseQuote[]>(
    () =>
      entry.notes
        .map((n) => {
          const text = extractLeadingQuote(n.body)
          return text ? { noteId: n.id, text } : null
        })
        .filter((q): q is ProseQuote => q !== null),
    [entry.notes],
  )

  // Content an agent rewrites on every keyed post would be lost, so it stays read-only.
  const editable = !entry.key && !entry.deleted_at
  const rewriter = entry.key ? (entry.author.kind === 'agent' ? entry.author.name : 'Its agent') : null
  const flagged = entry.owner_attention !== 'none'

  function edit(patch: Record<string, unknown>, message: string, undo: Record<string, unknown>, refetch = false) {
    if ('body' in patch || 'title' in patch) selfEditRef.current = true
    action.mutate(
      { kind: 'patch', id: entry.id, patch },
      {
        onSuccess: () => {
          if (refetch) client.invalidateQueries({ queryKey: keys.entry(entry.id) })
          toast({
            message,
            undo: () => {
              if ('body' in undo || 'title' in undo) selfEditRef.current = true
              action.mutate(
                { kind: 'patch', id: entry.id, patch: undo },
                { onSuccess: () => refetch && client.invalidateQueries({ queryKey: keys.entry(entry.id) }) },
              )
            },
          })
        },
        onError: (e) => {
          selfEditRef.current = false
          toast({ message: e.message })
        },
      },
    )
  }

  const setDue = (day: string | null) => attention.setDue(entry, day)
  const setLabels = (labels: string[]) => edit({ labels }, 'Labels updated', { labels: entry.labels })
  const setKind = (kind: Kind) => {
    if (kind !== entry.kind) edit({ kind }, `Now a ${kind}`, { kind: entry.kind })
  }
  const toggleFlag = () =>
    edit(
      { attention: flagged ? 'none' : 'normal' },
      flagged ? 'Flag removed' : 'Flagged: needs you',
      { attention: entry.owner_attention },
    )

  function startEditing() {
    if (!editable) return
    setMobileView('brief')
    setEditing({ title: entry.title, body: entry.body })
  }

  function saveEditing() {
    if (!editing) return
    const title = editing.title.trim()
    if (!title) return toast({ message: 'A title is needed' })
    const patch: Record<string, unknown> = {}
    const undo: Record<string, unknown> = {}
    if (title !== entry.title) Object.assign(patch, { title }) && Object.assign(undo, { title: entry.title })
    if (editing.body !== entry.body) Object.assign(patch, { body: editing.body }) && Object.assign(undo, { body: entry.body })
    setEditing(null)
    if (Object.keys(patch).length) edit(patch, 'Saved', undo, true)
  }

  const mainRef = useRef<HTMLElement>(null)
  const bodyWrapRef = useRef<HTMLDivElement>(null)
  const cite = useCitation(bodyWrapRef, entry, viewing === null && editing === null)
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const editBodyRef = useRef<HTMLTextAreaElement>(null)
  const editFileInputRef = useRef<HTMLInputElement>(null)
  const noteFileInputRef = useRef<HTMLInputElement>(null)
  const editUpload = useImageUpload()
  const noteUpload = useImageUpload()
  const [editDragging, setEditDragging] = useState(false)
  const [noteDragging, setNoteDragging] = useState(false)
  const draftRef = useRef(draft)
  draftRef.current = draft
  const editingRef = useRef(editing)
  editingRef.current = editing

  function insertIntoBody(markdown: string) {
    const cur = editingRef.current
    if (!cur) return
    const { next, caret } = insertMarkdownAtCursor(editBodyRef.current, cur.body, markdown)
    const updated = { ...cur, body: next }
    editingRef.current = updated
    setEditing(updated)
    window.requestAnimationFrame(() => {
      const ta = editBodyRef.current
      if (!ta) return
      ta.focus()
      ta.setSelectionRange(caret, caret)
    })
  }

  function insertIntoNote(markdown: string) {
    const { next, caret } = insertMarkdownAtCursor(noteRef.current, draftRef.current, markdown)
    draftRef.current = next
    setDraft(next)
    window.requestAnimationFrame(() => {
      const ta = noteRef.current
      if (!ta) return
      ta.focus()
      ta.setSelectionRange(caret, caret)
    })
  }

  function handleRestore() {
    action.mutate(
      { kind: 'restore', id: entry.id },
      {
        onSuccess: () => {
          client.invalidateQueries({ queryKey: keys.entry(entry.id) })
          client.invalidateQueries({ queryKey: keys.home })
          client.invalidateQueries({ queryKey: ['search'] })
          navigate({ to: '/entries/$id', params: { id: String(entry.id) }, search: {}, replace: true })
          toast({ message: 'Restored' })
        },
        onError: (e) => toast({ message: e.message }),
      },
    )
  }

  // Read on open, and again when an agent edits it while it's open (the next refetch shows
  // it). Only once per opening: "Mark unread" here must stick until I come back to it.
  const readOnOpen = useRef<number | null>(null)
  useEffect(() => {
    const opening = readOnOpen.current !== entry.id
    readOnOpen.current = entry.id
    const unread = (opening && !entry.read_at) || entry.edited_since_read
    if (!entry.deleted_at && unread && !action.isPending) action.mutate({ kind: 'read', id: entry.id })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.id, entry.edited_since_read, entry.deleted_at])

  // Unseen changes that go away (seen elsewhere, or reverted) take their view with them.
  useEffect(() => {
    if (viewing === 'unseen' && !unseen) setViewing(null)
  }, [viewing, unseen])

  function jumpToChange(index: number) {
    const els = mainRef.current?.querySelectorAll<HTMLElement>('[data-hunk]')
    if (!els?.length) return
    const next = (index + els.length) % els.length
    setHunk(next)
    els.forEach((el) => el.removeAttribute('data-current'))
    const target = mainRef.current?.querySelector<HTMLElement>(`[data-hunk="${next}"]`)
    if (!target) return
    target.setAttribute('data-current', '')
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
  }

  // Opening a view of changes lands on the first one.
  useEffect(() => {
    if (viewing === null || !shown.hunks) return
    window.requestAnimationFrame(() => jumpToChange(0))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewing, shown.hunks, preparedHtml])

  function showChanges(which: 'live' | 'unseen' | number | null) {
    setHunk(0)
    setViewing(which)
    if (which !== null) setMobileView('brief')
  }

  function loadLatest(andMarkSeen = false) {
    setSnapshot({
      title: entry.title,
      body: entry.body,
      body_html: entry.body_html,
      updated_at: entry.updated_at,
    })
    setViewing((v) => (v === 'live' ? null : v))
    if (andMarkSeen && unseen) markSeen()
  }

  function handleToggleCheckbox(index: number) {
    if (!editable || viewing !== null || liveUpdate) return
    const nextBody = toggleMarkdownCheckbox(entry.body, index)
    if (nextBody === null || nextBody === entry.body) return
    edit({ body: nextBody }, 'Checklist updated', { body: entry.body }, true)
  }

  function copyLink() {
    const url = `${window.location.origin}/entries/${entry.id}`
    navigator.clipboard
      ?.writeText(url)
      .then(() => toast({ message: 'Link copied' }))
      .catch(() => toast({ message: 'Could not copy link' }))
  }

  function copyMarkdown() {
    const md = entry.body.trim() ? `# ${entry.title}\n\n${entry.body}` : `# ${entry.title}`
    navigator.clipboard
      ?.writeText(md)
      .then(() => toast({ message: 'Copied as markdown' }))
      .catch(() => toast({ message: 'Could not copy markdown' }))
  }

  function quoteSelection(rawText: string) {
    const lines = rawText
      .trim()
      .split(/\r?\n/)
      .map((line) => `> ${line.trim()}`)
    const block = `${lines.join('\n')}\n\n`
    const nextDraft = draft.trim() ? `${draft.trimEnd()}\n\n${block}` : block
    setDraft(nextDraft)
    setSelectionQuote(null)
    window.getSelection()?.removeAllRanges()
    setInstantTab(true)
    setSideTab('margin')
    setMobileView('margin')
    window.requestAnimationFrame(() => {
      const ta = noteRef.current
      if (!ta) return
      ta.focus()
      ta.setSelectionRange(nextDraft.length, nextDraft.length)
    })
  }

  function jumpToQuote(noteId: number) {
    setMobileView('brief')
    window.requestAnimationFrame(() => {
      const marks = mainRef.current?.querySelectorAll<HTMLElement>(`mark.prose-quote-mark[data-quote-note="${noteId}"]`)
      if (!marks?.length) return
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      marks[0]!.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
      marks.forEach((m) => {
        m.removeAttribute('data-flash')
        void m.offsetWidth
        m.setAttribute('data-flash', '')
      })
      window.setTimeout(() => {
        marks.forEach((m) => m.removeAttribute('data-flash'))
      }, 1000)
    })
  }

  function markSeen() {
    changesSeen.mutate(undefined, {
      onSuccess: () => setViewing((v) => (v === 'unseen' ? null : v)),
      onError: (e) => toast({ message: e.message }),
    })
  }

  function revertEvent(ev: EntryEvent) {
    selfEditRef.current = true
    action.mutate(
      { kind: 'revert', id: entry.id, eventId: ev.id },
      {
        onSuccess: () => {
          client.invalidateQueries({ queryKey: keys.entry(entry.id) })
          toast({
            message: 'Reverted',
            undo: () => {
              selfEditRef.current = true
              undoLast(client, entry.id, 'reverted')
                .then(() => client.invalidateQueries({ queryKey: keys.entry(entry.id) }))
                .catch((err: Error) => {
                  selfEditRef.current = false
                  toast({ message: err.message })
                })
            },
          })
        },
        onError: (err) => {
          selfEditRef.current = false
          toast({ message: err.message })
        },
      },
    )
  }

  // Restore saved reading position (or URL hash anchor) when opening an entry.
  useLayoutEffect(() => {
    const el = mainRef.current
    if (!el) return
    const hash = window.location.hash.slice(1)
    if (hash) {
      const target = el.querySelector<HTMLElement>(`#${CSS.escape(hash)}`)
      if (target) {
        target.scrollIntoView({ block: 'start' })
        return
      }
    }
    const saved = getSavedScroll(entry.id)
    el.scrollTo({ top: saved ?? 0 })
  }, [entry.id])

  // Persist scroll position (debounced) and update the hairline reading progress bar.
  useEffect(() => {
    const el = mainRef.current
    if (!el) return
    let saveTimer: number | null = null
    let frame = 0

    const updateProgress = () => {
      const max = el.scrollHeight - el.clientHeight
      const long = el.scrollHeight > el.clientHeight * 2 && max > 0
      setShowProgress(long)
      setProgress(long ? Math.min(1, Math.max(0, el.scrollTop / max)) : 0)
    }

    const onScroll = () => {
      if (saveTimer !== null) window.clearTimeout(saveTimer)
      saveTimer = window.setTimeout(() => saveScroll(entry.id, el.scrollTop), 150)
      if (!frame) {
        frame = requestAnimationFrame(() => {
          frame = 0
          updateProgress()
        })
      }
    }

    updateProgress()
    const ro = new ResizeObserver(updateProgress)
    ro.observe(el)
    if (el.firstElementChild) ro.observe(el.firstElementChild)
    el.addEventListener('scroll', onScroll, { passive: true })

    return () => {
      el.removeEventListener('scroll', onScroll)
      ro.disconnect()
      cancelAnimationFrame(frame)
      if (saveTimer !== null) window.clearTimeout(saveTimer)
      saveScroll(entry.id, el.scrollTop)
    }
  }, [entry.id, preparedHtml, editing])

  // Track text selections inside the reader prose to show the floating Quote button.
  useEffect(() => {
    if (editing) {
      setSelectionQuote(null)
      return
    }
    const updateSelection = () => {
      const proseEl = bodyWrapRef.current?.querySelector('.prose')
      const sel = window.getSelection()
      if (!proseEl || !sel || sel.isCollapsed || sel.rangeCount === 0) {
        setSelectionQuote(null)
        return
      }
      const text = sel.toString().trim()
      if (!text) {
        setSelectionQuote(null)
        return
      }
      const range = sel.getRangeAt(0)
      if (!proseEl.contains(range.startContainer) || !proseEl.contains(range.endContainer)) {
        setSelectionQuote(null)
        return
      }
      const rect = range.getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) {
        setSelectionQuote(null)
        return
      }
      const top = rect.top > 56 ? rect.top - 36 : rect.bottom + 8
      const left = Math.min(window.innerWidth - 52, Math.max(52, rect.left + rect.width / 2))
      setSelectionQuote({ text, top, left })
    }

    const el = mainRef.current
    document.addEventListener('selectionchange', updateSelection)
    el?.addEventListener('scroll', updateSelection, { passive: true })
    return () => {
      document.removeEventListener('selectionchange', updateSelection)
      el?.removeEventListener('scroll', updateSelection)
    }
  }, [editing, preparedHtml])

  // Phones: the floating top bars' height (shell bar + entry bar + view switch), which
  // the reading pane pads by so its first lines start below them.
  const chromeRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const chrome = chromeRef.current
    const bar = document.querySelector<HTMLElement>('.mobile-bar')
    const root = document.documentElement
    if (!chrome || !bar) return
    const measure = () => {
      root.style.setProperty('--mobile-bar-h', `${bar.offsetHeight}px`)
      root.style.setProperty('--chrome-h', `${chrome.offsetHeight}px`)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(chrome)
    ro.observe(bar)
    return () => {
      ro.disconnect()
      root.style.removeProperty('--mobile-bar-h')
      root.style.removeProperty('--chrome-h')
    }
  }, [])

  // Phones: while reading down, the top bars slide away and the tab bar compacts;
  // both come back on the way up (data-chrome-min on <html>, styled in entry.css).
  useEffect(() => {
    const el = mainRef.current
    const root = document.documentElement
    // Only the reading view hides them; Margin and History keep the bars in place.
    if (!el || mobileView !== 'brief') return
    const phone = window.matchMedia(PHONE)
    const still = window.matchMedia('(prefers-reduced-motion: reduce)')
    let lastY = el.scrollTop
    let acc = 0
    let frame = 0
    const set = (min: boolean) => {
      if (min === 'chromeMin' in root.dataset) return
      if (min) root.dataset.chromeMin = ''
      else delete root.dataset.chromeMin
    }
    const onScroll = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        if (!phone.matches || still.matches) return set(false)
        const y = el.scrollTop
        const dy = y - lastY
        lastY = y
        if (dy === 0) return
        if ((dy > 0) !== (acc > 0)) acc = 0
        acc += dy
        const nearBottom = el.scrollHeight - el.clientHeight - y < 24
        if (y <= 64 || nearBottom || acc <= -24) set(false)
        else if (acc >= 24) set(true)
      })
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      el.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
      set(false)
    }
  }, [entry.id, mobileView])

  useEffect(() => {
    if (!hasToc || !mainRef.current) return
    const root = mainRef.current
    const els = headings
      .map((h) => root.querySelector<HTMLElement>(`#${CSS.escape(h.id)}`))
      .filter((el): el is HTMLElement => !!el)
    if (!els.length) return

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.find((e) => e.isIntersecting)
        if (visible?.target.id) setActiveHeading(visible.target.id)
      },
      { root, rootMargin: '-12% 0px -72% 0px', threshold: 0 },
    )
    els.forEach((el) => observer.observe(el))
    return () => observer.disconnect()
  }, [hasToc, headings, preparedHtml])

  const effectiveSideTab = sideTab === 'outline' && !hasToc ? 'margin' : sideTab

  useKeys({
    j: () => {
      if (!hasOpenOverlay() && !editing && nextId !== null) goToEntry(nextId)
    },
    k: () => {
      if (!hasOpenOverlay() && !editing && prevId !== null) goToEntry(prevId)
    },
    d: () => {
      if (hasOpenOverlay() || editing) return
      if (entry.kind === 'task') attention.setDone(entry, !entry.done_at)
      else if (entry.asking) attention.dismiss(entry)
    },
    l: () => {
      if (!hasOpenOverlay() && !editing && editable) setLabelsOpen((v) => !v)
    },
    n: () => {
      if (hasOpenOverlay()) return
      if (selectionQuote?.text) {
        quoteSelection(selectionQuote.text)
        return
      }
      setInstantTab(true)
      setSideTab('margin')
      setMobileView('margin')
      window.requestAnimationFrame(() => noteRef.current?.focus())
    },
    h: () => {
      if (hasOpenOverlay()) return
      setInstantTab(true)
      setSideTab('history')
      setMobileView('history')
    },
    o: () => {
      if (!hasOpenOverlay() && hasToc) {
        setInstantTab(true)
        setSideTab('outline')
      }
    },
    s: () => {
      if (!editing && (snoozeOpen || !hasOpenOverlay())) setSnoozeOpen((v) => !v)
    },
    e: () => {
      if (!hasOpenOverlay()) startEditing()
    },
    c: () => {
      if (!hasOpenOverlay()) cite.selected ? cite.copy() : copyReference(entry)
    },
    f: () => {
      if (!hasOpenOverlay() && !entry.done_at) toggleFlag()
    },
    '[': () => {
      if (!hasOpenOverlay()) jumpToChange(hunk - 1)
    },
    ']': () => {
      if (!hasOpenOverlay()) jumpToChange(hunk + 1)
    },
  })

  function updatePrefs(patch: Partial<ReaderPrefs>) {
    setPrefs((prev) => {
      const next = { ...prev, ...patch }
      saveReaderPrefs(next)
      return next
    })
  }

  function jumpToHeading(id: string) {
    setActiveHeading(id)
    setMobileView('brief')
    setTocPopoverOpen(false)
    window.requestAnimationFrame(() => {
      const target = mainRef.current?.querySelector<HTMLElement>(`#${CSS.escape(id)}`)
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      target?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
    })
  }

  function submitNote(value?: string) {
    const body = (value ?? draft).trim()
    if (!body || addNote.isPending) return
    addNote.mutate(body, {
      onSuccess: (note) => {
        setDraft('')
        setNewNoteId(note.id)
      },
      onError: (e) => toast({ message: e.message }),
    })
  }

  function handleDelete() {
    remove.mutate(entry.id, {
      onSuccess: () => {
        navigate({ to: '/' })
        toast({
          message: 'Deleted',
          undo: () =>
            api<Entry>('POST', `/entries/${entry.id}/restore`).then((restored) => {
              applyEntry(client, restored)
              client.invalidateQueries({ queryKey: keys.home })
            }),
        })
      },
      onError: (e) => toast({ message: e.message }),
    })
  }

  const badge = stateBadge(entry)
  const dueInfo = entry.due_on ? due(entry.due_on) : null
  const unreadEditsCount = unseen?.events.length ?? 0

  return (
    <main className="en-root" data-mobile-view={mobileView}>
      {/* On phones the top bars float over the reading pane, so hiding them moves only them. */}
      <div className="en-chrome" ref={chromeRef}>
      <PageHeader className="en-bar">
        <PageHeaderLeading>
          <BaseButton className="en-back-btn" onClick={onBack}>
            <Back />
            <span>Back</span>
          </BaseButton>
          <span className="en-bar-sep" aria-hidden="true">/</span>
          <BaseButton
            className="en-bar-id"
            title={`${entry.key ? `#${entry.id} · ${entry.key}` : `#${entry.id}`} · Copy a reference for an agent (C)`}
            aria-label={`Copy a reference to #${entry.id} for an agent`}
            onClick={() => copyReference(entry)}
          >
            #{entry.id}
            {entry.key ? ` · ${entry.key}` : ''}
          </BaseButton>
        </PageHeaderLeading>

        <PageHeaderActions className="en-bar-actions">
          {navIdx >= 0 && navList && (
            <div className="en-nav-group" title={navList.label}>
              <span className="en-nav-count">
                {formatCount(navIdx + 1)} of {formatCount(navList.ids.length)}
              </span>
              <BaseButton
                className="en-nav-btn"
                disabled={prevId === null}
                aria-label="Previous entry (k)"
                onClick={() => prevId !== null && goToEntry(prevId)}
              >
                ↑
              </BaseButton>
              <BaseButton
                className="en-nav-btn"
                disabled={nextId === null}
                aria-label="Next entry (j)"
                onClick={() => nextId !== null && goToEntry(nextId)}
              >
                ↓
              </BaseButton>
            </div>
          )}

          <ReaderPrefsPopover prefs={prefs} onChange={updatePrefs} />

          {!entry.deleted_at && entry.kind === 'task' && (
            <Button
              size="sm" className="en-action-btn"
              data-done={entry.done_at ? true : undefined}
              onClick={() => attention.setDone(entry, !entry.done_at)}
            >
              <Check size={12} />
              <span>{entry.done_at ? 'Reopen' : 'Done'}</span>
            </Button>
          )}

          {!entry.deleted_at && (
            <SnoozePopover
              entryTitle={entry.title}
              size="sm"
              align="end"
              open={snoozeOpen}
              onOpenChange={setSnoozeOpen}
              onPick={(until) => attention.snooze(entry, until)}
            />
          )}

          {!entry.deleted_at && entry.asking && (
            <Button
              variant="quiet" size="sm" className="en-action-btn en-hide-mobile"
              onClick={() => attention.dismiss(entry)}
            >
              Dismiss
            </Button>
          )}

          <Menu
            presentation="auto"
            onAction={(val) => {
              if (val === 'dismiss') attention.dismiss(entry)
              if (val === 'unread' || val === 'read') {
                action.mutate(
                  { kind: val, id: entry.id },
                  { onSuccess: () => toast({ message: val === 'read' ? 'Marked read' : 'Marked unread' }) },
                )
              }
              if (val === 'copy-reference') copyReference(entry)
              if (val === 'delete') handleDelete()
              if (val === 'edit') startEditing()
              if (val === 'flag') toggleFlag()
              if (val === 'copy-link') copyLink()
              if (val === 'copy-md') copyMarkdown()
              if (val === 'note' || val === 'task' || val === 'report') setKind(val)
            }}
          >
            <MenuTrigger render={<Button variant="quiet" iconOnly />} aria-label="More entry actions">
              <MoreIcon size={16} />
            </MenuTrigger>
            <MenuContent side="bottom" align="end" sideOffset={6} className="en-menu">
              {editable && (
                <MenuItem value="edit" className="en-menu-item">
                  <MenuItemIcon>
                    <Pencil size={14} />
                  </MenuItemIcon>
                  <span>Edit title and text</span>
                </MenuItem>
              )}
              {!entry.done_at && (
                <MenuItem value="flag" className="en-menu-item">
                  <span>{flagged ? 'Remove my flag' : 'Flag: needs you'}</span>
                </MenuItem>
              )}
              {editable &&
                kindsFor(entry)
                  .filter((k) => k !== entry.kind)
                  .map((k) => (
                    <MenuItem key={k} value={k} className="en-menu-item">
                      <span>Make it a {k}</span>
                    </MenuItem>
                  ))}
              <MenuSeparator className="en-menu-sep" />
              {entry.asking && (
                <MenuItem value="dismiss" className="en-menu-item en-only-mobile-item">
                  <span>Dismiss</span>
                </MenuItem>
              )}
              <MenuItem value={entry.read_at ? 'unread' : 'read'} className="en-menu-item">
                <MenuItemIcon>
                  <MailUnreadIcon size={14} />
                </MenuItemIcon>
                <span>{entry.read_at ? 'Mark unread' : 'Mark read'}</span>
              </MenuItem>
              <MenuItem value="copy-reference" className="en-menu-item">
                <MenuItemIcon>
                  <LinkIcon size={14} />
                </MenuItemIcon>
                <span>Copy reference for an agent</span>
              </MenuItem>
              <MenuItem value="copy-link" className="en-menu-item">
                <MenuItemIcon>
                  <LinkIcon size={14} />
                </MenuItemIcon>
                <span>Copy link</span>
              </MenuItem>
              <MenuItem value="copy-md" className="en-menu-item">
                <MenuItemIcon>
                  <CopyIcon size={14} />
                </MenuItemIcon>
                <span>Copy as markdown</span>
              </MenuItem>
              {!entry.deleted_at && (
                <>
                  <MenuSeparator className="en-menu-sep" />
                  <MenuItem value="delete" destructive className="en-menu-item en-menu-danger">
                    <MenuItemIcon>
                      <TrashIcon size={14} />
                    </MenuItemIcon>
                    <span>Delete entry</span>
                  </MenuItem>
                </>
              )}
            </MenuContent>
          </Menu>
        </PageHeaderActions>
      </PageHeader>

      {showProgress && mobileView === 'brief' && (
        <div className="en-progress" aria-hidden="true">
          <div className="en-progress-fill" style={{ transform: `scaleX(${progress})` }} />
        </div>
      )}

      <section className="en-prop-strip" aria-label="Entry properties">
        <div className="en-prop">
          <span className="en-prop-k">From</span>
          <span className="en-prop-v">
            <span className="dot" style={{ background: authorColor(entry.author) }} aria-hidden="true" />
            <span className="en-prop-author" title={authorName(entry.author)}>
              {authorName(entry.author)}
            </span>
          </span>
        </div>

        <div className="en-prop">
          <span className="en-prop-k">Kind</span>
          {editable ? (
            <Menu presentation="auto" onAction={(v) => (v === 'note' || v === 'task' || v === 'report') && setKind(v)}>
              <MenuTrigger className="en-prop-v en-prop-edit" aria-label={`Kind: ${KIND_LABEL[entry.kind]}. Change it`}>
                {KIND_LABEL[entry.kind]}
              </MenuTrigger>
              <MenuContent side="bottom" align="start" sideOffset={6} className="en-menu">
                {kindsFor(entry).map((k) => (
                  <MenuItem key={k} value={k} className="en-menu-item">
                    {k === entry.kind && (
                      <MenuItemIcon>
                        <Check size={13} />
                      </MenuItemIcon>
                    )}
                    <span>{KIND_LABEL[k]}</span>
                  </MenuItem>
                ))}
              </MenuContent>
            </Menu>
          ) : (
            <span className="en-prop-v">{KIND_LABEL[entry.kind]}</span>
          )}
        </div>

        <div className="en-prop">
          <span className="en-prop-k">Status</span>
          <span className="en-prop-v">
            {badge ? (
              <span className="en-badge" data-level={badge.level}>
                {badge.label}
              </span>
            ) : (
              <span className="en-meta-quiet">—</span>
            )}
          </span>
        </div>

        {editable && (entry.kind === 'task' || dueInfo) ? (
          <div className="en-prop">
            <span className="en-prop-k">Due</span>
            <DuePopover
              title={entry.title}
              value={entry.due_on}
              onPick={setDue}
              triggerClassName="en-prop-v en-prop-edit en-prop-due"
            >
              <Calendar size={12} />
              {dueInfo ? (
                <span data-late={dueInfo.late || undefined}>{dueInfo.label}</span>
              ) : (
                <span className="en-meta-quiet">Add</span>
              )}
            </DuePopover>
          </div>
        ) : (
          dueInfo && (
            <div className="en-prop">
              <span className="en-prop-k">Due</span>
              <span className="en-prop-v en-prop-due" data-late={dueInfo.late || undefined}>
                <Calendar size={12} />
                <span>{dueInfo.label}</span>
              </span>
            </div>
          )
        )}

        <div className="en-prop">
          <span className="en-prop-k">Updated</span>
          <time className="en-prop-v en-meta-mono">{when(entry.updated_at)}</time>
        </div>

        {(entry.labels.length > 0 || editable) && (
          <div className="en-prop en-prop-labels">
            <span className="en-prop-k">Labels</span>
            <span className="en-prop-v en-labels">
              {editable && (
                <LabelsPopover
                  title={entry.title}
                  value={entry.labels}
                  onChange={setLabels}
                  open={labelsOpen}
                  onOpenChange={setLabelsOpen}
                  triggerClassName="en-prop-edit en-label-edit"
                >
                  {entry.labels.length ? <Pencil size={11} /> : <span className="en-meta-quiet">Add</span>}
                </LabelsPopover>
              )}
              {entry.labels.slice(0, 5).map((l) => (
                <Link key={l} to="/search" search={{ label: l }} className="en-label-link" title={`#${l}`}>
                  <span className="en-label-text">#{l}</span>
                </Link>
              ))}
              {entry.labels.length > 5 && (
                <span
                  className="en-label-more"
                  title={entry.labels
                    .slice(5)
                    .map((l) => `#${l}`)
                    .join(', ')}
                >
                  +{formatCount(entry.labels.length - 5)}
                </span>
              )}
            </span>
          </div>
        )}
        {rewriter && (
          <p className="en-prop en-prop-hint">
            {rewriter} rewrites this on its next run, so add a margin note instead of editing it.
          </p>
        )}
      </section>

      <div className="lg-mobile-switch-wrap">
        <SegmentedControl
          aria-label="Entry sections"
          className="lg-mobile-switch en-mobile-switch"
          value={mobileView}
          onValueChange={(val) => {
            if (val === 'brief' || val === 'margin' || val === 'history') {
              setMobileView(val)
              if (val === 'margin' || val === 'history') setSideTab(val)
            }
          }}
        >
          <SegmentedControlIndicator className="lg-mobile-switch-ind" />
          <SegmentedControlItem value="brief" className="lg-mobile-switch-item">
            {KIND_LABEL[entry.kind]}
          </SegmentedControlItem>
          <SegmentedControlItem value="margin" className="lg-mobile-switch-item">
            Margin{entry.notes.length > 0 ? ` · ${formatCount(entry.notes.length)}` : ''}
          </SegmentedControlItem>
          <SegmentedControlItem value="history" className="lg-mobile-switch-item">
            History{events.length > 0 ? ` · ${formatCount(events.length)}` : ''}
          </SegmentedControlItem>
        </SegmentedControl>
      </div>
      </div>

      <div className="en-split">
        <article
          ref={mainRef}
          className="en-main"
          data-width={prefs.width}
          data-size={prefs.size}
          data-font={prefs.font}
        >
          <div className="en-measure">
            <div className="en-mobile-meta-wrap">
              <div className="en-mobile-meta-row">
                <span className="dot" style={{ background: authorColor(entry.author) }} aria-hidden="true" />
                <span className="en-mobile-author" title={authorName(entry.author)}>
                  {authorName(entry.author)}
                </span>
                {badge && (
                  <span className="en-badge" data-level={badge.level}>
                    {badge.label}
                  </span>
                )}
                {editable && (entry.kind === 'task' || dueInfo) ? (
                  <DuePopover
                    title={entry.title}
                    value={entry.due_on}
                    onPick={setDue}
                    triggerClassName="en-prop-edit en-mobile-due"
                  >
                    <span data-late={dueInfo?.late || undefined}>{dueInfo ? dueInfo.label : 'Add due'}</span>
                  </DuePopover>
                ) : (
                  dueInfo && (
                    <span className="en-mobile-due" data-late={dueInfo.late || undefined}>
                      {dueInfo.label}
                    </span>
                  )
                )}
                <time className="en-meta-mono en-mobile-time">{when(entry.updated_at)}</time>
              </div>

              <div className="en-mobile-tools">
                {hasToc && (
                  <Popover open={tocPopoverOpen} onOpenChange={setTocPopoverOpen} presentation="auto">
                    <PopoverTrigger className="en-mobile-tool-btn">
                      <ListIcon size={13} />
                      <span>Contents</span>
                    </PopoverTrigger>
                    <PopoverContent side="bottom" align="start" sideOffset={6} className="en-toc-popover">
                      <PopoverTitle render={<Eyebrow render={<h2 />} />}>On this page</PopoverTitle>
                      <TocList headings={headings} activeId={activeHeading} onJump={jumpToHeading} />
                    </PopoverContent>
                  </Popover>
                )}

                <Collapsible className="en-mobile-details">
                  <CollapsibleTrigger className="en-mobile-tool-btn">
                    {(s) => (
                      <>
                        <span>Details</span>
                        <Chevron open={s.open} />
                      </>
                    )}
                  </CollapsibleTrigger>
                  <CollapsiblePanel className="en-mobile-details-panel">
                    <div className="en-mobile-details-body">
                      {rewriter && (
                        <p className="en-mobile-hint">
                          {rewriter} rewrites this on its next run, so add a margin note instead of editing it.
                        </p>
                      )}
                      {(entry.labels.length > 0 || editable) && (
                        <div className="en-labels">
                          {editable && (
                            <LabelsPopover
                              title={entry.title}
                              value={entry.labels}
                              onChange={setLabels}
                              triggerClassName="en-prop-edit en-label-edit"
                            >
                              {entry.labels.length ? <Pencil size={11} /> : <span>Add labels</span>}
                            </LabelsPopover>
                          )}
                          {entry.labels.map((l) => (
                            <Link key={l} to="/search" search={{ label: l }} className="en-label-link" title={`#${l}`}>
                              <span className="en-label-text">#{l}</span>
                            </Link>
                          ))}
                        </div>
                      )}
                      {editable && (
                        <div className="en-mobile-detail-kv">
                          <span className="en-prop-k">Kind</span>
                          <Menu presentation="auto" onAction={(v) => (v === 'note' || v === 'task' || v === 'report') && setKind(v)}>
                            <MenuTrigger className="en-prop-v en-prop-edit" aria-label={`Kind: ${KIND_LABEL[entry.kind]}. Change it`}>
                              {KIND_LABEL[entry.kind]}
                            </MenuTrigger>
                            <MenuContent side="bottom" align="start" sideOffset={6} className="en-menu">
                              {kindsFor(entry).map((k) => (
                                <MenuItem key={k} value={k} className="en-menu-item">
                                  {k === entry.kind && (
                                    <MenuItemIcon>
                                      <Check size={13} />
                                    </MenuItemIcon>
                                  )}
                                  <span>{KIND_LABEL[k]}</span>
                                </MenuItem>
                              ))}
                            </MenuContent>
                          </Menu>
                        </div>
                      )}
                      {entry.key && (
                        <div className="en-mobile-detail-kv">
                          <span className="en-prop-k">Key</span>
                          <code className="en-mobile-key">{entry.key}</code>
                        </div>
                      )}
                    </div>
                  </CollapsiblePanel>
                </Collapsible>
              </div>
            </div>

            <div className="en-title-row">
              {entry.kind === 'task' && (
                <Checkbox
                  className="lg-check en-title-check"
                  checked={!!entry.done_at}
                  aria-label={entry.done_at ? `Reopen ${entry.title}` : `Complete ${entry.title}`}
                  onCheckedChange={() => attention.setDone(entry, !entry.done_at)}
                >
                  <CheckboxIndicator className="lg-check-ind">
                    <Check size={10} />
                  </CheckboxIndicator>
                </Checkbox>
              )}
              {editing ? (
                <Field className="en-title-field">
                  <FieldLabel className="visually-hidden">Title</FieldLabel>
                  {/* A one-row textarea so a long title wraps like the heading it replaces. */}
                  <Textarea
                    className="en-title en-title-input"
                    value={editing.title}
                    autoFocus
                    autoResize
                    rows={1}
                    enterKeyHint="done"
                    onValueChange={(title) => setEditing((e) => (e ? { ...e, title: title.replace(/\n/g, ' ') } : e))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        saveEditing()
                      }
                      if (e.key === 'Escape') setEditing(null)
                    }}
                  />
                </Field>
              ) : (
                <h1 className="en-title" data-done={entry.done_at ? true : undefined} dir="auto">
                  {shown.title ? <DiffText parts={shown.title} /> : displayTitle || 'Untitled'}
                </h1>
              )}
            </div>

            {entry.deleted_at && (
              <div className="en-deleted-strip" role="status">
                <TrashIcon size={13} />
                <span className="en-deleted-text">
                  This entry is in the trash
                  <span className="en-edited-meta"> · deleted {when(entry.deleted_at)}</span>
                </span>
                <BaseButton className="en-inline-action" disabled={action.isPending} onClick={handleRestore}>
                  Restore
                </BaseButton>
              </div>
            )}

            {typeof viewing === 'number' ? (
              <EventStrip
                event={events.find((e) => e.id === viewing) ?? null}
                hunks={shown.hunks}
                hunk={hunk}
                onJump={jumpToChange}
                onClose={() => showChanges(null)}
              />
            ) : liveUpdate ? (
              <LiveUpdateStrip
                actor={events[0] ? authorName(events[0].actor) : authorName(entry.author)}
                showing={viewing === 'live'}
                hunks={shown.hunks}
                hunk={hunk}
                onJump={jumpToChange}
                onToggle={() => showChanges(viewing === 'live' ? null : 'live')}
                onLoadLatest={() => loadLatest(false)}
                onGotIt={() => loadLatest(true)}
              />
            ) : (
              unseen && (
                <ChangesStrip
                  entry={entry}
                  events={unseenEvents}
                  showing={viewing === 'unseen'}
                  hunks={shown.hunks}
                  hunk={hunk}
                  onJump={jumpToChange}
                  onToggle={() => showChanges(viewing === 'unseen' ? null : 'unseen')}
                  onSeen={markSeen}
                  seenPending={changesSeen.isPending}
                />
              )
            )}

            {editing ? (
              <div
                className="en-edit"
                data-dragging={editDragging || undefined}
                onDragOver={(e) => {
                  if (Array.from(e.dataTransfer.types).includes('Files')) {
                    e.preventDefault()
                    if (!editDragging) setEditDragging(true)
                  }
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setEditDragging(false)
                }}
                onDrop={(e) => {
                  setEditDragging(false)
                  const files = imageFilesFromDataTransfer(e.dataTransfer)
                  if (files.length > 0) {
                    e.preventDefault()
                    void editUpload.upload(files, insertIntoBody)
                  }
                }}
              >
                <input
                  ref={editFileInputRef}
                  type="file"
                  accept={IMAGE_ACCEPT}
                  multiple
                  className="visually-hidden"
                  tabIndex={-1}
                  onChange={(e) => {
                    const files = e.target.files
                    if (files?.length) void editUpload.upload(files, insertIntoBody)
                    e.target.value = ''
                  }}
                />
                <Field>
                  <FieldLabel className="visually-hidden">Text, in markdown</FieldLabel>
                  <Textarea
                    ref={editBodyRef}
                    className="en-edit-body"
                    autoResize
                    rows={8}
                    value={editing.body}
                    onValueChange={(body) => setEditing((e) => (e ? { ...e, body } : e))}
                    submitShortcut="mod+enter"
                    onSubmit={() => saveEditing()}
                    onPaste={(e) => {
                      const files = imageFilesFromDataTransfer(e.clipboardData)
                      if (files.length > 0) {
                        e.preventDefault()
                        void editUpload.upload(files, insertIntoBody)
                      }
                    }}
                    onKeyDown={(e) => e.key === 'Escape' && setEditing(null)}
                    placeholder="Details, in markdown"
                  />
                </Field>
                <div className="en-edit-foot">
                  <span className="en-composer-help">
                    {editUpload.uploading ? 'Uploading image…' : 'Markdown · ⌘Enter saves · Esc cancels'}
                  </span>
                  <Button
                    variant="quiet" iconOnly className="en-attach-btn"
                    aria-label={editUpload.uploading ? 'Uploading image…' : 'Attach image'}
                    title={editUpload.uploading ? 'Uploading image…' : 'Attach image'}
                    disabled={editUpload.uploading}
                    onClick={() => editFileInputRef.current?.click()}
                  >
                    <ImageIcon size={15} />
                  </Button>
                  <Button variant="quiet" size="sm" onClick={() => setEditing(null)}>
                    Cancel
                  </Button>
                  <Button variant="primary" size="sm" disabled={editUpload.uploading} onClick={saveEditing}>
                    Save
                  </Button>
                </div>
              </div>
            ) : displayBody.trim() || shown.hunks > 0 ? (
              <div ref={bodyWrapRef} className="en-body" data-diffing={viewing !== null || undefined}>
                <Prose
                  html={preparedHtml}
                  prepared
                  showCopyAffordances={viewing === null}
                  onCopyHeadingLink={() => toast({ message: 'Section link copied' })}
                  onToggleCheckbox={editable && viewing === null && !liveUpdate ? handleToggleCheckbox : undefined}
                  quotes={viewing === null ? proseQuotes : undefined}
                  onMatchedQuotes={setMatchedQuoteIds}
                />
                <CiteBubble citation={cite} />
              </div>
            ) : (
              <p className="en-body-empty">No details written for this {entry.kind}.</p>
            )}
          </div>
        </article>

        <aside className="en-side" aria-label="Entry inspector">
          <Tabs
            className="en-tabs"
            value={effectiveSideTab}
            onValueChange={(val, details) => {
              if (val === 'outline' || val === 'margin' || val === 'history') {
                setInstantTab(details.source === 'keyboard')
                setSideTab(val)
              }
            }}
          >
            <TabsList
              aria-label="Inspector sections"
              className="en-tabs-list"
              data-count={hasToc ? 3 : 2}
            >
              {hasToc && (
                <TabsTab value="outline" className="en-tab">
                  <span>Outline</span>
                </TabsTab>
              )}
              <TabsTab value="margin" className="en-tab">
                <span>Margin</span>
                {entry.notes.length > 0 && <span className="en-tab-count">{formatCount(entry.notes.length)}</span>}
              </TabsTab>
              <TabsTab value="history" className="en-tab">
                <span>History</span>
                <span className="en-tab-count" data-highlight={unreadEditsCount > 0 || undefined}>
                  {formatCount(events.length)}
                </span>
              </TabsTab>
              <TabsIndicator className="en-tabs-indicator" data-instant={instantTab || undefined} />
            </TabsList>

            {hasToc && (
              <TabsPanel value="outline" className="en-tab-panel">
                <Eyebrow>On this page</Eyebrow>
                <TocList headings={headings} activeId={activeHeading} onJump={jumpToHeading} />
              </TabsPanel>
            )}

            <TabsPanel value="margin" keepMounted className="en-tab-panel">
              <div className="en-margin-list">
                {entry.notes.length === 0 ? (
                  <p className="en-rail-empty">
                    No margin notes yet. Only you write here — agents can read your notes, never reply.
                  </p>
                ) : (
                  entry.notes.map((n) => (
                    <MarginNote
                      key={n.id}
                      note={n}
                      parentId={entry.id}
                      isNew={n.id === newNoteId}
                      hasQuoteMatch={matchedQuoteIds.has(n.id)}
                      onJumpToQuote={() => jumpToQuote(n.id)}
                      onSettled={() => setNewNoteId(null)}
                    />
                  ))
                )}
              </div>

              <div
                className="en-composer"
                data-dragging={noteDragging || undefined}
                onDragOver={(e) => {
                  if (Array.from(e.dataTransfer.types).includes('Files')) {
                    e.preventDefault()
                    if (!noteDragging) setNoteDragging(true)
                  }
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setNoteDragging(false)
                }}
                onDrop={(e) => {
                  setNoteDragging(false)
                  const files = imageFilesFromDataTransfer(e.dataTransfer)
                  if (files.length > 0) {
                    e.preventDefault()
                    void noteUpload.upload(files, insertIntoNote)
                  }
                }}
              >
                <input
                  ref={noteFileInputRef}
                  type="file"
                  accept={IMAGE_ACCEPT}
                  multiple
                  className="visually-hidden"
                  tabIndex={-1}
                  onChange={(e) => {
                    const files = e.target.files
                    if (files?.length) void noteUpload.upload(files, insertIntoNote)
                    e.target.value = ''
                  }}
                />
                <Field>
                  <FieldLabel className="visually-hidden">Add a note in your margin</FieldLabel>
                  <Textarea
                    ref={noteRef}
                    className="en-textarea"
                    autoResize
                    rows={2}
                    value={draft}
                    onValueChange={setDraft}
                    submitShortcut="enter"
                    onSubmit={(val) => submitNote(val)}
                    onPaste={(e) => {
                      const files = imageFilesFromDataTransfer(e.clipboardData)
                      if (files.length > 0) {
                        e.preventDefault()
                        void noteUpload.upload(files, insertIntoNote)
                      }
                    }}
                    placeholder="Add a note… (Enter to save)"
                  />
                </Field>
                <div className="en-composer-foot">
                  <span className="en-composer-help">
                    {noteUpload.uploading ? 'Uploading image…' : 'Private · agents read, never reply'}
                  </span>
                  <div className="en-composer-actions">
                    <Button
                      variant="quiet" iconOnly className="en-attach-btn"
                      aria-label={noteUpload.uploading ? 'Uploading image…' : 'Attach image'}
                      title={noteUpload.uploading ? 'Uploading image…' : 'Attach image'}
                      disabled={noteUpload.uploading}
                      onClick={() => noteFileInputRef.current?.click()}
                    >
                      <ImageIcon size={14} />
                    </Button>
                    <Button
                      variant="primary" size="sm"
                      disabled={!draft.trim() || addNote.isPending || noteUpload.uploading}
                      onClick={() => submitNote()}
                    >
                      Save
                    </Button>
                  </div>
                </div>
              </div>
            </TabsPanel>

            <TabsPanel value="history" className="en-tab-panel">
              {entry.mentioned_in && entry.mentioned_in.length > 0 && (
                <section className="en-backlinks" aria-label="Mentioned in">
                  <span className="en-backlinks-label">Mentioned in</span>
                  <ul className="en-backlinks-list">
                    {entry.mentioned_in.map((ref) => (
                      <li key={ref.id} className="en-backlink-item">
                        <Link
                          to="/entries/$id"
                          params={{ id: String(ref.id) }}
                          className="en-backlink-link"
                        >
                          <span className="en-backlink-title" dir="auto">
                            {ref.title || `#${ref.id}`}
                          </span>
                          <span className="en-backlink-meta">
                            <span
                              className="dot"
                              style={{ background: authorColor(ref.author) }}
                              aria-hidden="true"
                            />
                            <span className="en-backlink-author">{authorName(ref.author)}</span>
                            <span aria-hidden="true">·</span>
                            <time dateTime={ref.created_at}>{when(ref.created_at)}</time>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {events.length === 0 ? (
                <p className="en-rail-empty">No history recorded yet.</p>
              ) : (
                <ol className="en-history-list">
                  {events.map((ev) => (
                    <HistoryItem
                      key={ev.id}
                      event={ev}
                      unseen={unseenIds.has(ev.id)}
                      showing={viewing === ev.id}
                      onShow={() => showChanges(viewing === ev.id ? null : ev.id)}
                      onRevert={() => revertEvent(ev)}
                    />
                  ))}
                </ol>
              )}
            </TabsPanel>
          </Tabs>
        </aside>
      </div>

      {selectionQuote && (
        <BaseButton
          className="en-quote-float"
          style={{ top: `${selectionQuote.top}px`, left: `${selectionQuote.left}px` }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => quoteSelection(selectionQuote.text)}
        >
          Quote
        </BaseButton>
      )}
    </main>
  )
}

function MarginNote({
  note,
  parentId,
  isNew,
  hasQuoteMatch,
  onJumpToQuote,
  onSettled,
}: {
  note: Rendered
  parentId: number
  isNew: boolean
  hasQuoteMatch: boolean
  onJumpToQuote: () => void
  onSettled: () => void
}) {
  const noteAction = useNoteAction(parentId)
  const toast = useToast()
  const [draft, setDraft] = usePersisted<string | null>(`note-edit.${note.id}`, null, (v) => v === null)
  const edited = note.updated_at !== note.created_at
  const leadingQuote = useMemo(() => extractLeadingQuote(note.body), [note.body])
  const split = useMemo(
    () => (leadingQuote ? splitLeadingBlockquoteHtml(note.body_html) : null),
    [leadingQuote, note.body_html],
  )

  function save(value: string) {
    const body = value.trim()
    setDraft(null)
    if (!body || body === note.body) return
    noteAction.mutate(
      { kind: 'edit', id: note.id, body },
      {
        onSuccess: () =>
          toast({ message: 'Note saved', undo: () => noteAction.mutate({ kind: 'edit', id: note.id, body: note.body }) }),
        onError: (e) => toast({ message: e.message }),
      },
    )
  }

  function remove() {
    noteAction.mutate(
      { kind: 'delete', id: note.id },
      {
        onSuccess: () => toast({ message: 'Note deleted', undo: () => noteAction.mutate({ kind: 'restore', id: note.id }) }),
        onError: (e) => toast({ message: e.message }),
      },
    )
  }

  return (
    <div
      className="en-margin-item"
      data-new={isNew || undefined}
      // Settled once it lands, so showing the tab again doesn't replay it.
      onTransitionEnd={isNew ? onSettled : undefined}
    >
      {draft === null ? (
        split?.quoteHtml ? (
          <div className="en-margin-quoted">
            {hasQuoteMatch ? (
              <BaseButton
                className="en-margin-quote-btn"
                aria-label="Jump to quoted passage"
                onClick={onJumpToQuote}
              >
                <span className="en-margin-quote-inner" dangerouslySetInnerHTML={{ __html: split.quoteHtml }} />
              </BaseButton>
            ) : (
              <div className="en-margin-quote-stale-wrap">
                <blockquote
                  className="en-margin-quote-static"
                  dangerouslySetInnerHTML={{ __html: split.quoteHtml }}
                />
                <span className="en-margin-quote-stale">passage changed</span>
              </div>
            )}
            {split.restHtml.trim() && <Prose html={split.restHtml} className="prose-note" />}
          </div>
        ) : (
          <Prose html={note.body_html} className="prose-note" />
        )
      ) : (
        <Field>
          <FieldLabel className="visually-hidden">Edit margin note</FieldLabel>
          <Textarea
            className="en-textarea"
            autoResize
            autoFocus
            rows={2}
            value={draft}
            onValueChange={setDraft}
            submitShortcut="enter"
            onSubmit={save}
            onKeyDown={(e) => e.key === 'Escape' && setDraft(null)}
          />
        </Field>
      )}
      <div className="en-margin-foot">
        <time className="en-margin-time" dateTime={note.created_at}>
          {when(note.created_at)}
          {edited ? ' · edited' : ''}
        </time>
        {draft === null && (
          <Menu
            presentation="auto"
            onAction={(v) => {
              if (v === 'edit') setDraft(note.body)
              if (v === 'delete') remove()
            }}
          >
            <MenuTrigger render={<Button variant="quiet" iconOnly />} className="en-margin-more" aria-label="Margin note actions">
              <MoreIcon size={14} />
            </MenuTrigger>
            <MenuContent side="bottom" align="end" sideOffset={4} className="en-menu">
              <MenuItem value="edit" className="en-menu-item">
                <MenuItemIcon>
                  <Pencil size={14} />
                </MenuItemIcon>
                <span>Edit note</span>
              </MenuItem>
              <MenuItem value="delete" destructive className="en-menu-item en-menu-danger">
                <MenuItemIcon>
                  <TrashIcon size={14} />
                </MenuItemIcon>
                <span>Delete note</span>
              </MenuItem>
            </MenuContent>
          </Menu>
        )}
      </div>
    </div>
  )
}

function ReaderPrefsPopover({
  prefs,
  onChange,
}: {
  prefs: ReaderPrefs
  onChange: (patch: Partial<ReaderPrefs>) => void
}) {
  return (
    <Popover presentation="auto">
      <PopoverTrigger className="en-reader-trigger" aria-label="Reading display options" title="Reading display">
        Aa
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" sideOffset={6} className="en-reader-popover">
        <PopoverTitle render={<Eyebrow render={<h2 />} />}>Reading view</PopoverTitle>

        <div className="en-pref-group">
          <span className="en-pref-label">Width</span>
          <SegmentedControl
            aria-label="Reading width"
            className="en-pref-seg"
            value={prefs.width}
            onValueChange={(val) => {
              if (val === 'normal' || val === 'wide') onChange({ width: val })
            }}
          >
            <SegmentedControlIndicator className="en-pref-ind" />
            <SegmentedControlItem value="normal" className="en-pref-item">
              Normal
            </SegmentedControlItem>
            <SegmentedControlItem value="wide" className="en-pref-item">
              Wide
            </SegmentedControlItem>
          </SegmentedControl>
        </div>

        <div className="en-pref-group">
          <span className="en-pref-label">Text size</span>
          <SegmentedControl
            aria-label="Text size"
            className="en-pref-seg en-pref-seg-3"
            value={prefs.size}
            onValueChange={(val) => {
              if (val === 'sm' || val === 'md' || val === 'lg') onChange({ size: val })
            }}
          >
            <SegmentedControlIndicator className="en-pref-ind" />
            <SegmentedControlItem value="sm" className="en-pref-item">
              Compact
            </SegmentedControlItem>
            <SegmentedControlItem value="md" className="en-pref-item">
              Default
            </SegmentedControlItem>
            <SegmentedControlItem value="lg" className="en-pref-item">
              Large
            </SegmentedControlItem>
          </SegmentedControl>
        </div>

        <div className="en-pref-group">
          <span className="en-pref-label">Typeface</span>
          <SegmentedControl
            aria-label="Typeface"
            className="en-pref-seg"
            value={prefs.font}
            onValueChange={(val) => {
              if (val === 'serif' || val === 'sans') onChange({ font: val })
            }}
          >
            <SegmentedControlIndicator className="en-pref-ind" />
            <SegmentedControlItem value="serif" className="en-pref-item">
              Serif
            </SegmentedControlItem>
            <SegmentedControlItem value="sans" className="en-pref-item">
              Sans
            </SegmentedControlItem>
          </SegmentedControl>
        </div>
      </PopoverContent>
    </Popover>
  )
}

function TocList({
  headings,
  activeId,
  onJump,
}: {
  headings: TocHeading[]
  activeId: string | null
  onJump: (id: string) => void
}) {
  return (
    <nav aria-label="Table of contents">
      <ol className="en-toc-list">
        {headings.map((h) => (
          <li key={h.id} data-level={h.level}>
            <BaseButton
              className="en-toc-link"
              data-active={activeId === h.id || undefined}
              onClick={() => onJump(h.id)}
              title={h.text}
            >
              <span className="en-toc-text" dir="auto">
                {h.text}
              </span>
            </BaseButton>
          </li>
        ))}
      </ol>
    </nav>
  )
}

function DiffText({ parts }: { parts: Part[] }) {
  return (
    <>
      {parts.map((p, i) =>
        p.type === 'added' ? (
          <ins key={i} className="df-ins">
            {p.text}
          </ins>
        ) : p.type === 'removed' ? (
          <del key={i} className="df-del">
            {p.text}
          </del>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  )
}

function ChangeNavigator({ hunks, hunk, onJump }: { hunks: number; hunk: number; onJump: (i: number) => void }) {
  if (hunks === 0) return null
  return (
    <div className="en-change-nav">
      <span className="en-change-count" aria-live="polite">
        Change {formatCount(Math.min(hunk, hunks - 1) + 1)} of {formatCount(hunks)}
      </span>
      <BaseButton className="en-change-step" aria-label="Previous change ([)" onClick={() => onJump(hunk - 1)}>
        ↑
      </BaseButton>
      <BaseButton className="en-change-step" aria-label="Next change (])" onClick={() => onJump(hunk + 1)}>
        ↓
      </BaseButton>
    </div>
  )
}

function actorsOf(events: EntryEvent[]): Author[] {
  const seen = new Map<string, Author>()
  for (const e of events) seen.set(e.actor.kind === 'agent' ? `agent-${e.actor.id}` : e.actor.kind, e.actor)
  return [...seen.values()]
}

function ChangesStrip({
  entry,
  events,
  showing,
  hunks,
  hunk,
  onJump,
  onToggle,
  onSeen,
  seenPending,
}: {
  entry: EntryDetail
  events: EntryEvent[]
  showing: boolean
  hunks: number
  hunk: number
  onJump: (i: number) => void
  onToggle: () => void
  onSeen: () => void
  seenPending: boolean
}) {
  const unseen = entry.unseen_changes!
  const before = unseen.before as Record<string, unknown>
  const now: Record<string, unknown> = {
    kind: entry.kind,
    title: entry.title,
    labels: entry.labels,
    due_on: entry.due_on,
    done_at: entry.done_at,
    attention: entry.agent_attention,
    owner_attention: entry.owner_attention,
  }
  const fields = Object.keys(before)
  const viewable = 'body' in before || 'title' in before
  const summary = changeSummary(before, now, { title: false })
  const actors = actorsOf(events)
  const last = events[events.length - 1]
  const count = unseen.events.length

  return (
    <div className="en-edited-strip" data-showing={showing || undefined}>
      <div className="en-edited-row">
        <Pencil size={13} />
        <span className="en-edited-text">
          <span className="en-edited-who">{listOf(actors.map(authorName)) || 'An agent'}</span>{' '}
          {fields.length ? `changed ${listOf(fields.map(fieldName))}` : 'edited this'}
          <span className="en-edited-meta">
            {' · '}
            {formatCount(count)} {count === 1 ? 'edit' : 'edits'} since you read it
            {last ? ` · ${when(last.at)}` : ''}
          </span>
        </span>
        {viewable && (
          <BaseButton className="en-inline-action" aria-pressed={showing} onClick={onToggle}>
            {showing ? 'Hide changes' : 'Show changes'}
          </BaseButton>
        )}
        <BaseButton className="en-inline-action en-inline-quiet" disabled={seenPending} onClick={onSeen}>
          Got it
        </BaseButton>
      </div>
      {summary.length > 0 && (
        <ul className="en-change-summary">
          {summary.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {showing && <ChangeNavigator hunks={hunks} hunk={hunk} onJump={onJump} />}
    </div>
  )
}

function LiveUpdateStrip({
  actor,
  showing,
  hunks,
  hunk,
  onJump,
  onToggle,
  onLoadLatest,
  onGotIt,
}: {
  actor: string
  showing: boolean
  hunks: number
  hunk: number
  onJump: (i: number) => void
  onToggle: () => void
  onLoadLatest: () => void
  onGotIt: () => void
}) {
  return (
    <div className="en-edited-strip" data-showing={showing || undefined}>
      <div className="en-edited-row">
        <Pencil size={13} />
        <span className="en-edited-text">
          <span className="en-edited-who">{actor}</span> just updated this
        </span>
        <BaseButton className="en-inline-action" aria-pressed={showing} onClick={onToggle}>
          {showing ? 'Hide changes' : 'Show changes'}
        </BaseButton>
        <BaseButton className="en-inline-action" onClick={onLoadLatest}>
          Load latest
        </BaseButton>
        <BaseButton className="en-inline-action en-inline-quiet" onClick={onGotIt}>
          Got it
        </BaseButton>
      </div>
      {showing && <ChangeNavigator hunks={hunks} hunk={hunk} onJump={onJump} />}
    </div>
  )
}

function EventStrip({
  event,
  hunks,
  hunk,
  onJump,
  onClose,
}: {
  event: EntryEvent | null
  hunks: number
  hunk: number
  onJump: (i: number) => void
  onClose: () => void
}) {
  return (
    <div className="en-edited-strip" data-showing>
      <div className="en-edited-row">
        <UndoIcon size={13} />
        <span className="en-edited-text">
          {event ? (
            <>
              Showing what <span className="en-edited-who">{authorName(event.actor)}</span> changed
              <span className="en-edited-meta"> · {when(event.at)}</span>
            </>
          ) : (
            'Showing an earlier change'
          )}
        </span>
        <BaseButton className="en-inline-action" onClick={onClose}>
          Back to current
        </BaseButton>
      </div>
      <ChangeNavigator hunks={hunks} hunk={hunk} onJump={onJump} />
    </div>
  )
}

function HistoryItem({
  event,
  unseen,
  showing,
  onShow,
  onRevert,
}: {
  event: EntryEvent
  unseen: boolean
  showing: boolean
  onShow: () => void
  onRevert: () => void
}) {
  const before = event.before ?? {}
  const after = event.after ?? {}
  const summary = event.action === 'created' ? [] : changeSummary(before, after)
  const hasBody = event.action !== 'created' && 'body' in before

  return (
    <li className="en-history-item" data-new={unseen || undefined} data-showing={showing || undefined}>
      <div className="en-history-head">
        <span className="dot" style={{ background: authorColor(event.actor) }} aria-hidden="true" />
        <span className="en-history-actor" title={authorName(event.actor)}>
          {authorName(event.actor)}
        </span>
        {unseen && <span className="en-history-new">New</span>}
        <time className="en-history-time">{when(event.at)}</time>
      </div>
      <p className="en-history-desc">{describe(event)}</p>
      {summary.length > 0 && (
        <ul className="en-history-summary">
          {summary.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {(hasBody || revertable(event)) && (
        <div className="en-history-actions">
          {hasBody && (
            <BaseButton className="en-history-btn" aria-pressed={showing} onClick={onShow}>
              {showing ? 'Hide in body' : 'Show in body'}
            </BaseButton>
          )}
          {revertable(event) && (
            <BaseButton className="en-history-btn en-revert-btn" aria-label={`Revert: ${describe(event)}`} onClick={onRevert}>
              <UndoIcon size={11} />
              <span>Revert</span>
            </BaseButton>
          )}
        </div>
      )}
    </li>
  )
}
