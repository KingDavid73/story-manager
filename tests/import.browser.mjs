import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { createServer } from 'vite'
import config from '../vite.config.ts'

const { chromium } = createRequire(import.meta.url)('playwright')
const app = fileURLToPath(new URL('../', import.meta.url))
const root = await mkdtemp(path.join(app, '.browser-'))
const output = path.join(app, 'node_modules/.tmp/story-import')
let server
let browser
try {
  await mkdir(output, { recursive: true })
  for (const file of ['src', 'index.html']) {
    await cp(path.join(app, file), path.join(root, file), { recursive: true })
  }
  server = await createServer({ ...config, root, configFile: false, logLevel: 'silent', server: { ...config.server, host: '127.0.0.1', port: 0 } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' })
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port + '/')
  const input = page.getByLabel('Manuscript file')
  await input.waitFor({ state: 'attached' })
  await page.screenshot({ path: path.join(output, 'start.png') })
  const first = '# Chapter 1\n\nNina finds a map. Ben trusts Nina. Ben knows the city law.\n\n'
  await input.setInputFiles({ name: 'Saturday.md', mimeType: 'text/markdown', buffer: Buffer.from(first + '# Chapter 2\n\nA new day.') })
  await page.getByText('2 sections').waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: path.join(output, 'preview.png'), fullPage: true })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  await page.getByRole('button', { name: 'Create project' }).click()
  await page.locator('.chapter-node').filter({ hasText: 'Chapter 2' }).waitFor()
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByRole('button', { name: 'Cast', exact: true }).click()
  await page.locator('.state-panel').getByText('Nina', { exact: true }).first().waitFor()
  await page.getByRole('button', { name: 'World Bible' }).click()
  await page.locator('.world-bible-panel').getByText('Ben', { exact: true }).first().waitFor()
  await page.getByRole('button', { name: 'Reworked book' }).click()
  await page.locator('.manuscript-reader').getByText('Nina finds', { exact: false }).dblclick()
  await page.getByRole('textbox', { name: 'Edit manuscript passage' }).fill('An edited passage.')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
  assert.equal(await readFile(path.join(root, 'story-data/imported/chapters/chapter-01.md'), 'utf8'), first)
  await page.reload()
  await page.getByRole('button', { name: 'Reworked book' }).click()
  await page.getByText('An edited passage.').waitFor()
  assert.deepEqual(errors, [])
  console.log('Browser import, preview, cast, World Bible, reader, separate edits and reload passed.')
} finally {
  await browser?.close()
  await server?.close()
  assert.equal(path.dirname(root), path.resolve(app))
  assert.ok(path.basename(root).startsWith('.browser-'))
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
}
