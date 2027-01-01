export const maxManuscriptBytes = 10 * 1024 * 1024

// Prefer explicit chapter labels over other headings (parts, scenes and notes).
const chapter = /^(?:(?:chapter|chap\.)\s+(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[ -](?:one|two|three|four|five|six|seven|eight|nine))?)|prologue|epilogue)(?:[.:\s\-\u2013\u2014].*)?$/i

export function splitManuscript(text: string) {
  if (!text.trim() || text.includes('\0')) throw new Error('Choose a nonempty UTF-8 text or Markdown file.')
  if (new TextEncoder().encode(text).length > maxManuscriptBytes) throw new Error('Manuscripts must be 10 MB or smaller.')
  const labels: { title: string; start: number }[] = []
  const headings: { title: string; start: number; level: number }[] = []
  for (const match of text.matchAll(/^[^\r\n]+/gm)) {
    const line = match[0].trim()
    if (line.length > 180) continue
    const prefix = line.match(/^(#{1,6})\s+/)
    const title = line.slice(prefix?.[0].length ?? 0).replace(/\s+#+$/, '').trim()
    const entry = { title, start: match.index }
    if (chapter.test(title) && (prefix || !/[?!]$/.test(title))) labels.push(entry)
    if (prefix && title) headings.push({ ...entry, level: prefix[1].length })
  }

  if (!labels.length) {
    // A single book heading followed by multiple same-level chapter headings.
    const levels = [...new Set(headings.map(h => h.level))].sort()
    const level = levels.find(n => headings.filter(h => h.level === n).length > 1)
    labels.push(...headings.filter(h => h.level === level))
  }
  if (!labels.length) labels.push({ title: headings[0]?.title ?? 'Chapter 1', start: 0 })
  const preamble = text.slice(0, labels[0].start).trim()
  if (preamble && !/^#[ \t]+[^\r\n]+$/.test(preamble)) {
    labels.unshift({ title: 'Front matter', start: 0 })
  }
  // Slice at offsets rather than rejoining lines so the original can be recovered exactly.
  return labels.map(({ title, start }, index) => {
    const source = text.slice(index ? start : 0, labels[index + 1]?.start)
    if (new TextEncoder().encode(source).length > 1024 * 1024) {
      throw new Error('A chapter exceeds the 1 MB editor limit. Check the chapter headings.')
    }
    return { title, source, id: 'chapter-' + String(index + 1).padStart(2, '0') }
  })
}
