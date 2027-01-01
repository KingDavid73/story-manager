export type ManuscriptBlock = { text: string; start: number; end: number }

export function manuscriptBlocks(source: string): ManuscriptBlock[] {
  let offset = 0
  const blocks: ManuscriptBlock[] = []
  for (const part of source.split(/(\r?\n[ \t]*\r?\n)/)) {
    const text = part.trim()
    if (text) {
      const start = offset + part.indexOf(text)
      blocks.push({ text, start, end: start + text.length })
    }
    offset += part.length
  }
  return blocks
}

export function replaceManuscriptBlock(source: string, block: ManuscriptBlock, draft: string) {
  if (source.slice(block.start, block.end) !== block.text) throw new Error('Passage has changed')
  const replacement = draft.replace(/\r?\n/g, source.includes('\r\n') ? '\r\n' : '\n')
  return source.slice(0, block.start) + replacement + source.slice(block.end)
}
