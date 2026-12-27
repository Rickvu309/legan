import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmTableFromMarkdown } from 'mdast-util-gfm-table'
import { gfmTable } from 'micromark-extension-gfm-table'
import { nestedContainers } from './containers.ts'

const read = (text: string, ours: boolean) => fromMarkdown(text, { extensions: [gfmTable(), ...(ours ? [nestedContainers] : [])], mdastExtensions: [gfmTableFromMarkdown()] })

test('lists and quotes read the same as with the rule of the Markdown library', () => {
  for (const [text, lists, quotes] of [
    ['- Plan\n  - First step\n    - Detail\n  - Second step\n- Report\n', 3, 0],
    ['Words\n\n1. Plan\n2. Build\n   1. Server\n   2. App\n3. Report\n\nWords\n', 2, 0],
    ['1. Plan\n   - Server\n     1) Tests\n   - App\n2. Report\n', 3, 0],
    ['- Plan\n\n  More of the plan\n\n- Report\n\n\n* Another list\n+ And one more\n', 3, 0],
    ['> Quoted\n> - Plan\n>   - Detail\n>\n> Words\n\nWords\n', 2, 1],
    ['- Plan\n  > Quoted\n  > > Deeper\n- Report\n', 1, 2],
    ['> Quoted\nand a line without the sign\n\n- Plan\nand a line without the indent\n', 1, 1],
    ['> - Plan\n>   - Detail\nand a line without both\n> - Report\n', 2, 1],
    ['- | a | b |\n  |---|---|\n  | 1 | 2 |\n- Report\n', 1, 0],
    ['- | a | b |\n  |---|---|\n| 1 | 2 |\n', 1, 0],
    ['- Plan\n\n  ```\n  - Code\n  ```\n\n      Code\n- # Heading\n', 1, 0],
    ['> ```\nCode is over\n> ```\n', 0, 2],
    ['- Plan\n  - Detail\n---\n- Report\n***\n', 3, 0],
    ['-\n  Plan\n-\n\n  Words\n\n10. Ten\n11. Eleven\n', 2, 0],
    ['  - Plan\r\n\t- Detail\r\n\r\n   > Quoted\r\n- Report', 3, 1],
    ['Words\n- Plan\n2. Report\n> Quoted\n1. First\n', 3, 1],
    ['[plan]: https://legan.app "Plan"\n- See [plan]\n  - [report]\n\n    [report]: https://legan.app\n', 2, 0],
    ['- Plan\n  - ```\n    Code\n- Report\n', 2, 0],
    ['> Quoted\n    - and a line that is no list\n', 0, 1],
    ['Words\n> Quoted\n10. Ten\n', 1, 1],
    ['> Quoted\nand a line without the sign\nand one more\nand the last\n\n> - Plan\nand a line without both\nand one more\n', 1, 2],
  ] as const) {
    const ours = read(text, true)
    assert.deepEqual(ours, read(text, false), text)
    const found = JSON.stringify(ours)
    assert.deepEqual([found.split('"type":"list"').length - 1, found.split('"type":"blockquote"').length - 1], [lists, quotes], text)
  }
})
