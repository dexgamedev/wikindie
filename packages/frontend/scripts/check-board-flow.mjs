// Guards the card lifecycle (only started work can ship) and the Briefing split.
// Run: node packages/frontend/scripts/check-board-flow.mjs
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const out = await build({
  stdin: {
    contents: "export { cardTargets } from './kanban'; export { briefingSections } from './briefing'",
    resolveDir: fileURLToPath(new URL('../src/lib', import.meta.url)),
  },
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
})
const { cardTargets, briefingSections } = await import(`data:text/javascript,${encodeURIComponent(out.outputFiles[0].text)}`)

const columns = (...statuses) => statuses.map((status) => ({ status }))
const full = columns('backlog', 'next', 'in_progress', 'done')
assert.deepEqual(cardTargets(full, 0), { promote: 1, start: 2 })
assert.deepEqual(cardTargets(full, 1), { start: 2, defer: 0 })
assert.deepEqual(cardTargets(full, 2), { ship: 3 })
assert.deepEqual(cardTargets(full, 3), {})
// No Next Up: a custom queue is the front of the line, and without one Backlog can only start.
assert.deepEqual(cardTargets(columns('backlog', 'custom', 'in_progress', 'done'), 0), { promote: 1, start: 2 })
assert.deepEqual(cardTargets(columns('backlog', 'in_progress', 'done'), 0), { promote: undefined, start: 1 })
assert.deepEqual(cardTargets(columns('next', 'done'), 0), { start: undefined, defer: undefined })

const now = Date.parse('2026-01-02T12:00:00Z')
const task = (title, columnStatus, more = {}) => ({ title, columnStatus, boardPath: 'A', assignees: [], ...more })
const overview = {
  boards: [{ path: 'A' }, { path: 'B' }],
  tasks: [
    task('newer question', 'in_progress', { waiting: { question: '?', at: '2026-01-02T11:00:00Z' } }),
    task('older question', 'backlog', { waiting: { question: '?', at: '2026-01-02T09:00:00Z' } }),
    task('archived question', 'backlog', { archived: true, waiting: { question: '?', at: '2026-01-02T09:00:00Z' } }),
    task('claude 1', 'in_progress', { agent: 'Claude', startedAt: '2026-01-02T10:00:00Z' }),
    task('claude 2', 'in_progress', { startedBy: 'claude', startedAt: '2026-01-02T11:00:00Z', boardPath: 'B' }),
    task('shipped', 'done', { completedAt: '2026-01-02T01:00:00Z', archived: true }),
    task('shipped long ago', 'done', { completedAt: '2026-01-01T11:00:00Z' }),
    task('shipped, no date', 'done'),
    task('queued', 'next'),
  ],
}
const titles = (tasks) => tasks.map(({ title }) => title)
const all = briefingSections(overview, undefined, now)
assert.deepEqual(titles(all.needsYou), ['older question', 'newer question'])
assert.deepEqual(all.workingGroups.map((group) => titles(group.tasks)), [['claude 2', 'claude 1']])
assert.deepEqual(titles(all.shipped), ['shipped'])
assert.equal(all.boardCount, 2)
const onlyB = briefingSections(overview, (path) => path === 'B', now)
assert.deepEqual([onlyB.boardCount, onlyB.needsYou.length, onlyB.workingCount, onlyB.shipped.length], [1, 0, 1, 0])

console.log('board flow ok')
