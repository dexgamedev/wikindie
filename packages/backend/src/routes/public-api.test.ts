import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = 'test-secret-that-is-long-enough-32b'
process.env.WIKINDIE_PUBLIC_READONLY = 'true'
process.env.SPACE_DIR = await fs.mkdtemp(path.join(os.tmpdir(), 'wikindie-api-'))

const { SPACE_DIR } = await import('../lib/files.js')
const { readPage } = await import('../lib/files.js')
const { writeAttachment } = await import('../lib/attachments.js')
const { createUser } = await import('../lib/users.js')
const { signSession } = await import('../lib/jwt.js')

const express = (await import('express')).default
const { initUserStore } = await import('../lib/users.js')
const { filesRouter } = await import('../routes/files.js')
const { recentsRouter } = await import('../routes/recents.js')
const { statsRouter } = await import('../routes/stats.js')
const { attachmentsRouter } = await import('../routes/attachments.js')
const { mcpRouter } = await import('../routes/mcp.js')
const { requireAuthOrPublicRead, requireAuth } = await import('../middleware/auth.js')

const app = express()
app.use(express.json())
app.use('/api', requireAuthOrPublicRead, filesRouter)
app.use('/api/recents', requireAuthOrPublicRead, recentsRouter)
app.use('/api/stats', requireAuthOrPublicRead, statsRouter)
app.use('/api/attachments', requireAuthOrPublicRead, attachmentsRouter)
app.use('/mcp', requireAuth, mcpRouter)

let server: import('node:http').Server
let baseUrl = ''

const write = async (rel: string, frontmatter: Record<string, unknown>, content = '# body\n') => {
  const full = path.join(SPACE_DIR, rel)
  await fs.mkdir(path.dirname(full), { recursive: true })
  const lines = Object.entries(frontmatter).map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
  const body = lines.length ? `---\n${lines.join('\n')}\n---\n${content}` : content
  await fs.writeFile(full, body, 'utf8')
}

before(async () => {
  await initUserStore()
  await write('open.md', { public: true, title: 'Open' })
  await write('secret.md', { title: 'Secret' })
  await write('curtain/_Index.md', { public: true, title: 'Curtain' })
  await write('curtain/visible.md', { title: 'Visible' })
  await createUser('admin', 'password123', 'admin')
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve())
  })
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`
})

after(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
})

const get = async (p: string, token?: string) =>
  fetch(`${baseUrl}${p}`, { headers: token ? { authorization: `Bearer ${token}` } : {} })

describe('public API in public-read mode', () => {
  test('GET /api/tree without token: guest sees only public/inherited pages', async () => {
    const res = await get('/api/tree')
    assert.equal(res.status, 200)
    const { tree } = (await res.json()) as { tree: { title: string; children?: { title: string }[] }[] }
    const titles = tree.map((n) => n.title)
    assert.ok(titles.includes('Open'))
    assert.ok(!titles.includes('Secret'))
    const curtain = tree.find((n) => n.title === 'Curtain')
    assert.ok(curtain?.children?.some((c) => c.title === 'Visible'))
  })

  test('GET /api/page/open: guest reads a public page', async () => {
    const res = await get('/api/page/open')
    assert.equal(res.status, 200)
    const page = (await res.json()) as { frontmatter: { title: string } }
    assert.equal(page.frontmatter.title, 'Open')
  })

  test('GET /api/page/secret: guest 404, session auth 200', async () => {
    const guest = await get('/api/page/secret')
    assert.equal(guest.status, 404)
    const admin = await createUser('admin2', 'password123', 'admin')
    const token = signSession({ id: admin.id, username: admin.username, role: admin.role })
    const authed = await get('/api/page/secret', token)
    assert.equal(authed.status, 200)
  })

  test('PUT /api/page/open without token: write stays blocked for guests', async () => {
    const res = await fetch(`${baseUrl}/api/page/open`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: 'x' }) })
    assert.equal(res.status, 401)
  })

  test('GET /api/recents without token: private pages excluded', async () => {
    const res = await get('/api/recents')
    assert.equal(res.status, 200)
    const { pages } = (await res.json()) as { pages: { path: string }[] }
    assert.ok(!pages.some((p) => p.path === 'secret'))
    assert.ok(pages.some((p) => p.path === 'open'))
  })

  test('GET /api/stats without token: private pages excluded', async () => {
    const res = await get('/api/stats')
    assert.equal(res.status, 200)
    const { stats } = (await res.json()) as { stats: { totalPages: number } }
    // open + curtain index + curtain/visible = 3 public pages
    assert.equal(stats.totalPages, 3)
  })

  test('attachments: guest reads public-page attachment, private-page attachment 404s', async () => {
    const openPage = await readPage('open')
    const openAtt = await writeAttachment(openPage.id, { filename: 'pic.png', contentType: 'image/png', data: Buffer.from('pngdata') })
    const openRes = await get(openAtt.url)
    assert.equal(openRes.status, 200)

    const secretPage = await readPage('secret')
    const secretAtt = await writeAttachment(secretPage.id, { filename: 'leak.png', contentType: 'image/png', data: Buffer.from('secret') })
    const secretRes = await get(secretAtt.url)
    assert.equal(secretRes.status, 404)
  })

  test('GET /mcp without token: MCP stays authed', async () => {
    const res = await get('/mcp')
    assert.equal(res.status, 401)
  })
})
