import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Bot, Calendar, X } from 'lucide-react'
import type { CardPriority, CardType, KanbanCard as Card, KanbanColumn, TaskComment } from '../../lib/api'
import { cardTypeLabel, cardTypeOptions } from '../../lib/cardType'
import { addDaysLocal, dueQuickPicks, joinDueAt, splitDueAt } from '../../lib/dueDate'
import { isDoneColumn } from '../../lib/kanban'
import { priorityColor } from '../../lib/priority'
import { useGuestMode } from '../../lib/store'
import { MarkdownPreview } from '../editor/MarkdownPreview'
import { formatShortAge } from '../../lib/age'
import { AgentBadge } from '../ui/AgentBadge'
import { Button } from '../ui/Button'
import { UserIconBadge } from '../ui/AssigneeBadges'
import { CardTypeIcon } from '../ui/CardTypeIcon'
import { SelectMenu } from '../ui/SelectMenu'
import { ZoneHeader } from '../ui/ZoneHeader'

const BlockEditor = lazy(() => import('../editor/BlockEditor').then((module) => ({ default: module.BlockEditor })))

const priorityOptions: Array<{ value: CardPriority | 'none'; label: string }> = [
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
  { value: 'none', label: 'No priority' },
]

const reservedLabelNames = new Set(['high', 'medium', 'low'])

function splitLabelInput(value: string) {
  return value
    .split(/[\s,]+/)
    .map((label) => label.trim().replace(/^#/, '').toLowerCase())
    .filter(Boolean)
}

function reservedLabelError(label: string) {
  return `"${label}" is reserved for priority. Use the priority pill instead.`
}

const pill = 'inline-flex min-h-7 items-center gap-1.5 rounded-full border-2 border-edge bg-card px-2.5 text-xs font-semibold text-text transition'

function HiddenAuthorBadge() {
  return (
    <span
      aria-label="Author hidden for guests"
      className="grid size-6 shrink-0 place-items-center overflow-hidden rounded-full border border-border bg-input text-[9px] font-bold text-text-muted"
      title="Author hidden for guests"
    >
      <span aria-hidden className="select-none blur-[2px]">ID</span>
    </span>
  )
}

function fullDate(iso: string) {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })
}

export function KanbanCardDialog({
  card,
  editable,
  availableLabels,
  columns,
  columnIndex,
  onClose,
  onSave,
  onMoveColumn,
  onDismissWaiting,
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
  columns?: KanbanColumn[]
  columnIndex?: number
  onClose: () => void
  onSave: (patch: Partial<Card>) => void
  onMoveColumn?: (targetColumnIndex: number) => void
  onDismissWaiting?: () => void
  onAddComment?: (body: string, clearWaiting?: boolean) => Promise<void>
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
  const [summary, setSummary] = useState(card.summary ?? '')
  const [agent, setAgent] = useState(card.agent ?? card.startedBy ?? '')
  const [editingAgent, setEditingAgent] = useState(false)
  const [priority, setPriority] = useState<CardPriority | undefined>(card.priority)
  const [dueAt, setDueAt] = useState<string | undefined>(card.dueAt)
  const [cardType, setCardType] = useState<CardType>(card.type ?? 'task')
  const [assignees, setAssignees] = useState<string[]>(card.assignees ?? [])
  const [labels, setLabels] = useState<string[]>(card.labels ?? [])
  const [tagDraft, setTagDraft] = useState('')
  const [labelError, setLabelError] = useState('')
  const [commentBody, setCommentBody] = useState('')
  const [waitingReply, setWaitingReply] = useState('')
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null)
  const [editingCommentBody, setEditingCommentBody] = useState('')
  const [commentBusy, setCommentBusy] = useState(false)
  const labelOptions = [...new Set(availableLabels)].filter((label) => !reservedLabelNames.has(label) && !labels.includes(label)).sort((a, b) => a.localeCompare(b))
  // Oldest first, keyed on creation so an edit does not reorder the thread.
  const comments = [...(card.comments ?? [])].sort((left, right) => {
    const leftTime = Date.parse(left.createdAt)
    const rightTime = Date.parse(right.createdAt)
    return (Number.isNaN(leftTime) ? 0 : leftTime) - (Number.isNaN(rightTime) ? 0 : rightTime)
  })
  const column = columns && columnIndex !== undefined ? columns[columnIndex] : undefined
  const inDone = Boolean(card.completedAt) || (column ? isDoneColumn(column) : false)
  const datalistId = `card-labels-${card.uid ?? card.id ?? 'new'}`

  useEffect(() => {
    if (!open) return
    setTitle(card.title)
    setDescription(card.description ?? '')
    setSummary(card.summary ?? '')
    setAgent(card.agent ?? card.startedBy ?? '')
    setEditingAgent(false)
    setPriority(card.priority)
    setDueAt(card.dueAt)
    setCardType(card.type ?? 'task')
    setAssignees(card.assignees ?? [])
    setLabels(card.labels ?? [])
    setTagDraft('')
    setLabelError('')
    setCommentBody('')
    setWaitingReply('')
    setEditingCommentId(null)
    setEditingCommentBody('')
  }, [card, open])

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault() // tells a sheet underneath to stay open
      onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose, open])

  if (!open) return null

  // Merges typed tags into the chip list. Returns null when a reserved or invalid tag blocks it.
  const mergeTags = (value: string) => {
    const tags = splitLabelInput(value)
    const reserved = tags.find((tag) => reservedLabelNames.has(tag))
    if (reserved) {
      setLabelError(reservedLabelError(reserved))
      return null
    }
    const invalid = tags.find((tag) => !/^[a-z0-9][a-z0-9_.-]*$/.test(tag))
    if (invalid) {
      setLabelError(`"${invalid}" is not a valid tag. Use letters, numbers, dot, dash or underscore.`)
      return null
    }
    setLabelError('')
    return [...new Set([...labels, ...tags])]
  }

  const commitTagDraft = () => {
    if (!tagDraft.trim()) return
    const next = mergeTags(tagDraft)
    if (!next) return
    setLabels(next)
    setTagDraft('')
  }

  const save = () => {
    if (!editable) return
    const cleanTitle = title.trim().replace(/\s+/g, ' ')
    if (!cleanTitle) return
    const nextLabels = tagDraft.trim() ? mergeTags(tagDraft) : labels
    if (!nextLabels) return
    onSave({
      title: cleanTitle,
      description: description.trimEnd() || undefined,
      summary: summary.trim() || undefined,
      agent: agent.trim() || undefined,
      priority,
      dueAt,
      type: cardType,
      assignees,
      labels: nextLabels,
    })
    onClose()
  }

  const runComment = async (task: () => Promise<void>) => {
    setCommentBusy(true)
    try {
      await task()
    } finally {
      setCommentBusy(false)
    }
  }

  const replyToWaiting = () => {
    const body = waitingReply.trim()
    if (!editable || !body || !onAddComment) return
    void runComment(async () => {
      await onAddComment(body, true)
      setWaitingReply('')
    })
  }

  const addComment = () => {
    const body = commentBody.trim()
    if (!editable || !body || !onAddComment) return
    void runComment(async () => {
      await onAddComment(body, Boolean(card.waiting))
      setCommentBody('')
    })
  }

  const saveComment = (commentId: string) => {
    const body = editingCommentBody.trim()
    if (!editable || !body || !onUpdateComment) return
    void runComment(async () => {
      await onUpdateComment(commentId, body)
      setEditingCommentId(null)
      setEditingCommentBody('')
    })
  }

  const deleteComment = (commentId: string) => {
    if (!editable || !onDeleteComment) return
    void runComment(() => onDeleteComment(commentId))
  }

  const commentStamp = (comment: TaskComment) => `${formatShortAge(comment.createdAt)}${comment.updatedAt ? ' · edited' : ''}`
  const canMove = editable && columns && columns.length > 1 && columnIndex !== undefined && onMoveColumn
  const unassignedUsers = users.filter((username) => !assignees.includes(username))

  return createPortal(
    <div
      className="fixed inset-0 z-50 grid place-items-start overflow-y-auto bg-overlay p-3 font-sans text-text backdrop-blur-[2px] sm:p-6"
      onPointerDown={(event) => {
        backdropPointerDown.current = event.target === event.currentTarget
      }}
      onPointerUp={(event) => {
        if (backdropPointerDown.current && event.target === event.currentTarget) onClose()
        backdropPointerDown.current = false
      }}
    >
      <section
        aria-label={card.title}
        aria-modal="true"
        className="relative mx-auto mt-6 mb-2 flex max-h-[calc(100dvh-3rem)] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border-[3px] border-hero-edge bg-card shadow-hard-lg"
        role="dialog"
      >
        <ZoneHeader className="px-4 py-2 sm:px-7" count={card.id || undefined} dot={cardType === 'bug' ? 'bg-danger' : 'bg-accent'} title={cardTypeLabel(cardType)}>
          <button
            aria-label="Close task"
            className="grid size-8 shrink-0 place-items-center rounded-full border-[1.5px] border-edge bg-card text-text-muted transition hover:text-text-heading"
            onClick={onClose}
            type="button"
          >
            <X size={16} />
          </button>
        </ZoneHeader>

        <div className="workspace-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-5 pt-4 sm:px-7 sm:pt-6">
          {/* Metadata pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {canMove ? (
              <SelectMenu
                ariaLabel="Column"
                onChange={(value) => onMoveColumn(Number(value))}
                options={columns.map((option, index) => ({ value: String(index), label: option.title }))}
                value={String(columnIndex)}
              />
            ) : column ? (
              <span className={pill}>{column.title}</span>
            ) : null}

            <button
              className={`${pill} ${cardType === 'bug' ? 'border-danger/50 text-danger' : ''} enabled:hover:border-accent disabled:cursor-default`}
              disabled={!editable}
              onClick={() => setCardType(cardTypeOptions.find((option) => option.value !== cardType)?.value ?? 'task')}
              title={editable ? 'Switch task or bug' : undefined}
              type="button"
            >
              <CardTypeIcon className="size-3.5" type={cardType} />
              {cardTypeLabel(cardType)}
            </button>

            <SelectMenu
              ariaLabel="Priority"
              disabled={!editable}
              onChange={(value) => setPriority(value === 'none' ? undefined : value as CardPriority)}
              options={priorityOptions.map((option) => ({
                value: option.value,
                label: option.label,
                dotClass: priorityColor(option.value === 'none' ? undefined : option.value),
              }))}
              value={priority ?? 'none'}
            />

            {!isGuestMode && (
              editingAgent && editable ? (
                <input
                  aria-label="Agent identifier"
                  autoFocus
                  className="min-h-7 w-32 rounded-full border-[1.5px] border-accent bg-input px-2.5 font-mono text-[11px] text-text outline-none placeholder:text-text-muted"
                  onBlur={() => setEditingAgent(false)}
                  onChange={(event) => setAgent(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === 'Escape') {
                      event.preventDefault()
                      event.stopPropagation()
                      setEditingAgent(false)
                    }
                  }}
                  placeholder="claude, codex..."
                  value={agent}
                />
              ) : agent.trim() ? (
                <span className="inline-flex items-center gap-1">
                  <button
                    className="rounded-full"
                    disabled={!editable}
                    onClick={() => setEditingAgent(true)}
                    title={editable ? 'Change agent' : undefined}
                    type="button"
                  >
                    <AgentBadge name={agent} />
                  </button>
                  {editable && (
                    <button
                      aria-label="Clear agent"
                      className="grid size-5 place-items-center rounded-full text-text-muted hover:bg-surface-hover hover:text-text"
                      onClick={() => setAgent('')}
                      type="button"
                    >
                      <X size={11} />
                    </button>
                  )}
                </span>
              ) : editable ? (
                <button
                  className="inline-flex min-h-7 items-center gap-1 rounded-full border-[1.5px] border-dashed border-edge px-2.5 font-mono text-[11px] text-text-muted transition hover:border-accent hover:text-text"
                  onClick={() => setEditingAgent(true)}
                  type="button"
                >
                  <Bot size={11} /> + agent
                </button>
              ) : null
            )}

            {labels.map((label) => (
              <span key={label} className="inline-flex min-h-7 items-center gap-1 rounded-full bg-surface px-2.5 font-mono text-[11px] font-medium text-text-muted">
                #{label}
                {editable && (
                  <button aria-label={`Remove tag ${label}`} className="-mr-1 grid size-4 place-items-center rounded-full hover:bg-surface-hover hover:text-text" onClick={() => setLabels((current) => current.filter((item) => item !== label))} type="button">
                    <X size={10} />
                  </button>
                )}
              </span>
            ))}
            {editable && (
              <>
                <input
                  aria-label="Add tag"
                  className={`min-h-7 w-20 rounded-full border-[1.5px] border-dashed bg-transparent px-2.5 font-mono text-[11px] text-text outline-none placeholder:text-text-muted focus:w-32 focus:border-solid focus:border-accent ${labelError ? 'border-danger' : 'border-edge'} transition-[width]`}
                  list={datalistId}
                  onBlur={commitTagDraft}
                  onChange={(event) => {
                    setTagDraft(event.target.value)
                    if (labelError) setLabelError('')
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ',') {
                      event.preventDefault()
                      commitTagDraft()
                    } else if (event.key === 'Backspace' && !tagDraft && labels.length) {
                      setLabels((current) => current.slice(0, -1))
                    }
                  }}
                  placeholder="+ tag"
                  value={tagDraft}
                />
                <datalist id={datalistId}>
                  {labelOptions.map((label) => <option key={label} value={label} />)}
                </datalist>
              </>
            )}

            {showAssignees && (
              <>
                {assignees.map((username) => (
                  <span key={username} className="inline-flex min-h-7 items-center gap-1.5 rounded-full border-[1.5px] border-accent/40 bg-accent-soft py-0.5 pl-0.5 pr-2.5 text-xs font-medium text-text">
                    <UserIconBadge username={username} className="size-5" />
                    {username}
                    {editable && (
                      <button aria-label={`Unassign ${username}`} className="-mr-1 grid size-4 place-items-center rounded-full text-text-muted hover:bg-surface-hover hover:text-text" onClick={() => setAssignees((current) => current.filter((item) => item !== username))} type="button">
                        <X size={10} />
                      </button>
                    )}
                  </span>
                ))}
                {editable && unassignedUsers.length > 0 && (
                  <SelectMenu
                    ariaLabel="Assign"
                    buttonClassName="border-dashed text-text-muted"
                    onChange={(username) => {
                      if (username) setAssignees((current) => [...current, username])
                    }}
                    options={unassignedUsers.map((username) => ({ value: username, label: `@${username}` }))}
                    placeholder="+ assign"
                    value=""
                  />
                )}
              </>
            )}
          </div>
          {labelError && <p className="mt-1.5 text-xs text-danger">{labelError}</p>}

          {/* Due date bar (themed SelectMenu quick-pick + wall-clock date & optional time) */}
          {(editable || dueAt) && (() => {
            const { date: dueDate, time: dueTime } = splitDueAt(dueAt)
            const matchedQuick = dueDate ? dueQuickPicks.find((pick) => addDaysLocal(pick.days) === dueDate)?.value ?? '' : ''
            const dateInputClass = 'min-h-7 rounded-full border-[1.5px] border-edge bg-input px-2.5 font-mono text-[11px] font-medium text-text outline-none transition focus:border-accent disabled:opacity-70'
            return (
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-text-muted">
                  <Calendar size={12} className="text-accent" /> Due
                </span>
                {editable && (
                  <SelectMenu
                    ariaLabel="Due date shortcuts"
                    buttonClassName="text-text-muted"
                    onChange={(value) => {
                      const pick = dueQuickPicks.find((item) => item.value === value)
                      if (pick) setDueAt(joinDueAt(addDaysLocal(pick.days), dueTime))
                    }}
                    options={dueQuickPicks.map((pick) => ({ value: pick.value, label: pick.label }))}
                    placeholder="Quick pick"
                    value={matchedQuick}
                  />
                )}
                <input
                  aria-label="Due date"
                  className={dateInputClass}
                  disabled={!editable}
                  onChange={(event) => {
                    const date = event.target.value
                    setDueAt(date ? joinDueAt(date, dueTime) : undefined)
                  }}
                  type="date"
                  value={dueDate}
                />
                {(editable || dueTime) && (
                  <input
                    aria-label="Due time"
                    className={dateInputClass}
                    disabled={!editable}
                    onChange={(event) => {
                      const time = event.target.value.slice(0, 5)
                      setDueAt(joinDueAt(dueDate || addDaysLocal(0), time))
                    }}
                    type="time"
                    value={dueTime}
                  />
                )}
                {editable && dueAt && (
                  <button
                    aria-label="Clear due date"
                    className="inline-flex min-h-7 items-center gap-1 rounded-full border-[1.5px] border-edge bg-surface px-2.5 font-mono text-[11px] font-semibold text-text-muted transition hover:border-danger hover:text-danger"
                    onClick={() => setDueAt(undefined)}
                    type="button"
                  >
                    <X size={11} /> Clear
                  </button>
                )}
                {dueTime && (
                  <span className="w-full text-[11px] text-text-muted">
                    Wall-clock time (same time shown for all viewers).
                  </span>
                )}
              </div>
            )
          })()}

          {/* Agent question */}
          {card.waiting && (
            <div className="mt-4 rounded-3xl border-[2.5px] border-note-amber-edge bg-note-amber px-4 py-3 shadow-hard">
              <div className="flex items-baseline justify-between gap-2 border-b-[1.5px] border-inline-rule pb-1.5 text-[11px] font-bold uppercase tracking-wider text-on-amber">
                <span>Needs your answer</span>
                <span className="font-mono font-medium normal-case">
                  {card.waiting.by ? `${card.waiting.by} · ` : ''}
                  {formatShortAge(card.waiting.at)}
                </span>
              </div>
              <p className="mt-1 font-display text-base font-semibold leading-snug text-text-heading">{card.waiting.question}</p>
              {editable && (onAddComment || onDismissWaiting) && (
                <div className="mt-2.5 flex flex-wrap items-stretch gap-2">
                  {onAddComment && (
                    <>
                      <input
                        aria-label="Answer"
                        className="min-w-0 flex-1 basis-48 rounded-full border-[1.5px] border-note-amber-edge bg-input px-3.5 py-1.5 text-sm text-text outline-none placeholder:text-text-muted focus:border-accent"
                        disabled={commentBusy}
                        onChange={(event) => setWaitingReply(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault()
                            replyToWaiting()
                          }
                        }}
                        placeholder="Write answer..."
                        value={waitingReply}
                      />
                      <Button disabled={commentBusy || !waitingReply.trim()} onClick={replyToWaiting} type="button" variant="primary">
                        Reply
                      </Button>
                    </>
                  )}
                  {onDismissWaiting && (
                    <Button disabled={commentBusy} onClick={onDismissWaiting} type="button" variant="ghost">
                      Dismiss
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Title */}
          <input
            aria-label="Title"
            autoFocus={!card.waiting}
            className="mt-4 w-full border-b-2 border-transparent bg-transparent pb-1 font-display text-2xl font-bold leading-tight text-text-heading outline-none transition placeholder:text-text-muted focus:border-accent/50 disabled:opacity-100 sm:text-[1.7rem]"
            disabled={!editable}
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                save()
              }
            }}
            placeholder="Task title"
            value={title}
          />

          {/* Outcome summary: prominent once shipped or filled, quiet otherwise */}
          {inDone || summary ? (
            <label className="mt-3 flex items-center gap-2 rounded-2xl border-[1.5px] border-note-sage-edge bg-note-sage px-3.5 py-2">
              <span className="shrink-0 text-[11px] font-bold uppercase tracking-wider text-success">Outcome</span>
              <input
                className="min-w-0 flex-1 bg-transparent text-sm text-text outline-none placeholder:text-text-muted"
                disabled={!editable}
                onChange={(event) => setSummary(event.target.value)}
                placeholder="One line for the Shipped log"
                value={summary}
              />
            </label>
          ) : editable ? (
            <input
              aria-label="Outcome summary"
              className="mt-2 w-full bg-transparent text-sm text-text-muted outline-none placeholder:text-text-muted/70 focus:text-text"
              onChange={(event) => setSummary(event.target.value)}
              placeholder="+ Outcome summary"
              value={summary}
            />
          ) : null}

          {/* Description: the hero of the sheet */}
          <div className="mt-4 rounded-2xl border border-border bg-card p-2 sm:p-3">
            <Suspense fallback={<div className="grid min-h-[240px] place-items-center text-sm text-text-muted">Loading editor...</div>}>
              <BlockEditor
                className="min-h-[240px] w-full"
                editable={editable}
                onChange={setDescription}
                value={description}
              />
            </Suspense>
          </div>

          {/* Notes */}
          <section className="mt-6">
            <h3 className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-text-muted">
              Notes
              {comments.length > 0 && <span className="rounded-full bg-surface px-1.5 font-mono font-medium tabular-nums">{comments.length}</span>}
            </h3>
            {comments.length > 0 ? (
              <ol className="divide-y divide-border/70">
                {comments.map((comment) => {
                  const authorHidden = isGuestMode && !comment.author
                  const authorLabel = comment.author || 'Unknown author'
                  return (
                    <li key={comment.id} className="group flex gap-2.5 py-3">
                      {authorHidden ? <HiddenAuthorBadge /> : <UserIconBadge username={authorLabel} className="size-6 shrink-0" title={authorLabel} />}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline gap-2 text-xs">
                          <span className="truncate font-semibold text-text">{authorHidden ? 'Author hidden' : authorLabel}</span>
                          <span className="shrink-0 font-mono text-text-muted" title={fullDate(comment.updatedAt ?? comment.createdAt)}>{commentStamp(comment)}</span>
                          {editable && editingCommentId !== comment.id && (
                            <span className="ml-auto flex shrink-0 gap-1 transition sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100">
                              <button className="rounded-full px-2 py-0.5 text-text-muted hover:bg-surface-hover hover:text-text disabled:opacity-60" disabled={commentBusy} onClick={() => { setEditingCommentId(comment.id); setEditingCommentBody(comment.body) }} type="button">Edit</button>
                              <button className="rounded-full px-2 py-0.5 text-text-muted hover:bg-danger/10 hover:text-danger disabled:opacity-60" disabled={commentBusy} onClick={() => deleteComment(comment.id)} type="button">Delete</button>
                            </span>
                          )}
                        </div>
                        {editingCommentId === comment.id ? (
                          <div className="mt-1.5 grid gap-2">
                            <textarea
                              autoFocus
                              className="min-h-20 rounded-2xl border-[1.5px] border-edge bg-input px-3 py-2 text-sm text-text outline-none transition focus:border-accent"
                              disabled={commentBusy}
                              onChange={(event) => setEditingCommentBody(event.target.value)}
                              value={editingCommentBody}
                            />
                            <div className="flex justify-end gap-2">
                              <Button onClick={() => { setEditingCommentId(null); setEditingCommentBody('') }} type="button" variant="ghost">Cancel</Button>
                              <Button disabled={commentBusy || !editingCommentBody.trim()} onClick={() => saveComment(comment.id)} type="button" variant="primary">Save</Button>
                            </div>
                          </div>
                        ) : (
                          <div className="mt-0.5 text-sm">
                            <MarkdownPreview content={comment.body} compact frameless />
                          </div>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ol>
            ) : (
              <p className="py-2 text-sm text-text-muted">No notes yet.</p>
            )}
            {editable && onAddComment && (
              <div className="mt-2 flex items-end gap-2 rounded-2xl border-[1.5px] border-edge bg-input p-1.5 pl-3.5 transition focus-within:border-accent">
                <textarea
                  aria-label="Add note"
                  className="max-h-48 min-h-9 flex-1 resize-y bg-transparent py-1.5 text-sm text-text outline-none placeholder:text-text-muted"
                  disabled={commentBusy}
                  onChange={(event) => setCommentBody(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                      event.preventDefault()
                      addComment()
                    }
                  }}
                  placeholder="Add a note..."
                  rows={1}
                  value={commentBody}
                />
                <Button disabled={commentBusy || !commentBody.trim()} onClick={addComment} type="button" variant="primary">Add</Button>
              </div>
            )}
          </section>
        </div>

        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-card/60 px-4 py-3 sm:px-7">
          <div className="min-w-0 font-mono text-[11px] text-text-muted">
            {card.completedAt ? (
              <span>Shipped {card.completedBy ? `by ${card.completedBy} · ` : ''}{formatShortAge(card.completedAt)}</span>
            ) : card.startedAt ? (
              <span>Started {card.startedBy ? `by ${card.startedBy} · ` : ''}{formatShortAge(card.startedAt)}</span>
            ) : null}
          </div>
          <div className="ml-auto flex gap-2">
            <Button onClick={onClose} variant="ghost">{editable ? 'Cancel' : 'Close'}</Button>
            {editable && <Button onClick={save} variant="primary">Save</Button>}
          </div>
        </footer>
      </section>
    </div>,
    document.body,
  )
}
