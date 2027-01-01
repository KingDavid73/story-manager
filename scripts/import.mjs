import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { splitManuscript } from '../src/splitManuscript.ts'
import { readManuscript } from '../src/readManuscript.ts'
import { importedFolder, importStory, indexStory } from './storyImport.ts'

const args = process.argv.slice(2)
try {
  if (args[0] === '--index') {
    const count = await indexStory(importedFolder)
    console.log('Rebuilt reader, Workshop and Markdown guides for %d chapters.', count)
  } else {
    const preview = args[0] === '--preview'
    if (preview) args.shift()
    const [file, title] = args
    if (!file) {
      throw new Error('Usage: npm run import -- [--preview] "manuscript.docx" ["Book title"]')
    }
    const text = readManuscript(file, await readFile(file))
    if (preview) {
      const parts = splitManuscript(text)
      for (const part of parts) console.log('%s: %s (%d characters)', part.id, part.title, part.source.length)
      console.log('%d sections. No files written.', parts.length)
    } else {
      const count = await importStory(process.cwd(), title ?? path.parse(file).name, text)
      console.log('Imported %d chapters into %s. Review the starter analysis before relying on it.', count, importedFolder)
    }
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
