import type { TaskInfo, TaskOverview } from './api'

const dayMs = 86_400_000
const time = (iso?: string) => Date.parse(iso ?? '') || 0

/** Splits a task overview into what needs an answer, what is running, and what shipped in the last 24 hours. */
export function briefingSections({ boards, tasks }: Pick<TaskOverview, 'boards' | 'tasks'>, inScope: (boardPath: string) => boolean = () => true, now = Date.now()) {
  const scoped = tasks.filter((task) => inScope(task.boardPath))
  const needsYou = scoped
    .filter((task) => task.waiting && !task.archived)
    .sort((a, b) => time(a.waiting?.at) - time(b.waiting?.at))
  const working = scoped
    .filter((task) => task.columnStatus === 'in_progress' && !task.waiting && !task.archived)
    .sort((a, b) => time(b.startedAt) - time(a.startedAt))
  // Archiving a card after it ships does not undo the work, so archived cards still count here.
  const shipped = scoped
    .filter((task) => task.columnStatus === 'done' && now - time(task.completedAt) < dayMs)
    .sort((a, b) => time(b.completedAt) - time(a.completedAt))

  const groups = new Map<string, { agent: string; tasks: TaskInfo[] }>()
  for (const task of working) {
    const agent = task.agent || task.startedBy || ''
    const group = groups.get(agent.toLowerCase()) ?? { agent, tasks: [] }
    group.tasks.push(task)
    groups.set(agent.toLowerCase(), group)
  }

  return { boardCount: boards.filter((board) => inScope(board.path)).length, needsYou, workingCount: working.length, workingGroups: [...groups.values()], shipped }
}
