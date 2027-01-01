import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile, symlink } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createServer } from 'vite'
import config from '../vite.config.ts'

test('source API saves files, detects conflicts, and restricts writes', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'story-manager-api-'))
  const folder = path.join(root, 'story-data', 'rework')
  await mkdir(folder, { recursive: true })
  const file = path.join(folder, 'chapter.md')
  const original = '# Test\r\n\r\nOriginal paragraph.\r\n'
  await writeFile(file, original)
  const server = await createServer({ ...config, configFile: false, root, logLevel: 'silent', server: { host: '127.0.0.1', port: 0 } })
  try {
    await server.listen()
    const base = `http://127.0.0.1:${server.httpServer.address().port}`
    const url = `${base}/api/chapter-source?path=story-data/rework/chapter.md`
    await t.test('GET returns exact text and a revision; POST returns a new revision', async () => {
      const response = await fetch(url)
      assert.equal(await response.text(), original)
      const etag = response.headers.get('etag')
      assert.ok(etag)
      const saved = await fetch(url, { method: 'POST', headers: { 'If-Match': etag }, body: original.replace('Original', 'Edited') })
      assert.equal(saved.status, 200)
      assert.notEqual(saved.headers.get('etag'), etag)
      assert.equal(await readFile(file, 'utf8'), original.replace('Original', 'Edited'))
    })
    await t.test('an external edit is not overwritten by a stale editor', async () => {
      const response = await fetch(url)
      await writeFile(file, 'External edit.\n')
      const saved = await fetch(url, { method: 'POST', headers: { 'If-Match': response.headers.get('etag') }, body: 'Stale edit.' })
      assert.equal(saved.status, 409)
      assert.equal(await readFile(file, 'utf8'), 'External edit.\n')
    })
    await t.test('rejects traversal, JSON, cross-origin POST, and excessive bodies', async () => {
      for (const target of ['../outside.md', 'story-data/rework/../../../outside.md', 'story-data/rework/state.json']) {
        assert.equal((await fetch(`${base}/api/chapter-source?path=${encodeURIComponent(target)}`, { method: 'POST', body: 'No' })).status, 400)
      }
      assert.equal((await fetch(url, { method: 'POST', headers: { Origin: 'https://elsewhere.test' }, body: 'No' })).status, 403)
      assert.equal((await fetch(url, { method: 'POST', body: 'a'.repeat(1024 * 1024 + 1) })).status, 413)
      assert.equal(await readFile(file, 'utf8'), 'External edit.\n')
      assert.equal((await fetch(url, { method: 'DELETE' })).status, 405)
    })
    await t.test('does not follow a directory junction outside story-data', async () => {
      const outside = path.join(root, 'outside')
      await mkdir(outside)
      await writeFile(path.join(outside, 'other.md'), 'Protected.')
      await symlink(outside, path.join(folder, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
      const linked = `${base}/api/chapter-source?path=story-data/rework/linked/other.md`
      assert.equal((await fetch(linked)).status, 404)
      assert.equal((await fetch(linked, { method: 'POST', body: 'No' })).status, 500)
      assert.equal(await readFile(path.join(outside, 'other.md'), 'utf8'), 'Protected.')
    })
  } finally {
    await server.close()
    assert.ok(root.startsWith(path.join(os.tmpdir(), 'story-manager-api-')))
    await rm(root, { recursive: true, force: true })
  }
})
