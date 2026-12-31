import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { FIX, SLOW_BUILD, UNIX, builder, plainly } from './builder.mjs'
import { run } from './git-fixture.mjs'
import { eventually } from './harness.mjs'

const LINE = 'a line of the second attempt\n'
const EDIT = "fs.appendFileSync('src/sum.js', '// more\\n'); fs.writeFileSync('second.js', 'x\\n');"
const changedIn = patch => patch.split('\n').filter(line => line.startsWith('diff --git ')).map(line => line.split(' b/')[1])
const linesOf = patch => patch.split('\n').filter(line => /^[+-](?![+-]{2} )/.test(line))

test('a build that goes on from an earlier attempt also sends what is new since then, and the first one does not', UNIX, async t => {
  const b = await builder(t)
  const first = (await b.last(b.order(FIX), SLOW_BUILD)).evidence
  assert.equal(first.since, undefined)
  const second = (await b.last(b.order(`${EDIT} done('More.')`, { attempt: 2, from: first.head }))).evidence
  const { patch, ...since } = second.since
  assert.deepEqual(since, { files: 2 })
  assert.deepEqual(changedIn(b.fileOf(patch)), ['second.js', 'src/sum.js'])
  assert.deepEqual(linesOf(b.fileOf(patch)), ['+x', '+// more'])
  assert.deepEqual([second.base, second.files.length, linesOf(b.fileOf(second.patch)).length], [first.base, 2, 4])

  const same = (await b.last(b.order("done('Nothing to add.')", { attempt: 3, from: second.head, acceptUnchanged: true }))).evidence
  assert.deepEqual([same.unchanged, same.since], [true, undefined])
  const large = (await b.last(b.order(`fs.writeFileSync('a.txt', ${JSON.stringify(LINE)}.repeat(200_000)); done('Large.')`, { attempt: 4, from: second.head }))).evidence
  assert.deepEqual([large.since.files, large.since.cut], [1, true])
})

test('what is new since the earlier attempt also arrives when the checks run again after a restart, and is left out when that commit is gone', UNIX, async t => {
  for (const gone of [false, true]) {
    const b = await builder(t, { checks: ['test -e "$GO" || { touch ../checking; sleep 60; }'], sandbox: { ...plainly, contained: (command, place) => plainly.contained(command, { ...place, env: { ...place.env, GO: join(b.dir, 'go') } }) } })
    const from = run(b.folder, 'commit-tree', '-p', b.first, '-m', 'Attempt 1', `${b.first}^{tree}`)
    run(b.folder, 'update-ref', 'refs/heads/legan/wo-1-attempt-1', from)
    const task = b.order(`${EDIT} done('More.')`, { attempt: 2, from })
    await eventually(() => existsSync(join(b.home.work, task.id, 'checking')), 'the check')
    await b.runner.close()
    writeFileSync(join(b.dir, 'go'), '')
    if (gone) {
      const journals = join(b.home.home, 'runner-runs')
      const journal = join(journals, readdirSync(journals)[0])
      writeFileSync(journal, readFileSync(journal, 'utf8').replaceAll(from, 'c'.repeat(from.length)))
    }
    b.start()
    const done = await b.last(task, SLOW_BUILD)
    assert.deepEqual([done.type, done.evidence?.since?.files, 'earlier' in (done.evidence ?? {})], ['done', gone ? undefined : 2, false], JSON.stringify(done))
  }
})
