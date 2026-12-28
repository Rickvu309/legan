import assert from 'node:assert/strict'
import test from 'node:test'
import { run } from './changelog.mjs'
import { CONTENT_MARK, world } from './data/fixtures/world.mjs'

const ANSWERS = {
  size: 'size 8192000 2500 1000 16384',
  rows: 'rows 12 9',
  collections: 'collections labels 8 2000 3\ncollections other 4 40 0',
  old: 'old 5 1200',
  workspaces: 'workspaces 100 2 11',
}
const answered = (replies = ANSWERS) => Object.entries(replies).map(([part, rows]) => `${rows}\ndone ${part} 00000\n`).join('')

function setup(t, answer, code) {
  const w = world()
  t.after(w.cleanup)
  w.put('ssh-unknown', answer)
  if (code) w.put('ssh-unknown.code', String(code))
  return w
}

test('changelog says every count in one line each', async t => {
  const w = setup(t, answered())
  assert.equal(await run([], w.io), 0)
  assert.deepEqual(w.lines, [
    'ok      size       workspace_changes 8.2 MB and 2.5 KB of indexes, workspace_mutations 1.0 KB and 16.4 KB of indexes',
    'ok      rows       12 in workspace_changes, 9 in workspace_mutations',
    'ok      labels     8 changes, 2.0 KB, 3 of them the current revision',
    'ok      other      4 changes, 40 bytes, 0 of them the current revision',
    'ok      old        5 changes, 1.2 KB: a browser made them in inbox, labels, savedViews or storeValues more than 90 days ago, and a newer revision is there',
    'ok      workspaces 2 with changes, 11 changes in the largest, the oldest change is 100 days old',
    'The change log is counted. Nothing was changed.',
  ])
})

test('changelog sends one read-only script with its limits to the database service and asks nothing else', async t => {
  const w = setup(t, answered())
  await run([], w.io)
  const [asked, ...more] = w.calls()
  assert.deepEqual(more, [])
  assert.equal(asked.slice(0, 4).join(' '), 'ssh --service postgres --')
  const script = Buffer.from(/^echo (\S+) /.exec(asked[4])[1], 'base64').toString()
  for (const limit of ['default_transaction_read_only=on', 'statement_timeout=60s', 'lock_timeout=2s', 'transaction isolation level repeatable read read only;']) assert.ok(script.includes(limit), limit)
})

test('changelog --json prints one line with the exact numbers', async t => {
  const w = setup(t, answered())
  assert.equal(await run(['--json'], w.io), 0)
  assert.equal(w.lines.length, 1)
  assert.deepEqual(JSON.parse(w.lines[0]).counts.old, { changes: 5, bytes: 1200 })
})

test('changelog keeps the counts it has when the answer breaks off, and shows nothing it does not know', async t => {
  const w = setup(t, `${ANSWERS.size}\ndone size 00000\n${ANSWERS.rows}\ncollections ${CONTENT_MARK} 1 1 1\nold ${CONTENT_MARK}\ndone old 00000\nERROR: value "${CONTENT_MARK}" is invalid\n`, 1)
  assert.equal(await run([], w.io), 1)
  assert.match(w.text(), /^ok +size /m)
  for (const part of ['rows', 'collections', 'old', 'workspaces']) assert.match(w.text(), new RegExp(`^failed +${part} +not counted: no answer came$`, 'm'))
  assert.match(w.text(), /^failed +answer +railway ssh --service postgres exited with 1/m)
  assert.equal(w.lines.at(-1), '4 of 5 counts are missing: rows, collections, old, workspaces. Nothing was changed.')
  assert.doesNotMatch(w.text(), new RegExp(CONTENT_MARK))
})

test('changelog takes no other argument', async t => {
  const w = setup(t, answered())
  assert.equal(await run(['now'], w.io), 2)
  assert.equal(w.lines.at(-1), 'Usage: node ci/ops.mjs changelog [--json]')
})
