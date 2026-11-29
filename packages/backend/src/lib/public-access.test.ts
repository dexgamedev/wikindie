import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

process.env.SPACE_DIR = await fs.mkdtemp(path.join(os.tmpdir(), 'wikindie-public-'))
process.env.NODE_ENV = 'test'
const { SPACE_DIR, readPage, resolvePageId, readPageById, readTaskOverview } = await import('./files.js')
const { buildTree } = await import('./tree.js')

const write = async (rel: string, frontmatter: Record<string, unknown>, content = '# body\n') => {
  const full = path.join(SPACE_DIR, rel)
  await fs.mkdir(path.dirname(full), { recursive: true })
  const lines = Object.entries(frontmatter).map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
  const body = lines.length ? `---\n${lines.join('\n')}\n---\n${content}` : content
  await fs.writeFile(full, body, 'utf8')
}

describe('guest access gating', () => {
  beforeEach(async () => {
    await write('open.md', { public: true, title: 'Open', id: 'pg_' + 'a'.repeat(32) })
    await write('secret.md', { title: 'Secret', id: 'pg_' + 'b'.repeat(32) })
    await write('curtain/_Index.md', { public: true, title: 'Curtain' })
    await write('curtain/visible.md', { title: 'Visible' })
    await write('curtain/deep.md', { title: 'Deep', hidden: true })
    await write('vault/_Index.md', { title: 'Vault' })
    await write('vault/vault-child.md', { title: 'VaultChild' })
  })

  test('guest reads a public page', async () => {
    const page = await readPage('open', { forGuest: true })
    assert.equal(page.frontmatter.title, 'Open')
  })

  test('guest gets 404 on a non-public page', async () => {
    await assert.rejects(readPage('secret', { forGuest: true }), /Page not found/)
  })

  test('guest is blocked by parent even with own public flag', async () => {
    await assert.rejects(readPage('vault/vault-child', { forGuest: true }), /Page not found/)
  })

  test('inherited public: child of a public section is readable', async () => {
    const page = await readPage('curtain/visible', { forGuest: true })
    assert.equal(page.frontmatter.title, 'Visible')
  })

  test('hidden child of a public section is 404 for guest', async () => {
    await assert.rejects(readPage('curtain/deep', { forGuest: true }), /Page not found/)
  })

  test('_AGENT.md is never guest-readable', async () => {
    await write('_AGENT.md', { title: 'Agent' }, '# agent\n')
    await assert.rejects(readPage('_AGENT', { forGuest: true }), /Page not found/)
  })

  test('resolvePageId: guest blocked on non-public, allowed on public', async () => {
    await assert.rejects(async () => {
      const resolved = await resolvePageId('pg_' + 'b'.repeat(32), { forGuest: true })
      await readPage(resolved.path, { forGuest: true })
    }, /Page not found/)
    const resolved = await resolvePageId('pg_' + 'a'.repeat(32), { forGuest: true })
    const page = await readPage(resolved.path, { forGuest: true })
    assert.equal(page.frontmatter.title, 'Open')
  })

  test('flag is inert when public mode is off (no forGuest)', async () => {
    const page = await readPage('secret')
    assert.equal(page.frontmatter.title, 'Secret')
    const vault = await readPage('vault/vault-child')
    assert.equal(vault.frontmatter.title, 'VaultChild')
  })
})

describe('guest gating: id fetch and child boards', () => {
  beforeEach(async () => {
    await write('board-open.md', { public: true, title: 'OpenBoard', kanban: true })
    await write('board-secret.md', { title: 'SecretBoard', kanban: true })
    await write('open.md', { public: true, title: 'Open', id: 'pg_' + 'a'.repeat(32) })
    await write('secret.md', { title: 'Secret', id: 'pg_' + 'b'.repeat(32) })
  })

  test('readPageById: guest blocked on non-public id', async () => {
    await assert.rejects(
      readPageById('pg_' + 'b'.repeat(32), { forGuest: true }),
      /Page not found/,
    )
  })

  test('readPageById: guest reads public id', async () => {
    const page = await readPageById('pg_' + 'a'.repeat(32), { forGuest: true })
    assert.equal(page.frontmatter.title, 'Open')
  })

  test('task overview: inherited board visible, hidden board excluded for guest', async () => {
    await write('hub/_Index.md', { public: true, title: 'Hub' })
    await write('hub/private-board.md', { title: 'PrivateBoard', kanban: true })
    await write('hub/secret-board.md', { title: 'SecretBoard', kanban: true, hidden: true })
    const overview = await readTaskOverview('hub', { forGuest: true })
    // Inheritance: a non-hidden child of a public section is guest-visible.
    assert.ok(overview.boards.some((b: { title: string }) => b.title === 'PrivateBoard'))
    // hidden wins over inheritance.
    assert.ok(!overview.boards.some((b: { title: string }) => b.title === 'SecretBoard'))
    assert.ok(!overview.tasks.some((t: { boardTitle: string }) => t.boardTitle === 'SecretBoard'))
  })
})

describe('guest tree, recents and stats', () => {
  beforeEach(async () => {
    await write('open.md', { public: true, title: 'Open' })
    await write('secret.md', { title: 'Secret' })
    await write('curtain/_Index.md', { public: true, title: 'Curtain' })
    await write('curtain/visible.md', { title: 'Visible' })
    await write('curtain/deep.md', { hidden: true, title: 'Deep' })
    await write('vault/_Index.md', { title: 'Vault' })
    await write('vault/vault-child.md', { title: 'VaultChild' })
  })

  test('guest tree shows only public/inherited pages', async () => {
    const tree = await buildTree('', { forGuest: true })
    const names = tree.map((n: { title: string }) => n.title)
    assert.ok(names.includes('Open'))
    assert.ok(!names.includes('Secret'))
    assert.ok(!names.includes('Vault'))
    const curtain = tree.find((n: { title: string }) => n.title === 'Curtain')
    const childTitles = (curtain?.children ?? []).map((c: { title: string }) => c.title)
    assert.ok(childTitles.includes('Visible'))
    assert.ok(!childTitles.includes('Deep'))
  })

  test('guest tree with empty public set is empty (no leak of private titles)', async () => {
    const { rm } = await import('node:fs/promises')
    await rm(SPACE_DIR, { recursive: true, force: true })
    await write('only-secret.md', { title: 'OnlySecret' })
    const tree = await buildTree('', { forGuest: true })
    assert.equal(tree.length, 0)
  })

  test('full tree unchanged for logged-in users', async () => {
    const tree = await buildTree('')
    assert.ok(tree.some((n: { title: string }) => n.title === 'Secret'))
    assert.ok(tree.some((n: { title: string }) => n.title === 'Vault'))
  })
})
