import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { A11Y_LEFT_OUT, readsA11y } from './a11y-width.mjs'

const slug = text => text.toLowerCase().replace(/[^a-z0-9]+/g, '-')
const catalog = [
  ['Introduction/Overview', []], ['Introduction/Composition', ['Playground']],
  ['Foundations/Color', ['Palette']], ['Foundations/Layout', ['Spacing']], ['Foundations/Motion lab', ['Playground']],
  ['Atoms/Actions/Button', ['Playground', 'Disabled']], ['Atoms/Forms/Checkbox', ['Playground']], ['Atoms/Brand/Legan logo', ['Playground']],
  ['Molecules/Data display/Tag', ['Playground', 'Tones', 'Dark']],
  ['Molecules/Forms/Color field', ['Playground', 'Invalid']], ['Molecules/Navigation/Segmented control', ['Playground']],
  ['Pages/Workspace', ['Home', 'Documents']], ['Pages/Issues', ['Issue', 'Board', 'Empty']],
  ['Pages/Workflows', ['Plan issue', 'Pin documents']],
  ['Checks/Access', ['Pause and resume', 'Restrict team']], ['Checks/Narrow', ['Dialog']],
]
const entries = catalog.flatMap(([title, names]) => [
  { id: slug(title) + '--docs', title, name: 'Docs', type: 'docs' },
  ...names.map(name => ({ id: slug(title) + '--' + slug(name), title, name, type: 'story' })),
])
const LEFT_OUT = 'components-actions-icon-button--count-at-rest'
entries.push({ id: LEFT_OUT, title: 'Molecules/Actions/Icon button', name: 'Count At Rest', type: 'story' })

function fixture(list) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-shard-'))
  writeFileSync(join(dir, 'index.json'), JSON.stringify({ v: 5, entries: Object.fromEntries(list.map(e => [e.id, e])) }))
  return dir
}
const build = fixture(entries)
const reordered = fixture(entries.toReversed())
after(() => { for (const dir of [build, reordered]) rmSync(dir, { recursive: true }) })

const script = new URL('./check-stories.mjs', import.meta.url).pathname
const check = (args, env) => new Promise(done => execFile(process.execPath, [script, ...args], { env: { ...process.env, LEGAN_STORIES: '', ...env } },
  (error, stdout) => done({ status: error ? error.code : 0, ids: stdout.split('\n').filter(Boolean) })))
const run = (dir, ...args) => check([dir, ...args, '--list'])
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

test('an invalid shard or a selection with no entries fails', async () => {
  const invalid = [['--shard', '0/4'], ['--shard', '5/4'], ['--shard', '2'], ['--shard', 'a/b'], ['--shard=']]
  const results = await Promise.all(invalid.map(args => run(build, ...args)))
  for (const [i, r] of results.entries()) assert.notEqual(r.status, 0, invalid[i].join(' '))
  assert.notEqual((await run(build, '--only', '^nothing$', '--shard', '1/4')).status, 0)
})

test('a shard left empty by a narrow selection passes before starting Chromium', async () => {
  const workflows = ['--only', '^pages-workflows-']
  assert.equal((await run(build, ...workflows, '--shard', '2/2')).status, 0)
  assert.deepEqual(await run(build, ...workflows, '--shard', '6/6'), { status: 0, ids: [] })
  assert.equal((await check([build, ...workflows, '--shard', '6/6'], { CHROME: '/nonexistent' })).status, 0)
  assert.notEqual((await check([build, ...workflows, '--shard', '1/6'], { CHROME: '/nonexistent' })).status, 0)
})

test('--concurrency keeps the selection and rejects anything but a positive whole number', async () => {
  const [plain, ...pooled] = await Promise.all([run(build), ...[1, 3, 16].map(n => run(build, '--concurrency', String(n)))])
  for (const r of pooled) assert.deepEqual(r, plain)
  const [shard, pooledShard] = await Promise.all([run(build, '--shard', '2/3'), run(build, '--shard', '2/3', '--concurrency', '2')])
  assert.deepEqual(pooledShard, shard)
  const invalid = ['0', '-1', '1.5', 'two', '']
  const results = await Promise.all(invalid.map(n => run(build, '--concurrency', n)))
  for (const [i, r] of results.entries()) assert.notEqual(r.status, 0, '--concurrency ' + invalid[i])
})

test('the axe checks read every story of a Factory part, and exactly the set the width names', async () => {
  const lines = (await run(build, '--with-a11y')).ids
  const marked = new Set(lines.filter(line => line.endsWith(' a11y')).map(line => line.split(' ')[0]))
  for (const name of ['playground', 'tones', 'dark']) assert.ok(marked.has('molecules-data-display-tag--' + name), name)
  const counted = entries.filter(e => e.type === 'story' && readsA11y({ id: e.id, title: e.title, playground: e.name === 'Playground' })).map(e => e.id)
  assert.deepEqual(marked, new Set([...counted, 'introduction-overview--docs']))
})

test('an entry left out by its id is still played, and no axe check reads it', async () => {
  assert.ok(A11Y_LEFT_OUT.includes(LEFT_OUT))
  assert.ok((await run(build, '--with-a11y')).ids.includes(LEFT_OUT))
  const named = await run(build, '--a11y', '--only', '^(components-actions-icon-button|atoms-actions-button)--')
  assert.ok(named.ids.includes('atoms-actions-button--playground'))
  assert.ok(!named.ids.includes(LEFT_OUT))
})

test('--with-a11y shards every entry once and marks exactly the --a11y entries for the axe checks', async () => {
  for (const env of [{}, { LEGAN_A11Y_CHECKS: '1' }]) {
    const listed = (...args) => check([build, ...args, '--list'], env)
    const [plain, alone, ...shards] = await Promise.all([listed(), listed('--a11y'), ...[1, 2, 3, 4, 5].map(k => listed('--with-a11y', '--shard', `${k}/5`))])
    const lines = shards.flatMap(s => s.ids)
    assert.deepEqual(new Set(lines.map(line => line.split(' ')[0])), new Set(plain.ids))
    assert.equal(lines.length, plain.ids.length)
    assert.deepEqual(new Set(lines.filter(line => line.endsWith(' a11y')).map(line => line.split(' ')[0])), new Set(alone.ids))
  }
  assert.ok((await check([build, '--a11y', '--with-a11y', '--list'])).status !== 0)
})
