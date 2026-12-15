import { Bot } from 'lucide-react'
import type { KanbanCard } from '../../lib/api'

const agentTones = [
  'border-note-amber-edge bg-note-amber text-on-amber',
  'border-note-sage-edge bg-note-sage text-on-sage',
  'border-info/70 bg-info/12 text-info',
  'border-danger/70 bg-danger/10 text-danger',
  'border-edge bg-surface text-text-heading',
] as const

function toneForAgent(name: string) {
  const lower = name.trim().toLowerCase()
  if (lower.includes('claude') || lower.includes('opus') || lower.includes('sonnet') || lower.includes('anthropic')) {
    return agentTones[0]
  }
  if (lower.includes('codex') || lower.includes('openai') || lower.includes('gpt')) {
    return agentTones[1]
  }
  if (lower.includes('cursor') || lower.includes('copilot') || lower.includes('windsurf')) {
    return agentTones[2]
  }
  if (lower.includes('gemini') || lower.includes('antigravity') || lower.includes('google')) {
    return agentTones[3]
  }
  let hash = 0
  for (let i = 0; i < lower.length; i += 1) hash = (hash * 31 + lower.charCodeAt(i)) >>> 0
  return agentTones[hash % agentTones.length]
}

export function cardAgentName(card: Pick<KanbanCard, 'agent' | 'startedBy' | 'completedBy' | 'waiting'>, mode: 'active' | 'waiting' | 'shipped' | 'any' = 'any') {
  if (mode === 'waiting') return card.waiting?.by || card.agent || card.startedBy || undefined
  if (mode === 'active') return card.agent || card.startedBy || undefined
  if (mode === 'shipped') return card.completedBy || card.agent || card.startedBy || undefined
  return card.agent || card.startedBy || card.waiting?.by || card.completedBy || undefined
}

export function AgentBadge({
  name,
  live = false,
  compact = false,
  className = '',
}: {
  name: string
  live?: boolean
  compact?: boolean
  className?: string
}) {
  const clean = name.trim()
  if (!clean) return null
  const tone = toneForAgent(clean)

  return (
    <span
      className={`inline-flex max-w-full items-center gap-1 rounded-full border-[1.5px] font-mono font-bold leading-none ${
        compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]'
      } ${tone} ${className}`}
      title={`Agent: ${clean}`}
    >
      {live ? (
        <span className="relative flex size-1.5 shrink-0">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-current opacity-60" />
          <span className="relative inline-flex size-1.5 rounded-full bg-current" />
        </span>
      ) : (
        <Bot size={compact ? 10 : 12} className="shrink-0 opacity-85" />
      )}
      <span className="truncate">{clean}</span>
    </span>
  )
}
