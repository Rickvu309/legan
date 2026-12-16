import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const slug = text => text.toLowerCase().replace(/[^a-z0-9]+/g, '-')
const catalog = [
  ['Introduction/Overview', []], ['Introduction/Composition', ['Playground']],
  ['Foundations/Color', ['Palette']], ['Foundations/Layout', ['Spacing']], ['Foundations/Motion lab', ['Playground']],
  ['Atoms/Actions/Button', ['Playground', 'Disabled']], ['Atoms/Forms/Checkbox', ['Playground']], ['Atoms/Brand/Legan logo', ['Playground']],
  ['Molecules/Forms/Color field', ['Playground', 'Invalid']], ['Molecules/Navigation/Segmented control', ['Playground']],
  ['Pages/Workspace', ['Home', 'Documents']], ['Pages/Issues', ['Issue', 'Board', 'Empty']],
  ['Pages/Workflows', ['Plan issue', 'Pin documents']],
  ['Checks/Access', ['Pause and resume', 'Restrict team']], ['Checks/Narrow', ['Dialog']],
]
const entries = catalog.flatMap(([title, names]) => [
  { id: slug(title) + '--docs', title, name: 'Docs', type: 'docs' },
  ...names.map(name => ({ id: slug(title) + '--' + slug(name), title, name, type: 'story' })),
])

function fixture(list) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-shard-'))
  writeFileSync(join(dir, 'index.json'), JSON.stringify({ v: 5, entries: Object.fromEntries(list.map(e => [e.id, e])) }))
  return dir
}
const build = fixture(entries)
const reordered = fixture(entries.toReversed())
after(() => { for (const dir of [build, reordered]) rmSync(dir, { recursive: true }) })

const script = new URL('./check-stories.mjs', import.meta.url).pathname
const run = (dir, ...args) => new Promise(done => execFile(process.execPath, [script, dir, ...args, '--list'],
  (error, stdout) => done({ status: error ? error.code : 0, ids: stdout.split('\n').filter(Boolean) })))
const sizes = [1, 2, 3, 4, 5, 6]

for (const [label, mode] of [['every entry', []], ['--a11y', ['--a11y']], ["--only '^pages-'", ['--only', '^pages-']]]) {
  test(`shards of ${label} cover the selection once with none empty`, async () => {
    const [all, ...splits] = await Promise.all([run(build, ...mode),
      ...sizes.map(n => Promise.all(sizes.slice(0, n).map(k => run(build, ...mode, '--shard', `${k}/${n}`))))])
    assert.equal(all.status, 0)
    for (const [n, shards] of splits.entries()) {
      for (const s of shards) {
        assert.equal(s.status, 0)
        assert.ok(s.ids.length > 0, `empty shard with n=${n + 1}`)
      }
      const union = shards.flatMap(s => s.ids)
      assert.equal(new Set(union).size, union.length, `duplicate id with n=${n + 1}`)
      assert.deepEqual(new Set(union), new Set(all.ids))
    }
  })
}

test('a shard holds the same entries whatever order the index lists them in', async () => {
  const shards = dir => Promise.all([1, 2, 3, 4].map(k => run(dir, '--shard', `${k}/4`)))
  assert.deepEqual(await shards(reordered), await shards(build))
})

test('an invalid or empty shard fails', async () => {
  const invalid = ['0/4', '5/4', '2', 'a/b']
  const results = await Promise.all(invalid.map(shard => run(build, '--shard', shard)))
  for (const [i, r] of results.entries()) assert.notEqual(r.status, 0, invalid[i])
  assert.equal((await run(build, '--only', '^pages-workflows-', '--shard', '2/2')).status, 0)
  assert.notEqual((await run(build, '--only', '^pages-workflows-', '--shard', '6/6')).status, 0)
})
