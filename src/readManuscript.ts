import { unzipSync } from 'fflate'
import { SaxesParser } from 'saxes'
import { maxManuscriptBytes } from './splitManuscript.ts'

export function readManuscript(name: string, bytes: Uint8Array) {
  if (bytes.length > maxManuscriptBytes) throw new Error('Manuscripts must be 10 MB or smaller.')
  const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  if (/\.(txt|md|markdown)$/i.test(name)) return utf8.decode(bytes)
  const word = /\.docx$/i.test(name)
  if (!word && !/\.odt$/i.test(name)) throw new Error('Choose a DOCX, ODT, Markdown or plain text file.')

  // Read only the main document. Do not extract or follow embedded files or links.
  const file = word ? 'word/document.xml' : 'content.xml'
  const xml = unzipSync(bytes, {
    filter: entry => entry.name === file && entry.originalSize <= 4 * maxManuscriptBytes,
  })[file]
  if (!xml) throw new Error('Document text is missing, encrypted or too large.')
  const paragraphs: string[] = []
  const parser = new SaxesParser()
  let content = ''
  let inParagraph = false
  let inRun = false
  let skip = 0
  let size = 0
  const append = (value: string) => {
    size += value.length
    if (size > maxManuscriptBytes) throw new Error('Document text exceeds 10 MB.')
    content += value
  }
  const isParagraph = (tag: string) => word ? tag === 'w:p' : tag === 'text:p' || tag === 'text:h'
  parser.on('doctype', () => { throw new Error('Unsupported document type declaration.') })
  parser.on('opentag', ({ name, attributes }) => {
    if (skip || ['w:del', 'w:moveFrom', 'office:annotation', 'text:tracked-changes', 'text:note'].includes(name)) {
      skip++
      return
    }
    if (isParagraph(name)) inParagraph = true
    if (!inParagraph) return
    if (name === 'w:t') inRun = true
    if (name === 'w:tab' || name === 'text:tab') append('\t')
    if (name === 'w:br' || name === 'w:cr' || name === 'text:line-break') append('\n')
    if (name === 'text:s') append(' '.repeat(Math.min(1024, Math.max(1, Number(attributes['text:c']) || 1))))
  })
  parser.on('text', value => {
    if (inParagraph && !skip && (!word || inRun)) append(value)
  })
  parser.on('closetag', ({ name }) => {
    if (skip) {
      skip--
      return
    }
    if (name === 'w:t') inRun = false
    if (isParagraph(name)) {
      if (content.trim()) paragraphs.push(content)
      content = ''
      inParagraph = false
    }
  })
  parser.write(utf8.decode(xml)).close()
  if (!paragraphs.length) throw new Error('No readable paragraphs found in this document.')
  return paragraphs.join('\n\n') + '\n'
}
