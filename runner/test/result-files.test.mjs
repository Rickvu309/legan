import assert from 'node:assert/strict'
import test from 'node:test'
import { fakeAgent } from './fake-agents.mjs'
import { setup } from './harness.mjs'

test('result files reach Legan as they are on the computer', async t => {
  const { backend, start, dir, commands } = await setup(t)
  const value = ['sk', 'made-up'.repeat(4)].join('-')
  const made = {
    'images/chart.bin': Buffer.from([...Array(256).keys(), 0xc3, 0x28, 0xff, 0xfe, 0x0d, 0x0a, 0x00]),
    'notes.txt': Buffer.from(`Ghi chú\r\n${value}\nno line ends here`),
  }
  const claude = fakeAgent(dir, 'claude-with-files', `
if (process.argv.includes('--version')) return console.log('2.1.347 (Claude Code)')
if (process.argv.includes('auth')) return console.log('{"loggedIn":true}')
const fs = require('node:fs')
process.stdin.resume().on('end', () => {
  fs.mkdirSync('images')
  for (const [path, bytes] of ${JSON.stringify(Object.entries(made).map(([path, bytes]) => [path, bytes.toString('base64')]))}) fs.writeFileSync(path, Buffer.from(bytes, 'base64'))
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: ${JSON.stringify(`The files are ready: ${value}.`)} }))
})`)
  start({ commands: { ...commands, claude } })
  const run = backend.queueRun({ prompt: 'Make the files.', folder: 'result-files' })
  await backend.settled(run.id)
  const done = backend.events(run.id).at(-1)
  assert.equal(done.type, 'done')
  for (const { path, fileId } of run.uploads) assert.ok(backend.files.get(fileId).bytes.equals(made[path]), `${path} has the same bytes`)
  assert.deepEqual(run.uploads.map(({ path }) => path).toSorted(), Object.keys(made))
  assert.deepEqual(done.files.toSorted(), run.uploads.map(({ fileId }) => fileId).toSorted())
  assert.equal(done.text, 'The files are ready: [redacted].')
})
