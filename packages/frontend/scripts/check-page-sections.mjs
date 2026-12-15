// Guards the section split the Atlas and the page Grid save through.
// Every seed page must split and join back byte for byte, and saving one section
// unchanged must leave every other chunk as it was. Run: node packages/frontend/scripts/check-page-sections.mjs
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const here = fileURLToPath(new URL('.', import.meta.url))
const out = await build({
  entryPoints: [join(here, '../src/lib/pageSections.ts')],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  // Only the pure split helpers run here; stub the API client.
  plugins: [{
    name: 'stub-api',
    setup(b) {
      b.onResolve({ filter: /\/api$/ }, () => ({ path: 'api', namespace: 'stub' }))
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const api = {}' }))
    },
  }],
})
const { splitChunks, pageSections, replaceSectionInContent } = await import(`data:text/javascript,${encodeURIComponent(out.outputFiles[0].text)}`)

const body = (text) => text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
const files = []
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path)
    else if (name.endsWith('.md')) files.push(path)
  }
}
walk(join(here, '../../backend/space'))

const fenced = '# T\n\nIntro\n\n```md\n## not a heading\n```\n\n## Real\n\nText\n'
assert.deepEqual(splitChunks(fenced).map((chunk) => chunk.heading), [undefined, 'Real'])

for (const file of [...files, null]) {
  const content = file ? body(readFileSync(file, 'utf8')) : fenced
  const chunks = splitChunks(content)
  assert.equal(chunks.map((chunk) => chunk.raw).join(''), content, `split/join changed ${file}`)
  for (const section of pageSections({ content, sections: [] })) {
    const next = replaceSectionInContent(content, section, section.title, section.content)
    const after = splitChunks(next)
    assert.equal(after.length, chunks.length, `chunk count changed in ${file} (${section.title})`)
    after.forEach((chunk, index) => {
      if (index !== section.chunk) assert.equal(chunk.raw, chunks[index].raw, `${file}: saving ${section.title} changed chunk ${index}`)
    })
    assert.equal(pageSections({ content: next, sections: [] }).find((item) => item.key === section.key)?.content, section.content, `${file}: ${section.title} body changed`)
  }
}
console.log(`Page sections OK (${files.length} pages)`)
