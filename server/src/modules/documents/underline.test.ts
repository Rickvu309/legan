import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmTableFromMarkdown } from 'mdast-util-gfm-table'
import { gfmTable } from 'micromark-extension-gfm-table'
import { underlinedHeadings } from './underline.ts'

const read = (text: string, ours: boolean) => fromMarkdown(text, { extensions: [gfmTable(), ...(ours ? [underlinedHeadings] : [])], mdastExtensions: [gfmTableFromMarkdown()] })

test('an underlined heading reads the same as with the rule of the Markdown library', () => {
  for (const [text, headings] of [
    ['Plan\n===\n\nFirst step\n---\nWords\n', 2],
    ['Report for\nthe third\n**quarter**\n---\n\nWords\n', 1],
    ['> Quoted\n> ===\n> Words\n\n> Lazy\n===\n', 1],
    ['- Item\n  ---\n  Words\n- Next\n\n  Part\n  ===\n', 2],
    ['[plan]: https://legan.app "Plan"\nSee [plan]\n---\n', 1],
    ['[plan]: https://legan.app\n===\n', 0],
    ['| a | b |\n|---|---|\n| 1 | 2 |\n\nAfter the table\n---\n', 1],
    ['```\nCode\n---\n```\n\n    Code\n    ===\n\nAfter the code\n---\n', 1],
    ['Words\n\n---\n\n***\nWords\n- - -\n', 0],
    ['Plan\n--- x\n\nPlan\n   ---  \n', 1],
  ] as const) {
    const ours = read(text, true)
    assert.deepEqual(ours, read(text, false), text)
    assert.equal(JSON.stringify(ours).split('"type":"heading"').length - 1, headings, text)
  }
})
