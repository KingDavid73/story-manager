import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'vite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('../', import.meta.url))
const dataDir = path.join(root, 'story-data')
await mkdir(dataDir, { recursive: true })
const fixture = await mkdtemp(path.join(dataDir, '.reader-test-'))
const prefix = `story-data/${path.basename(fixture)}`
const relativePath = `${prefix}/earlier.md`
const file = path.join(root, relativePath)
const currentPath = `${prefix}/current.md`
const currentFile = path.join(root, currentPath)
const original = '# Test chapter\r\n\r\nFirst paragraph with a “quote”.\r\n\r\nRepeated paragraph.\r\n\r\nRepeated paragraph.\r\n'
const output = path.join(root, 'node_modules/.tmp/reader-edit')
await mkdir(output, { recursive: true })
let browser
let server
try {
  server = await createServer({ root, logLevel: 'silent', server: { host: '127.0.0.1', port: 0 } })
  await server.listen()
  await writeFile(file, original)
  await writeFile(currentFile, original)
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' })
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  let failSave = false
  const index = (chapters) => ({ json: { title: 'Test manuscript', chapters } })
  await page.route('**/story-data/project.json*', (route) => route.fulfill({ status: 404 }))
  await page.route('**/story-data/current.json*', (route) => route.fulfill(index([
    { id: 'current', title: 'Current test', sourcePath: currentPath },
  ])))
  await page.route('**/story-data/rework.json*', (route) => route.fulfill(index([
    { id: 'first', title: 'Test chapter', sourcePath: relativePath },
    { id: 'next', title: 'Test next', sourcePath: relativePath },
  ])))
  await page.route('**/api/chapter-source?**', (route) => failSave && route.request().method() === 'POST'
    ? route.fulfill({ status: 503, body: 'Temporary test failure' }) : route.continue())
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`)
  await page.getByRole('button', { name: 'Reworked book', exact: true }).click()
  const edition = page.getByRole('combobox', { name: 'Edition' })
  const article = page.locator('.manuscript-reader')
  const field = page.getByRole('textbox', { name: 'Edit manuscript passage' })
  assert.equal(await edition.inputValue(), 'current')
  await page.locator('.chapter-node').filter({ hasText: 'Current test' }).click()
  await article.getByText('First paragraph with a “quote”.', { exact: true }).dblclick()
  await field.fill('Current only.')
  page.once('dialog', (dialog) => dialog.dismiss())
  await edition.selectOption('rework')
  assert.equal(await edition.inputValue(), 'current')
  assert.equal(await field.inputValue(), 'Current only.')
  await field.press('Control+Enter')
  await page.getByRole('status').filter({ hasText: currentPath }).waitFor()
  const currentSaved = original.replace('First paragraph with a “quote”.', 'Current only.')
  assert.equal(await readFile(currentFile, 'utf8'), currentSaved)
  assert.equal(await readFile(file, 'utf8'), original)
  await edition.selectOption('rework')
  await page.locator('.chapter-node').filter({ hasText: 'Test chapter' }).click()
  await article.getByText('First paragraph with a “quote”.', { exact: true }).dblclick()
  await field.fill('Changed paragraph.\n\nAn added paragraph.')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
  const saved = original.replace('First paragraph with a “quote”.', 'Changed paragraph.\r\n\r\nAn added paragraph.')
  assert.equal(await readFile(file, 'utf8'), saved)
  assert.equal(await readFile(currentFile, 'utf8'), currentSaved)
  await edition.selectOption('current')
  await article.getByText('Current only.', { exact: true }).waitFor()
  await edition.selectOption('rework')
  await article.getByText('Changed paragraph.', { exact: true }).waitFor()
  await article.getByText('Repeated paragraph.', { exact: true }).nth(1).dblclick()
  await field.fill('Do not save this.')
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.equal(await readFile(file, 'utf8'), saved)
  assert.equal(await article.getByText('Repeated paragraph.', { exact: true }).count(), 2)
  await article.getByText('Changed paragraph.', { exact: true }).dblclick()
  await field.fill('Unsaved navigation draft.')
  page.once('dialog', (dialog) => dialog.dismiss())
  await page.locator('.chapter-node').filter({ hasText: 'Test next' }).click()
  assert.equal(await field.inputValue(), 'Unsaved navigation draft.')
  page.once('dialog', (dialog) => dialog.dismiss())
  await page.getByRole('button', { name: 'Workshop', exact: true }).click()
  assert.equal(await field.inputValue(), 'Unsaved navigation draft.')
  await field.press('Escape')
  await article.getByText('Changed paragraph.', { exact: true }).dblclick()
  await field.fill('Keep my failed save draft.')
  failSave = true
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'Could not save' }).waitFor()
  assert.equal(await field.inputValue(), 'Keep my failed save draft.')
  assert.equal(await readFile(file, 'utf8'), saved)
  failSave = false
  await field.fill('Keyboard save.')
  await field.press('Control+Enter')
  await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
  const keyboardSaved = saved.replace('Changed paragraph.', 'Keyboard save.')
  assert.equal(await readFile(file, 'utf8'), keyboardSaved)
  await page.reload()
  await page.getByRole('button', { name: 'Reworked book', exact: true }).click()
  assert.equal(await edition.inputValue(), 'rework')
  await article.getByText('Keyboard save.', { exact: true }).waitFor()
  await article.getByText('Keyboard save.', { exact: true }).dblclick()
  await field.fill('Stale draft must not overwrite.')
  await writeFile(file, keyboardSaved.replace('Keyboard save.', 'External revision.'))
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'source changed on disk' }).waitFor()
  assert.equal(await field.inputValue(), 'Stale draft must not overwrite.')
  assert.ok((await readFile(file, 'utf8')).includes('External revision.'))
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByRole('button', { name: 'Reload revised manuscript' }).click()
  await article.getByText('External revision.', { exact: true }).waitFor()
  await article.getByText('External revision.', { exact: true }).dblclick()
  await page.screenshot({ path: path.join(output, 'desktop.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await field.fill('A long revised passage that should wrap comfortably inside the manuscript without pushing Save or Cancel off the mobile screen. '.repeat(3))
  await field.scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(output, 'mobile.png'), fullPage: true })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  assert.deepEqual(errors, [])
  console.log(`Browser checks passed: save/persistence, cancel, duplicate passages, navigation guards, keyboard, failures, conflicts, reload, mobile layout. Screenshots: ${output}`)
} finally {
  await browser?.close()
  await server?.close()
  assert.equal(path.dirname(fixture), dataDir)
  await rm(fixture, { recursive: true, force: true })
}
