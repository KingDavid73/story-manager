import { test } from 'node:test'
import assert from 'node:assert/strict'
import { manuscriptBlocks, replaceManuscriptBlock } from '../src/manuscript.ts'

test('edits only the selected occurrence and preserves CRLF and formatting', () => {
  const source = '# Chapter 1\r\n\r\nSame paragraph.\r\n\r\n  Same paragraph.  \r\n\r\n---\r\n'
  const blocks = manuscriptBlocks(source)
  assert.equal(blocks.length, 4)
  assert.equal(replaceManuscriptBlock(source, blocks[2], 'New\nparagraph.'), '# Chapter 1\r\n\r\nSame paragraph.\r\n\r\n  New\r\nparagraph.  \r\n\r\n---\r\n')
})

test('handles whitespace separators, repeated blank lines, Unicode, and new paragraphs', () => {
  const source = '# Title\n \n\nA “quote”.\nWrapped line.\n\nLast.'
  const blocks = manuscriptBlocks(source)
  assert.deepEqual(blocks.map((block) => block.text), ['# Title', 'A “quote”.\nWrapped line.', 'Last.'])
  assert.equal(replaceManuscriptBlock(source, blocks[1], 'First.\n\nSecond.'), '# Title\n \n\nFirst.\n\nSecond.\n\nLast.')
  assert.equal(manuscriptBlocks('').length, 0)
})

test('rejects a block from a different source', () => {
  const [block] = manuscriptBlocks('Old text.')
  assert.throws(() => replaceManuscriptBlock('New text.', block, 'Replacement.'))
})
