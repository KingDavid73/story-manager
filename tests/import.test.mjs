import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createServer } from 'vite'
import { strToU8, zipSync } from 'fflate'
import config from '../vite.config.ts'
import { splitManuscript } from '../src/splitManuscript.ts'
import { readManuscript } from '../src/readManuscript.ts'
import { importedFolder, importStory } from '../scripts/storyImport.ts'

const sample = '# Saturday\r\n\r\n## Chapter One: The platform\r\n\r\n' +
  'Nina finds a map. Nina trusts Ben. Ben knows the city law forbids magic. [Check this]\r\n\r\n' +
  '## Chapter II\r\n\r\nThe train leaves without them.\r\n'

async function workspace(t) {
  const parent = os.tmpdir()
  const root = await mkdtemp(path.join(parent, 'story-import-'))
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(parent))
    assert.ok(path.basename(root).startsWith('story-import-'))
    await rm(root, { recursive: true, force: true })
  })
  return root
}

test('preserves source bytes, including title, notes, Unicode and mixed line endings', () => {
  const original = '\ufeff' + sample + '\nEpilogue\n\nCaf\u00e9.'
  const parts = splitManuscript(readManuscript('Book.txt', strToU8(original)))
  assert.deepEqual(parts.map(p => p.title), ['Chapter One: The platform', 'Chapter II', 'Epilogue'])
  assert.equal(parts.map(p => p.source).join(''), original)
  assert.equal(splitManuscript('# Book\n## First\nA\n## Second\nB').length, 2)
  assert.equal(splitManuscript('Just one page.').length, 1)
  assert.equal(splitManuscript('Dedication\n\nPrologue\n\nA\nChapter 1\nB')[0].title, 'Front matter')
  assert.throws(() => splitManuscript('  '))
  assert.throws(() => splitManuscript('a'.repeat(1024 * 1024 + 1)), /editor limit/)
})

test('reads the body of Word and OpenDocument files without formatting or deleted text', () => {
  const docx = zipSync({ 'word/document.xml': strToU8(
    '<w:document><w:p><w:t>Chap</w:t><w:t>ter 1</w:t></w:p><w:p><w:del><w:t>Gone</w:t></w:del>' +
    '<w:r><w:t>Here &amp; now.</w:t></w:r></w:p></w:document>') })
  const odt = zipSync({ 'content.xml': strToU8(
    '<office:text><text:h>Chapter 1</text:h><text:p>Here<text:s/><text:span>&amp; now.</text:span>' +
    '<office:annotation><text:p>Comment</text:p></office:annotation></text:p></office:text>') })
  for (const [name, bytes] of [['draft.docx', docx], ['draft.odt', odt]]) {
    assert.equal(readManuscript(name, bytes), 'Chapter 1\n\nHere & now.\n')
  }
  assert.throws(() => readManuscript('bad.docx', odt))
  assert.throws(() => readManuscript('bad.pdf', docx))
})

test('Codex CLI previews, imports, and refreshes analysis without replacing source or reader edits', async t => {
  const root = await workspace(t)
  const folder = path.join(root, importedFolder)
  const source = path.join(root, 'Draft 1.md')
  const cli = fileURLToPath(new URL('../scripts/import.mjs', import.meta.url))
  const run = (...args) => promisify(execFile)(process.execPath, [cli, ...args], { cwd: root })
  const read = file => readFile(path.join(folder, file), 'utf8')
  await writeFile(source, sample)
  assert.match((await run('--preview', source)).stdout, /2 sections/)
  assert.deepEqual(await readdir(root), ['Draft 1.md'])
  await run(source, 'Saturday')
  await assert.rejects(run(source), /already contains story data/)
  const book = JSON.parse(await read('project.json'))
  assert.equal(book.chapters.length, 2)
  assert.equal(book.chapters.map(p => p.text).join(''), sample)
  assert.ok(book.worldBible.length)
  const { delta } = book.chapters[0]
  for (const list of ['plotPoints', 'lore', 'worldRules', 'relationships', 'authorNotes']) assert.ok(delta[list].length, list)
  assert.equal(delta.characters.Ben.name, 'Ben')
  for (const file of ['characters', 'lore', 'plot', 'rules', 'relationships', 'notes', 'world-bible']) {
    assert.ok((await read(file + '.md')).length > 30, file)
  }
  const reader = JSON.parse(await read('current.json'))
  await writeFile(path.join(root, reader.chapters[0].sourcePath), 'A revised draft.')
  const record = 'analysis/chapter-01.json'
  const analysis = JSON.parse(await read(record))
  analysis.summary = 'A more precise summary.'
  await writeFile(path.join(folder, record), JSON.stringify(analysis))
  await run('--index')
  assert.match(await read('plot.md'), /more precise/)
  assert.equal(JSON.parse(await read('project.json')).chapters[0].summary, analysis.summary)
  assert.equal(await read('current/chapter-01.md'), 'A revised draft.')
  assert.equal(await read('chapters/chapter-01.md') + await read('chapters/chapter-02.md'), sample)
  assert.equal(await readFile(source, 'utf8'), sample)
  const good = await read('project.json')
  analysis.delta.characters.Ben.knowledge = 'not an array'
  await writeFile(path.join(folder, record), JSON.stringify(analysis))
  await assert.rejects(run('--index'), /Check analysis/)
  assert.equal(await read('project.json'), good)
})

test('does not shadow an existing project in either legacy data directory', async t => {
  for (const location of ['public/story-data', 'story-data']) {
    const root = await workspace(t)
    await mkdir(path.join(root, location), { recursive: true })
    const original = path.join(root, location, 'project.json')
    await writeFile(original, 'Existing')
    await assert.rejects(importStory(root, 'Another', sample), /fresh copy/)
    assert.equal(await readFile(original, 'utf8'), 'Existing')
  }
})

test('local browser import feeds Workshop and reader indexes and cannot overwrite them', async t => {
  const root = await workspace(t)
  const server = await createServer({ ...config, configFile: false, root, logLevel: 'silent', server: { ...config.server, host: '127.0.0.1', port: 0 } })
  try {
    await server.listen()
    const base = 'http://127.0.0.1:' + server.httpServer.address().port
    const send = (origin, body = sample) => fetch(base + '/api/import?title=Saturday', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'text/plain' }, body,
    })
    assert.equal((await send('https://elsewhere.test')).status, 403)
    assert.equal((await send(base, '   ')).status, 400)
    assert.deepEqual(await (await send(base)).json(), { count: 2 })
    assert.equal((await send(base)).status, 409)
    for (const name of ['project', 'current']) {
      const response = await fetch(base + '/story-data/' + name + '.json?t=1')
      const book = await response.json()
      assert.equal(book.title, 'Saturday')
      const chapter = await fetch(base + '/api/chapter-source?path=' + book.chapters[0].sourcePath)
      assert.equal(await chapter.text(), splitManuscript(sample)[0].source)
    }
  } finally {
    await server.close()
  }
})
