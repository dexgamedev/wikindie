import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, X } from 'lucide-react'
import type { CardPriority, CardType, KanbanCard as Card, TaskComment } from '../../lib/api'
import { cardTypeOptions } from '../../lib/cardType'
import { priorityColor } from '../../lib/priority'
import { useGuestMode } from '../../lib/store'
import { MarkdownPreview } from '../editor/MarkdownPreview'
import { Button } from '../ui/Button'
import { UserIconBadge } from '../ui/AssigneeBadges'
import { CardTypeIcon } from '../ui/CardTypeIcon'

const BlockEditor = lazy(() => import('../editor/BlockEditor').then((module) => ({ default: module.BlockEditor })))

const priorityOptions: Array<{ value: CardPriority | 'none'; label: string }> = [
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
  { value: 'none', label: 'None' },
]

const reservedLabelNames = new Set(['high', 'medium', 'low'])

function parseLabelInput(value: string) {
  return [...new Set(value
    .split(/[\s,]+/)
    .map((label) => label.trim().replace(/^#/, '').toLowerCase())
    .filter((label) => /^[a-z0-9][a-z0-9_.-]*$/.test(label) && !reservedLabelNames.has(label)))]
}

function reservedLabelInput(value: string) {
  return value
    .split(/[\s,]+/)
    .map((label) => label.trim().replace(/^#/, '').toLowerCase())
    .find((label) => reservedLabelNames.has(label))
}

function HiddenAuthorBadge() {
  return (
    <span
      aria-label="Author hidden for guests"
      className="grid size-7 shrink-0 place-items-center overflow-hidden rounded-full border border-border bg-input text-[10px] font-bold text-text-muted shadow-sm shadow-shadow"
      title="Author hidden for guests"
    >
      <span aria-hidden className="select-none blur-[2px]">ID</span>
    </span>
  )
}

export function KanbanCardDialog({
  card,
  editable,
  availableLabels,
  onClose,
  onSave,
  onAddComment,
  onUpdateComment,
  onDeleteComment,
  open,
  showAssignees,
  users,
}: {
  card: Card
  editable: boolean
  availableLabels: string[]
  onClose: () => void
  onSave: (patch: Partial<Card>) => void
  onAddComment?: (body: string) => Promise<void>
  onUpdateComment?: (commentId: string, body: string) => Promise<void>
  onDeleteComment?: (commentId: string) => Promise<void>
  open: boolean
  showAssignees: boolean
  users: string[]
}) {
  const isGuestMode = useGuestMode()
  const backdropPointerDown = useRef(false)
  const [title, setTitle] = useState(card.title)
  const [description, setDescription] = useState(card.description ?? '')
  const [priority, setPriority] = useState<CardPriority | undefined>(card.priority)
  const [dueAt, setDueAt] = useState<string | undefined>(card.dueAt);
  const [cardType, setCardType] = useState<CardType>(card.type ?? 'task')
  const [assignees, setAssignees] = useState<string[]>(card.assignees ?? [])
  const [labels, setLabels] = useState((card.labels ?? []).join(', '))
  const [labelError, setLabelError] = useState('')
  const [commentBody, setCommentBody] = useState('')
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null)
  const [editingCommentBody, setEditingCommentBody] = useState('')
  const [commentBusy, setCommentBusy] = useState(false)
  const labelOptions = [...new Set(availableLabels)].filter((label) => !reservedLabelNames.has(label)).sort((a, b) => a.localeCompare(b))
  const comments = [...(card.comments ?? [])].sort((left, right) => {
    const leftTime = new Date(left.updatedAt ?? left.createdAt).getTime()
    const rightTime = new Date(right.updatedAt ?? right.createdAt).getTime()
    return (Number.isNaN(rightTime) ? 0 : rightTime) - (Number.isNaN(leftTime) ? 0 : leftTime)
  })

  useEffect(() => {
    if (!open) return
    setTitle(card.title)
    setDescription(card.description ?? '')
    setPriority(card.priority)
    setCardType(card.type ?? 'task')
    setAssignees(card.assignees ?? [])
    setLabels((card.labels ?? []).join(', '))
    setLabelError('')
    setCommentBody('')
    setEditingCommentId(null)
    setEditingCommentBody('')
  }, [card, open])

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose, open])

  if (!open) return null

  const toggleAssignee = (username: string) => {
    setAssignees((current) => (current.includes(username) ? current.filter((assignee) => assignee !== username) : [...current, username]))
  }

  const addExistingLabel = (label: string) => {
    if (!label) return
    if (reservedLabelNames.has(label)) {
      setLabelError(`"${label}" is reserved for priority. Use the priority field instead.`)
      return
    }
    const nextLabels = parseLabelInput(labels)
    if (!nextLabels.includes(label)) nextLabels.push(label)
    setLabels(nextLabels.join(', '))
    setLabelError('')
  }

  const save = () => {
    if (!editable) return
    const cleanTitle = title.trim().replace(/\s+/g, ' ')
    if (!cleanTitle) return
    const reservedLabel = reservedLabelInput(labels)
    if (reservedLabel) {
      setLabelError(`"${reservedLabel}" is reserved for priority. Use the priority field instead.`)
      return
    }
    onSave({
      title: cleanTitle,
      description: description.trimEnd() || undefined,
      priority,
      dueAt: dueAt,
      type: cardType,
      assignees,
      labels: parseLabelInput(labels),
    })
    onClose()
  }

  const addComment = async () => {
    const body = commentBody.trim()
    if (!editable || !body || !onAddComment) return
    setCommentBusy(true)
    try {
      await onAddComment(body)
      setCommentBody('')
    } finally {
      setCommentBusy(false)
    }
  }

  const saveComment = async (commentId: string) => {
    const body = editingCommentBody.trim()
    if (!editable || !body || !onUpdateComment) return
    setCommentBusy(true)
    try {
      await onUpdateComment(commentId, body)
      setEditingCommentId(null)
      setEditingCommentBody('')
    } finally {
      setCommentBusy(false)
    }
  }

  const deleteComment = async (commentId: string) => {
    if (!editable || !onDeleteComment) return
    setCommentBusy(true)
    try {
      await onDeleteComment(commentId)
    } finally {
      setCommentBusy(false)
    }
  }

  const formatCommentTime = (comment: TaskComment) => {
    const date = new Date(comment.updatedAt ?? comment.createdAt)
    const label = Number.isNaN(date.getTime())
      ? (comment.updatedAt ?? comment.createdAt)
      : date.toLocaleString('en-US', {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      }).replace(/:(\d{2})\s/, '.$1 ')
    return comment.updatedAt ? `${label} edited` : label
  }

  const splitDue = (due?: string) => {
    const [date = '', time = ''] = due?.split('T') ?? []
    return { date, time }
  }

  const joinDue = (date: string, time: string) => (time ? `${date}T${time}` : date)
  const { date: dueDate, time: dueTime } = splitDue(dueAt)

  function addDaysLocal(days: number): string {
    const d = new Date()
    d.setDate(d.getDate() + days)
    const yyyy = d.getFullYear()
    const mm = String(d.getMonth() + 1).padStart(2, '0')
    const dd = String(d.getDate()).padStart(2, '0')
    return `${yyyy}-${mm}-${dd}` // local date, not toISOString() (that's UTC)
  }
  const quickPicks = [
    { value: 'today', label: 'Today', days: 0 },
    { value: 'tomorrow', label: 'Tomorrow', days: 1 },
    { value: 'in 2 Days', label: 'In 2 Days', days: 2 },
    { value: 'in 1 Week', label: 'In 1 Week', days: 7 },
    { value: 'in 2 Weeks', label: 'In 2 Weeks', days: 14 },
    { value: 'in 1 Month', label: 'In 1 Month', days: 31 },
    { value: 'in 2 Months', label: 'In 2 Months', days: 62 },
    { value: 'in 1 Year', label: 'In 1 Year', days: 365 },
  ]

  return createPortal(
    <div
      className="fixed inset-0 z-50 grid place-items-start overflow-y-auto bg-overlay p-3 sm:p-6"
      onPointerDown={(event) => {
        backdropPointerDown.current = event.target === event.currentTarget
      }}
      onPointerUp={(event) => {
        if (backdropPointerDown.current && event.target === event.currentTarget) onClose()
        backdropPointerDown.current = false
      }}
    >
      <section
        aria-modal="true"
        className="mx-auto mt-8 flex max-h-[calc(100dvh-4rem)] w-full max-w-3xl flex-col overflow-hidden rounded-md border border-border bg-input shadow-lg shadow-heavy"
        role="dialog"
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border bg-panel px-4 py-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">Task editor</p>
            <h2 className="truncate text-lg font-semibold text-text">{card.id ? `[${card.id}] ` : ''}{card.title}</h2>
          </div>
          <button
            aria-label="Close task editor"
            className="grid size-9 shrink-0 place-items-center rounded-md text-text-muted transition hover:bg-accent/10 hover:text-text"
            onClick={onClose}
            type="button"
          >
            <X size={18} />
          </button>


        </header>

        <div className="workspace-scroll min-h-0 flex-1 overflow-y-auto p-4">
          {card.id && <div className="mb-3 inline-flex rounded-full border border-accent/35 bg-accent/10 px-2.5 py-1 text-xs font-semibold text-accent">{card.id}</div>}

          <label className="mb-4 grid gap-1.5 text-sm font-medium text-text">
            Name
            <input
              autoFocus
              className="rounded-md border border-border bg-card px-3 py-2 text-base text-text outline-none transition focus:border-accent disabled:opacity-70"
              disabled={!editable}
              onChange={(event) => setTitle(event.target.value)}
              value={title}
            />
          </label>

          <div className="mb-4 grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5 text-sm font-medium text-text">
              Type
              <div className="flex rounded-md border border-border bg-card p-0.5">
                {cardTypeOptions.map((option) => (
                  <button
                    key={option.value}
                    className={`flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded px-2 py-1.5 text-sm font-normal transition disabled:cursor-default ${cardType === option.value ? 'bg-accent/15 text-text' : 'text-text-muted hover:text-text'}`}
                    disabled={!editable}
                    onClick={() => setCardType(option.value)}
                    type="button"
                  >
                    <CardTypeIcon className="size-4" type={option.value} />
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="grid gap-1.5 text-sm font-medium text-text">
              Priority
              <div className="flex items-center gap-2">
                <span
                  aria-hidden
                  className={`inline-block size-3 shrink-0 rounded-full ${priorityColor(priority)}`}
                />
                <select
                  className="min-w-0 flex-1 rounded-md border border-border bg-card px-3 py-2 text-sm font-normal text-text outline-none transition focus:border-accent disabled:opacity-70"
                  disabled={!editable}
                  onChange={(event) => setPriority(event.target.value === 'none' ? undefined : event.target.value as CardPriority)}
                  value={priority ?? 'none'}
                >
                  {priorityOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </div>
            </label>

            <div className="grid gap-1.5 text-sm font-medium text-text sm:col-span-3">
              <div className="flex h-5 items-center gap-1">
                <span>Due Date</span>
                {editable && dueAt && (
                  <button
                    type="button"
                    aria-label="Clear due date"
                    title="Clear due date"
                    className="rounded p-0.5 text-text/40 transition hover:text-text focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    onClick={() => setDueAt(undefined)}
                  >
                    (Clear)
                  </button>
                )}
              </div>

              <div className={`grid gap-2 ${editable ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>

                {editable && (
                  <select
                    aria-label="Due date shortcuts"
                    className="rounded-md border border-border bg-card px-3 py-2 text-base text-text outline-none transition focus:border-accent"
                    onChange={(event) => {
                      const pick = quickPicks.find((p) => p.value === event.target.value)
                      if (pick) setDueAt(joinDue(addDaysLocal(pick.days), dueTime))
                    }}
                    value={
                      dueDate
                        ? quickPicks.find((p) => addDaysLocal(p.days) === dueDate)?.value ?? ''
                        : ''
                    }
                  >
                    <option value="" disabled>Quick Pick</option>
                    {quickPicks.map((p) => (
                      <option key={p.value} value={p.value}>{p.label}</option>
                    ))}
                  </select>
                )}

                <input
                  type="date"
                  aria-label="Due date"
                  className="rounded-md border border-border bg-card px-3 py-2 text-base text-text outline-none transition focus:border-accent disabled:opacity-70"
                  disabled={!editable}
                  onChange={(event) => {
                    const date = event.target.value
                    if (!date) {
                      setDueAt(undefined)
                      return
                    }
                    setDueAt(joinDue(date, dueTime)) // preserve time if one was picked
                  }}
                  value={dueDate}
                />

                <input
                  type="time"
                  aria-label="Due time"
                  className="rounded-md border border-border bg-card px-3 py-2 text-base text-text outline-none transition focus:border-accent disabled:opacity-70"
                  disabled={!editable}
                  onChange={(event) => {
                    const time = event.target.value.slice(0, 5) // guard against HH:mm:ss
                    setDueAt(joinDue(dueDate || addDaysLocal(0), time)) // empty time -> date-only
                  }}
                  value={dueTime}
                />
              </div>

              {dueTime && ( //remove once timezones are added
                <p className="text-xs font-normal text-text/60">
                  Timezones are not currently supported, time will display as the same time for everyone viewing this page.
                </p>
              )}
            </div>

            {showAssignees && (
              <div className="grid gap-1.5 text-sm font-small text-text sm:col-span-2">
                Assignees
                {users.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {users.map((username) => {
                      const selected = assignees.includes(username)
                      return (
                        <button
                          key={username}
                          className={`flex items-center gap-1.5 rounded-full border px-2 py-1 text-xs font-normal transition disabled:cursor-default ${selected ? 'border-accent bg-accent/15 text-text' : 'border-border text-text-muted hover:border-accent hover:text-text'}`}
                          disabled={!editable}
                          onClick={() => toggleAssignee(username)}
                          type="button"
                        >
                          <UserIconBadge username={username} className="size-5" />
                          <span>{username}</span>
                          {selected && <Check size={12} className="text-accent" />}
                        </button>
                      )
                    })}
                  </div>
                ) : (
                  <p className="text-sm font-normal text-text-muted">No users found.</p>
                )}
              </div>
            )}
          </div>

          <label className="mb-4 grid gap-1.5 text-sm font-medium text-text">
            Labels / sprint
            {labelOptions.length > 0 && (
              <select
                className="rounded-md border border-border bg-card px-3 py-2 text-sm text-text outline-none transition focus:border-accent disabled:opacity-70"
                disabled={!editable}
                onChange={(event) => {
                  addExistingLabel(event.target.value)
                  event.target.value = ''
                }}
                value=""
              >
                <option value="">Add existing label...</option>
                {labelOptions.map((label) => <option key={label} value={label}>#{label}</option>)}
              </select>
            )}
            <input
              className={`rounded-md border bg-card px-3 py-2 text-sm text-text outline-none transition focus:border-accent disabled:opacity-70 ${labelError ? 'border-danger' : 'border-border'}`}
              disabled={!editable}
              onChange={(event) => {
                setLabels(event.target.value)
                if (labelError) setLabelError('')
              }}
              placeholder="sprint-06, demo-build"
              value={labels}
            />
            <span className="text-xs font-normal text-text-muted">Use comma or space separated labels. Priority labels stay in the priority field.</span>
            {labelError && <span className="text-xs font-normal text-danger">{labelError}</span>}
          </label>

          <div className="mb-2 text-sm font-medium text-text">Description</div>
          <div className="overflow-hidden rounded-md border border-border bg-card p-2">
            <Suspense fallback={<div className="grid min-h-[260px] place-items-center text-sm text-text-muted">Loading editor...</div>}>
              <BlockEditor
                className="min-h-[260px] w-full"
                editable={editable}
                onChange={setDescription}
                value={description}
              />
            </Suspense>
          </div>

          <section className="mt-5 border-t border-border pt-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-text">Comments</h3>
              <span className="text-xs text-text-muted">{comments.length.toLocaleString()} total</span>
            </div>
            <div className="space-y-3">
              {comments.map((comment) => {
                const authorHidden = isGuestMode && !comment.author
                const authorLabel = comment.author || 'Unknown author'
                return (
                  <article key={comment.id} className="rounded-md border border-border bg-card p-3">
                    <div className="mb-2 flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2">
                        {authorHidden ? (
                          <HiddenAuthorBadge />
                        ) : (
                          <UserIconBadge username={authorLabel} className="size-7 shrink-0" title={`Comment by ${authorLabel}`} />
                        )}
                        <div className="min-w-0">
                          {authorHidden ? (
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="truncate text-sm font-medium text-text">Author hidden</span>
                              <span className="shrink-0 rounded-full border border-border bg-input px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-text-muted">Guest view</span>
                            </div>
                          ) : (
                            <div className="truncate text-sm font-medium text-text">{authorLabel}</div>
                          )}
                          <div className="text-xs text-text-muted">{formatCommentTime(comment)}</div>
                        </div>
                      </div>
                      {editable && (
                        <span className="flex shrink-0 gap-2 text-xs">
                          <button className="text-accent hover:underline disabled:opacity-60" disabled={commentBusy} onClick={() => { setEditingCommentId(comment.id); setEditingCommentBody(comment.body) }} type="button">Edit</button>
                          <button className="text-danger hover:underline disabled:opacity-60" disabled={commentBusy} onClick={() => deleteComment(comment.id)} type="button">Remove</button>
                        </span>
                      )}
                    </div>
                    {editingCommentId === comment.id ? (
                      <div className="grid gap-2">
                        <textarea
                          className="min-h-24 rounded-md border border-border bg-input px-3 py-2 text-sm text-text outline-none transition focus:border-accent"
                          disabled={commentBusy}
                          onChange={(event) => setEditingCommentBody(event.target.value)}
                          value={editingCommentBody}
                        />
                        <div className="flex justify-end gap-2">
                          <Button onClick={() => { setEditingCommentId(null); setEditingCommentBody('') }} type="button">Cancel</Button>
                          <Button disabled={commentBusy || !editingCommentBody.trim()} onClick={() => saveComment(comment.id)} type="button" variant="primary">Save</Button>
                        </div>
                      </div>
                    ) : (
                      <MarkdownPreview content={comment.body} compact frameless />
                    )}
                  </article>
                )
              })}
              {!comments.length && <p className="rounded-md border border-dashed border-border p-3 text-sm text-text-muted">No comments yet.</p>}
            </div>
            {editable && onAddComment && (
              <div className="mt-3 grid gap-2">
                <textarea
                  className="min-h-24 rounded-md border border-border bg-card px-3 py-2 text-sm text-text outline-none transition focus:border-accent disabled:opacity-70"
                  disabled={commentBusy}
                  onChange={(event) => setCommentBody(event.target.value)}
                  placeholder="Add a comment"
                  value={commentBody}
                />
                <div className="flex justify-end">
                  <Button disabled={commentBusy || !commentBody.trim()} onClick={addComment} type="button" variant="primary">Add comment</Button>
                </div>
              </div>
            )}
          </section>
        </div>

        <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-border bg-panel px-4 py-3">
          <Button onClick={onClose}>{editable ? 'Cancel' : 'Close'}</Button>
          {editable && <Button onClick={save} variant="primary">Save task</Button>}
        </footer>
      </section>
    </div>,
    document.body,
  )
}
