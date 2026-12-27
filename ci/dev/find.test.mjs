import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { find } from './find/answer.mjs'
import { repo } from './find/repo.mjs'

test('find narrows whole-tree expressions to lines with the name or story markers and still checks their syntax', async t => {
  const root = mkdtempSync(join(tmpdir(), 'legan-find-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  execFileSync('git', ['init', '-q'], { cwd: root })
  writeFileSync(join(root, 'Row.tsx'), `export function RowGroup() {}
export function Row() { return <div className="thin-row" /> }
export const $Row = Row
`)
  writeFileSync(join(root, 'Row.stories.tsx'), `import { Row } from './Row'
const nested = { title: 'Wrong' }
export default {
  title: "Layout/Row",
  component: Row,
}
export const Simple = {}
export const lower = {}
`)
  writeFileSync(join(root, 'load.ts'), `const later = import('./Row.tsx')
const other = 'thin-row-extra'
`)
  const tree = repo(root)
  const grep = (args, paths, within) => {
    if (args.includes('-E') && (paths.includes('*.js') || paths.includes('*.stories.tsx'))) {
      const split = args.indexOf('--and')
      assert.ok(split > 0, `unfiltered scan: ${args.join(' ')}`)
      const markers = ['Row', '\\$Row', 'thin-row', 'title:']
      assert.ok(args.slice(0, split).some(arg => markers.includes(arg)))
    }
    return tree.grep(args, paths, within)
  }
  const ask = async query => (await find(query, { repo: { ...tree, grep } })).text
  const row = await ask('Row')
  assert.match(row, /^Row  component at Row\.tsx:2/)
  assert.doesNotMatch(row, /^also /m)
  assert.match(row, /Layout\/Row, 1 story\): layout-row--simple/)
  assert.match(await ask('$Row'), /^\$Row  constant at Row\.tsx:3/)
  assert.match(await ask('Row.tsx'), /imported by 2 files/)
  assert.match(await ask('.thin-row'), /markup   1 line in 1 file: Row\.tsx/)
})
