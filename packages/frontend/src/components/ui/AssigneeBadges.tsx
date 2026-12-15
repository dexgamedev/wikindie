function initialsForUsername(username: string) {
  const clean = username.trim() || 'User'
  return clean
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('')
}

export function UserIconBadge({ username, className = 'size-5', title }: { username: string; className?: string; title?: string }) {
  return (
    <span
      className={`grid place-items-center rounded-full border border-card bg-accent-warm font-mono text-[10px] font-bold text-accent-foreground shadow-sm shadow-shadow ${className}`}
      title={title ?? `Assigned to ${username}`}
    >
      {initialsForUsername(username)}
    </span>
  )
}

export function AssigneeStack({ assignees, limit = 3, size = 'size-6', className = '' }: { assignees: string[]; limit?: number; size?: string; className?: string }) {
  if (!assignees.length) return null

  const visible = assignees.slice(0, limit)
  const hidden = assignees.length - visible.length

  return (
    <div className={`flex shrink-0 items-center -space-x-1.5 ${className}`}>
      {visible.map((assignee) => (
        <UserIconBadge key={assignee} username={assignee} className={size} />
      ))}
      {hidden > 0 && (
        <span className={`grid ${size} place-items-center rounded-full border border-border bg-input font-mono text-[10px] font-bold text-text-muted shadow-sm shadow-shadow`} title={`${hidden} more assignees`}>
          +{hidden}
        </span>
      )}
    </div>
  )
}
