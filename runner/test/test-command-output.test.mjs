import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { lstatSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { createApi, Refused, Unreachable } from '../api.mjs'

const hooks = registerHooks({
  resolve(name, context, next) {
    const from = context.parentURL
    if ((from?.endsWith('/runner/tests.mjs') && ['./work.mjs', './git.mjs', './repos.mjs'].includes(name)) ||
        (from?.endsWith('/runner/checks.mjs') && name === './launch.mjs')) {
      return next(new URL('./test-command-fixture.mjs', import.meta.url).href, context)
    }
    return next(name, context)
  },
})
const { testAttempt } = await import('../tests.mjs')
const { NotArranged } = await import('../sandbox.mjs')
hooks.deregister()

function job(t, commands, { prepare = () => {}, status = () => 200 } = {}) {
  const work = mkdtempSync(join(tmpdir(), 'commands-'))
  const out = join(work, 'run', 'out')
  const uploads = []
  const results = []
  const controller = new AbortController()
  const api = createApi({ server: 'https://example.invalid' })
  t.mock.method(globalThis, 'fetch', async (_, { body }) => {
    const file = body.get('file')
    uploads.push({ name: file.name, text: await file.text() })
    return Response.json({ fileId: String(uploads.length), error: { code: 'file_too_large', message: 'Too large.' } }, { status: status(uploads.length) })
  })
  const context = {
    id: 'run', home: { work }, repo: { checks: [], prepare }, checkMs: 5000, limitMs: 30000,
    signal: controller.signal, secrets: ['hidden phrase'], onAgent() {}, onDone() {}, log() {}, saved() {},
    prompt: ['```legan', JSON.stringify({ commands: commands.map((command, i) => ({ command, n: i + 1 })) }), '```'].join('\n'),
    emit(event) { if (event.type === 'testResult') results.push(event.result) },
    contained(command, { folder }) {
      if (command === 'blocked') throw new NotArranged(`No sandbox for hidden phrase in ${folder}`)
      const chunks = command === 'large' ? ['start', ...Array(40).fill('x'.repeat(65536)), 'end'] : [command + ' hidden phrase']
      const after = () => { if (command === 'stop') controller.abort() }
      return { file: { chunks, code: command === 'missing' ? 127 : 0, after } }
    },
    async send(name, file) {
      assert.ok(file instanceof Blob)
      const upload = () => api.artifact('run', '', name, file)
      try {
        return await upload()
      } catch (error) {
        if (!(error instanceof Unreachable)) throw error
        return upload()
      }
    },
  }
  const run = () => testAttempt({ order: 'one', cases: commands.map((_, i) => String(i)) }, context)
  return { run, out, uploads, results }
}

test('each test result opens the same output after a retry', async t => {
  const { run, out, uploads, results } = job(t, ['first', 'second'], { status: n => n === 1 ? 503 : 200 })
  await run()
  assert.deepEqual(uploads[0], uploads[1])
  assert.deepEqual(results.map(one => uploads[Number(one.log) - 1].name), ['test-1.log', 'test-2.log'])
  assert.match(uploads[1].text, /^first /)
  assert.doesNotMatch(uploads[1].text, /hidden phrase/)
  assert.deepEqual(readdirSync(out), [])
})

test('test output and command lookup write no files', { skip: process.platform === 'win32' }, async t => {
  const names = ['test-1.log', 'found.log']
  const { run, out, uploads } = job(t, ['missing'], { prepare(dir) {
    writeFileSync(join(dir, 'sentinel'), 'original')
    utimesSync(join(dir, 'sentinel'), 1, 1)
    for (const name of names) symlinkSync('../sentinel', join(dir, 'out', name))
  } })
  await run()
  const target = join(out, '..', 'sentinel')
  assert.equal(lstatSync(target).atimeMs, 1000)
  assert.equal(readFileSync(target, 'utf8'), 'original')
  for (const name of names) assert.ok(lstatSync(join(out, name)).isSymbolicLink())
  assert.equal(uploads.length, 1)
  assert.match(uploads[0].text, /^missing /)
})

test('a stopped test keeps the results it sent', async t => {
  const { run, out, uploads, results } = job(t, ['first', 'stop'])
  await assert.rejects(run(), { name: 'AbortError' })
  assert.equal(uploads.length, 1)
  assert.deepEqual(results.map(one => one.log), ['1'])
  assert.deepEqual(readdirSync(out), [])
})

test('the first result stays when a later upload ends early', async t => {
  const { run, out, results } = job(t, ['first', 'second'], { status: n => n === 1 ? 200 : 503 })
  await assert.rejects(run(), Unreachable)
  assert.deepEqual(results.map(one => one.log), ['1'])
  assert.deepEqual(readdirSync(out), [])
})

test('a test keeps its first result, and its output is stored once', async t => {
  const { run, out, uploads, results } = job(t, ['first', 'second', 'third'], { status: n => n === 1 ? 200 : 413 })
  await assert.rejects(run(), Refused)
  assert.deepEqual(uploads.map(one => one.name), ['test-1.log', 'test-2.log'])
  assert.deepEqual(results.map(one => one.log), ['1'])
  assert.deepEqual(readdirSync(out), [])
})

test('a command that cannot start sends the reason', async t => {
  const { run, out, results, uploads } = job(t, ['blocked'])
  await run()
  assert.match(results[0].blocked, /^No sandbox for \[redacted\]/)
  assert.equal(uploads[0].text, 'No sandbox for [redacted] in .\n')
  assert.ok(!uploads[0].text.includes(dirname(out)))
  assert.deepEqual(readdirSync(out), [])
})

test('long test output keeps the beginning and end within the check limit', async t => {
  const { run, uploads, out } = job(t, ['large'])
  await run()
  const [{ text }] = uploads
  assert.ok(text.startsWith('start') && text.endsWith('end'))
  assert.match(text, /bytes left out here/)
  assert.ok(text.length < 1024 * 1024 + 2 * 65536)
  assert.deepEqual(readdirSync(out), [])
})

test('build evidence still uploads from a file', async t => {
  const path = join(mkdtempSync(join(tmpdir(), 'build-')), 'install.log')
  writeFileSync(path, 'installed')
  t.mock.method(globalThis, 'fetch', async (_, { body }) => Response.json({ fileId: await body.get('file').text() }))
  const api = createApi({ server: 'https://example.invalid' })
  assert.deepEqual(await api.artifact('run', '', 'install.log', path), { fileId: 'installed' })
  assert.equal(readFileSync(path, 'utf8'), 'installed')
})
