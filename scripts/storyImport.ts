import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { analyzeChapter } from '../src/storyEngine.ts'
import type { Chapter, StoryProject, WorldBibleEntry } from '../src/storyEngine.ts'
import { splitManuscript } from '../src/splitManuscript.ts'

export const importedFolder = 'story-data/imported'
export class ImportError extends Error {}
const json = (data: unknown) => JSON.stringify(data, null, 2) + '\n'

function starterBible(chapters: Chapter[]) {
  const entries = new Map<string, WorldBibleEntry>()
  const base = { status: 'working', visibility: 'revealed' } as const
  for (const { delta } of chapters) {
    for (const character of Object.values(delta.characters)) {
      const id = 'cast-' + character.name
      if (!entries.has(id)) entries.set(id, {
        ...base, id, kind: 'lore', category: 'character', title: character.name,
        detail: character.notes[0] || character.status, tags: [], implications: [],
      })
    }
    for (const item of [...delta.worldRules, ...delta.lore.map(lore => ({ ...lore, category: 'setting' as const }))]) {
      if (entries.has(item.detail)) continue
      entries.set(item.detail, {
        ...base, id: item.id, title: item.title, detail: item.detail,
        kind: item.category === 'setting' ? 'lore' : 'metaphysics', category: item.category,
        tags: [], implications: [],
      })
    }
  }
  return [...entries.values()]
}

function guides(project: StoryProject) {
  const sections = {
    plot: ['# Plot'], characters: ['# Characters'], lore: ['# Lore'],
    rules: ['# World rules'], relationships: ['# Relationships'], notes: ['# Author notes'],
    'world-bible': ['# World Bible'],
  }
  for (const { id, title, summary, delta } of project.chapters) {
    const heading = '\n## [' + title + '](chapters/' + id + '.md)\n'
    sections.plot.push(heading, summary, '', ...delta.plotPoints.map(p => '- ' + p))
    const cast = Object.values(delta.characters)
    if (cast.length) sections.characters.push(heading)
    for (const person of cast) {
      sections.characters.push('### ' + person.name, person.status + ' | ' + person.location)
      for (const field of ['goals', 'knowledge', 'inventory', 'notes'] as const) {
        if (person[field].length) sections.characters.push('- ' + field + ': ' + person[field].join('; '))
      }
      sections.characters.push('')
    }
    for (const [list, items] of [[sections.lore, delta.lore], [sections.rules, delta.worldRules]] as const) {
      if (items.length) list.push(heading)
      for (const item of items) {
        list.push('- ' + item.title + ': ' + item.detail + (item.knownBy.length ? ' (Known by: ' + item.knownBy.join(', ') + ')' : ''))
      }
    }
    if (delta.relationships.length) sections.relationships.push(heading)
    for (const link of delta.relationships) {
      sections.relationships.push('- ' + link.source + ' / ' + link.target + ' (' + link.feeling + '): ' + link.evidence.join(' '))
    }
    if (delta.authorNotes.length) sections.notes.push(heading)
    for (const note of delta.authorNotes) sections.notes.push('- ' + note.category + ': ' + note.text)
  }
  for (const item of project.worldBible) {
    sections['world-bible'].push('\n## ' + item.title, [item.category, item.status, item.visibility].join(' | '),
      '', item.detail, ...item.implications.map(point => '- ' + point))
  }
  return sections
}

type Book = { title: string; chapters: { id: string; title: string; createdAt: string }[] }

const strings = (value: unknown) => Array.isArray(value) && value.every(item => typeof item === 'string')

// Reject malformed hand-edited records before they can replace a working index.
function checkAnalysis({ id, summary, delta }: Chapter) {
  const invalid = () => { throw new ImportError('Check analysis/' + id + '.json against ChapterAnalysis in src/storyEngine.ts.') }
  if (typeof summary !== 'string' || !strings(delta?.plotPoints) ||
    !delta.characters || typeof delta.characters !== 'object' || Array.isArray(delta.characters) ||
    ![delta.lore, delta.worldRules, delta.relationships, delta.authorNotes].every(Array.isArray)) invalid()
  for (const [name, person] of Object.entries(delta.characters)) {
    if (name !== person.name || !strings([person.name, person.status, person.location]) ||
      ![person.goals, person.inventory, person.knowledge, person.notes].every(strings)) invalid()
  }
  for (const item of [...delta.lore, ...delta.worldRules]) {
    if (item.chapterId !== id || !strings([item.id, item.title, item.detail]) || !strings(item.knownBy)) invalid()
  }
  for (const link of delta.relationships) {
    if (!strings([link.id, link.source, link.target, link.feeling]) || !strings(link.evidence)) invalid()
  }
  for (const note of delta.authorNotes) {
    if (note.chapterId !== id || !strings([note.id, note.text, note.category, note.chapterTitle])) invalid()
  }
}

// Codex edits small per-chapter records. Re-indexing never regenerates prose or analysis.
export async function indexStory(folder: string) {
  const book: Book = JSON.parse(await readFile(path.join(folder, 'book.json'), 'utf8'))
  const bible: WorldBibleEntry[] = JSON.parse(await readFile(path.join(folder, 'analysis/world-bible.json'), 'utf8'))
  if (!Array.isArray(bible) || bible.some(item => !strings([item.id, item.title, item.detail, item.kind,
    item.category, item.status, item.visibility]) || !strings(item.tags) || !strings(item.implications))) {
    throw new ImportError('Check analysis/world-bible.json against WorldBibleEntry in src/storyEngine.ts.')
  }
  if (!book.chapters?.length || !book.title?.trim()) throw new ImportError('Missing book title or chapters in book.json')
  const chapters: Chapter[] = []
  for (const [number, { id, title, createdAt }] of book.chapters.entries()) {
    if (id !== 'chapter-' + String(number + 1).padStart(2, '0')) throw new ImportError('Invalid chapter order in book.json')
    const { summary, delta } = JSON.parse(await readFile(path.join(folder, 'analysis', id + '.json'), 'utf8'))
    const text = await readFile(path.join(folder, 'chapters', id + '.md'), 'utf8')
    await readFile(path.join(folder, 'current', id + '.md'), 'utf8')
    const chapter = { id, title, createdAt, summary, delta, text, sourcePath: importedFolder + '/chapters/' + id + '.md' }
    checkAnalysis(chapter)
    chapters.push(chapter)
  }
  const project: StoryProject = { title: book.title, chapters, worldBible: bible, changes: [] }
  const current = {
    title: book.title,
    chapters: chapters.map(({ id, title }) => ({ id, title, sourcePath: importedFolder + '/current/' + id + '.md' })),
  }
  const files = guides(project)
  for (const [key, lines] of Object.entries(files)) {
    await writeFile(path.join(folder, key + '.md'), lines.join('\n').trimEnd() + '\n')
  }
  await writeFile(path.join(folder, 'current.json'), json(current))
  await writeFile(path.join(folder, 'project.json'), json(project))
  return chapters.length
}

async function list(folder: string) {
  return readdir(folder).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
}

export async function importStory(root: string, title: string, text: string) {
  const data = path.join(root, 'story-data')
  if ((await list(data)).some(name => name !== 'inbox') || (await list(path.join(root, 'public/story-data'))).length) {
    throw new ImportError('This folder already contains story data. Use a fresh copy of Story Manager for another book.')
  }
  if (!title.trim()) throw new ImportError('Enter a book title.')
  const parts = splitManuscript(text)
  if (parts.length > 1000) throw new ImportError('More than 1,000 chapters detected. Check the chapter headings.')
  await mkdir(data, { recursive: true })
  // Publish the entire book together, never a partially written or overwritten project.
  const folder = await mkdtemp(path.join(data, '.import-'))
  try {
    for (const name of ['chapters', 'current', 'analysis']) await mkdir(path.join(folder, name))
    const createdAt = new Date().toISOString()
    const chapters: Chapter[] = []
    for (const { id, title, source } of parts) {
      const content = source.replace(/^#{1,6}[ \t]+.*$/gm, '').trim()
      const body = content.split(/\r?\n/, 1)[0] === title ? content.slice(title.length) : content
      const analysis = analyzeChapter(title, body, id)
      chapters.push({ id, title, createdAt, text: source, ...analysis })
      await writeFile(path.join(folder, 'chapters', id + '.md'), source)
      await writeFile(path.join(folder, 'current', id + '.md'), source)
      await writeFile(path.join(folder, 'analysis', id + '.json'), json(analysis))
    }
    const book = { title: title.trim(), chapters: chapters.map(({ id, title, createdAt }) => ({ id, title, createdAt })) }
    await writeFile(path.join(folder, 'book.json'), json(book))
    await writeFile(path.join(folder, 'analysis/world-bible.json'), json(starterBible(chapters)))
    const count = await indexStory(folder)
    await rename(folder, path.join(root, importedFolder))
    return count
  } catch (error) {
    await rm(folder, { recursive: true, force: true })
    throw error
  }
}
