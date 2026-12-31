import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, chmodSync, closeSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import files from 'node:fs/promises'
import { createServer } from 'node:http'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { createApi } from '../api.mjs'
import { FileChanged, changedFiles, checkReply, holds, readDraft, sha256, withResult, writeInput } from '../files.mjs'
import { keptLastAsked } from '../grok-session.mjs'
import { readReal, removeReal } from '../real-files.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { setup } from './harness.mjs'
import { REMOVE } from './remove.mjs'

const WINDOWS = process.platform === 'win32'
const UNIX = { skip: WINDOWS }
const NOT_REAL = { code: 'NOT_REAL', message: /^“.+” in the folder of this work is a link, or not a plain file or folder\./ }
const WAYS = { 'a link': symlinkSync, 'a second name of one file': linkSync }
const linkFolder = (to, path) => symlinkSync(to, path, 'junction')

function place(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-real-')))
  t.after(() => rmSync(dir, REMOVE))
  const [apart, task] = [join(dir, 'apart'), join(dir, 'task')]
  mkdirSync(join(apart, 'more'), { recursive: true })
  mkdirSync(join(task, 'inputs'), { recursive: true })
  writeFileSync(join(apart, 'own.md'), 'own')
  const asItWas = () => assert.deepEqual([readdirSync(apart).toSorted(), readdirSync(join(apart, 'more')), readFileSync(join(apart, 'own.md'), 'utf8')], [['more', 'own.md'], [], 'own'])
  return { dir, apart, task, own: join(apart, 'own.md'), at: name => join(task, name), asItWas }
}

const written = (task, path, text) => writeInput(Readable.from([text]), task, path, { sha: sha256(text), size: text.length })

for (const [way, make] of Object.entries(WAYS)) {
  test(`a draft, a check note and a result are read only from a plain file of their own, not from ${way}`, async t => {
    const p = place(t)
    for (const name of ['report.md', '.legan-check-deck.md', '.legan-check.md', 'other.md', 'inputs/notes.md']) make(p.own, p.at(name))
    assert.throws(() => readDraft(p.task, true), NOT_REAL)
    assert.throws(() => readDraft(p.task, false), NOT_REAL)
    await assert.rejects(withResult(p.task, 'other.md', () => assert.fail('it was sent')), NOT_REAL)
    assert.equal(await checkReply(p.task), '')
    writeFileSync(p.at('answer.md'), 'mine')
    assert.deepEqual((await changedFiles(p.task)).changed.map(({ path }) => path), ['answer.md'])
    assert.equal(await holds(p.task, 'inputs/notes.md', { sha: sha256('own'), size: 3 }), false)
  })

  test(`an input takes the place of ${way} and leaves what is elsewhere as it was`, async t => {
    const p = place(t)
    make(p.own, p.at('inputs/notes.md'))
    await written(p.task, 'inputs/notes.md', 'new')
    assert.equal(readFileSync(p.at('inputs/notes.md'), 'utf8'), 'new')
    assert.equal(await holds(p.task, 'inputs/notes.md', { sha: sha256('new'), size: 3 }), true)
    assert.deepEqual(readdirSync(p.at('inputs')), ['notes.md'])
    p.asItWas()
  })
}

test('every folder on the way to a file is a real one, for reading and for writing', async t => {
  const p = place(t)
  rmSync(p.at('inputs'), { recursive: true })
  linkFolder(p.apart, p.at('inputs'))
  assert.throws(() => readReal(p.task, 'inputs/own.md'), NOT_REAL)
  assert.equal(await holds(p.task, 'inputs/own.md', { sha: sha256('own'), size: 3 }), false)
  assert.deepEqual((await changedFiles(p.task)).changed, [])
  await written(p.task, 'inputs/more/notes.md', 'new')
  assert.ok(lstatSync(p.at('inputs')).isDirectory())
  assert.equal(readFileSync(p.at('inputs/more/notes.md'), 'utf8'), 'new')
  p.asItWas()
})

test('a plain file where a folder has to be is named to the person and stays', async t => {
  const p = place(t)
  rmSync(p.at('inputs'), { recursive: true })
  writeFileSync(p.at('inputs'), 'mine')
  await assert.rejects(written(p.task, 'inputs/notes.md', 'new'), NOT_REAL)
  assert.equal(readFileSync(p.at('inputs'), 'utf8'), 'mine')
})

test('an input stays in the folder it was started in while the folder’s name changes', UNIX, async t => {
  const p = place(t)
  const body = Readable.from((async function* () {
    yield 'one'
    renameSync(p.at('inputs'), p.at('kept'))
    linkFolder(p.apart, p.at('inputs'))
    yield 'two'
  })())
  await writeInput(body, p.task, 'inputs/notes.md', null)
  assert.equal(readFileSync(p.at('kept/notes.md'), 'utf8'), 'onetwo')
  assert.deepEqual(readdirSync(p.at('kept')), ['notes.md'])
  p.asItWas()
})

const CHANGES = `const fs = require('node:fs')
const [own, name] = process.argv.slice(1)
for (;;) for (const make of [() => fs.symlinkSync(own, name), () => fs.writeFileSync(name, 'mine')]) try { fs.rmSync(name, { force: true }); make() } catch {}`

test('a file that changes at every moment is read as the task’s own or not at all', UNIX, async t => {
  const p = place(t)
  const child = spawn(process.execPath, ['-e', CHANGES, p.own, p.at('report.md')], { stdio: 'ignore' })
  t.after(() => child.kill('SIGKILL'))
  const seen = new Set()
  let read = 0
  for (const end = Date.now() + 20_000; Date.now() < end && read < 500;) {
    try {
      seen.add(String(readReal(p.task, 'report.md')))
      read++
    } catch (error) {
      assert.ok(['NOT_REAL', 'ENOENT'].includes(error.code), error.message)
    }
    if (read % 50 === 0) await new Promise(done => setImmediate(done))
  }
  assert.ok(read > 0)
  assert.ok(!seen.has('own'), [...seen].join(' '))
})

test('a pipe or a folder in place of a file holds nothing up', UNIX, async t => {
  const p = place(t)
  execFileSync('mkfifo', [p.at('report.md')])
  mkdirSync(p.at('.legan-check.md'))
  assert.throws(() => readDraft(p.task, true), NOT_REAL)
  assert.equal(await checkReply(p.task), '')
  assert.deepEqual((await changedFiles(p.task)).changed, [])
})

test('a task folder that is itself reached through a link works as before', async t => {
  const p = place(t)
  const way = join(p.dir, 'way')
  linkFolder(p.task, way)
  await written(way, 'inputs/notes.md', 'new')
  writeFileSync(p.at('report.md'), 'mine')
  assert.equal(readDraft(way, true).sha, sha256('mine'))
  assert.deepEqual((await changedFiles(way)).changed.map(({ path }) => path), ['inputs/notes.md', 'report.md'])
})

test('removing a folder removes its links and nothing behind them, also when folders in it are closed', async t => {
  const p = place(t)
  mkdirSync(p.at('closed/in'), { recursive: true })
  writeFileSync(p.at('closed/in/notes.md'), 'mine')
  linkFolder(p.apart, p.at('closed/way'))
  if (!WINDOWS) for (const name of ['closed/in', 'closed']) chmodSync(p.at(name), 0)
  await removeReal(p.task)
  assert.equal(existsSync(p.task), false)
  p.asItWas()
  linkFolder(p.apart, p.task)
  await removeReal(p.task)
  assert.equal(existsSync(p.task), false)
  p.asItWas()
  await removeReal(p.task)
  await removeReal(join(p.dir, 'not/there'))
})

test('a removal that fails ends only after everything it began, all of it in the folder it was asked to remove', UNIX, async t => {
  const p = place(t)
  for (let i = 0; i < 40; i++) writeFileSync(p.at(`inputs/${i}.md`), 'mine')
  const { ino } = statSync(p.at('inputs'))
  const { unlink } = files
  const seen = []
  let first = true
  let going = 0
  files.unlink = async path => {
    if (first) {
      first = false
      throw Object.assign(new Error('made up'), { code: 'EIO' })
    }
    going++
    await sleep(50)
    seen.push(statSync(dirname(path), { throwIfNoEntry: false })?.ino)
    going--
  }
  syncBuiltinESMExports()
  t.after(() => { files.unlink = unlink; syncBuiltinESMExports() })
  await assert.rejects(removeReal(p.task), { code: 'EIO' })
  assert.equal(going, 0)
  assert.ok(seen.length > 0 && seen.length < 40, String(seen.length))
  assert.deepEqual([...new Set(seen)], [ino])
})

test('an input that breaks off before its first part leaves nothing behind in any folder', UNIX, async t => {
  const p = place(t)
  for (let i = 0; i < 12; i++) {
    await assert.rejects(writeInput(new Readable({ read() { this.destroy(new Error('cut')) } }), p.task, 'inputs/notes.md', null), /cut/)
    const open = Array.from({ length: 12 }, () => openSync(p.apart, 'r'))
    await sleep(50)
    open.forEach(closeSync)
  }
  assert.deepEqual(readdirSync(p.at('inputs')), [])
  p.asItWas()
})

test('a result can’t be read any more once its sending has ended', async t => {
  const p = place(t)
  writeFileSync(p.at('answer.md'), Buffer.alloc(3_000_000, 'a'))
  let chunks
  await assert.rejects(withResult(p.task, 'answer.md', async file => {
    chunks = file.chunks()
    await chunks.next()
    void chunks.next()
    throw new Error('stopped')
  }), /stopped/)
  await assert.rejects(async () => { for (let i = 0; i < 3; i++) await chunks.next() }, /already closed/)
})

test('a result goes out in pieces, with its own name and every byte, and one that changes meanwhile is not taken', async t => {
  const p = place(t)
  const got = []
  const server = createServer(async (request, response) => {
    try {
      const form = await new Response(Readable.toWeb(request), { headers: { 'content-type': request.headers['content-type'] } }).formData()
      const file = form.get('file')
      got.push([form.get('path'), form.get('sha256'), form.get('draft'), file.name, sha256(Buffer.from(await file.arrayBuffer()))])
      response.setHeader('x-legan-answer', '1')
      response.end(JSON.stringify({ fileId: 'file_1' }))
    } catch {
      response.destroy()
    }
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(() => { server.closeAllConnections(); server.close() })
  const api = createApi({ server: `http://127.0.0.1:${server.address().port}`, token: 'made-up' })
  const names = { 'inputs/đ "one" #1?.bin': Buffer.alloc(3_000_000, 'abc\r\n--'), 'empty.md': Buffer.alloc(0) }
  for (const [path, bytes] of Object.entries(names)) {
    if (WINDOWS && path.includes('"')) continue
    writeFileSync(p.at(path), bytes)
    const send = file => api.artifact('run_1', 'made-up', path, file, sha256(bytes), AbortSignal.timeout(30_000))
    await withResult(p.task, path, send)
    await send(new Blob([bytes]))
    const [pieces, whole] = got.splice(0)
    assert.deepEqual(pieces, [path, sha256(bytes), null, path.split('/').at(-1), sha256(bytes)])
    assert.deepEqual(pieces, whole)
  }
  const path = p.at('changed.md')
  const changes = { shorter: () => truncateSync(path, 1000), 'written again': () => writeFileSync(path, Buffer.alloc(3_000_000, 'b')), longer: () => appendFileSync(path, 'more') }
  for (const [name, change] of Object.entries(changes)) {
    writeFileSync(path, Buffer.alloc(3_000_000, 'a'))
    utimesSync(path, 1, 1)
    await assert.rejects(withResult(p.task, 'changed.md', file => {
      change()
      return api.artifact('run_1', 'made-up', 'changed.md', file, null, AbortSignal.timeout(30_000))
    }), error => error instanceof FileChanged && error.message.startsWith('“changed.md” kept changing while it was sent.'), name)
  }
  assert.deepEqual(got, [])
})

const LAST_WORDS = {
  'keeps changing': [path => appendFileSync(path, 'more'), "Couldn't send the result files: “big.bin” kept changing while it was sent. Wait until nothing writes to it, then try again."],
  'is deleted': [(path, sends) => sends === 1 ? appendFileSync(path, 'more') : rmSync(path, { force: true }), "Couldn't send the result files: “big.bin” was deleted before all of it was sent."],
}

for (const [name, [change, words]] of Object.entries(LAST_WORDS)) test(`a result that ${name} while it is sent ends the work with a sentence that names it`, UNIX, async t => {
  let path
  let sends = 0
  const { start, backend, dir, home, commands } = await setup(t, { backend: { onSending: () => change(path, ++sends) } })
  path = join(home.tasks, 'big/big.bin')
  const claude = fakeAgent(dir, 'claude-with-a-result', `
if (process.argv.includes('--version')) return console.log('2.1.347 (Claude Code)')
if (process.argv.includes('auth')) return console.log('{"loggedIn":true}')
process.stdin.resume().on('end', () => {
  require('node:fs').writeFileSync('big.bin', Buffer.alloc(30_000_000, 'a'))
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'The file is ready.' }))
})`)
  const { lines } = start({ commands: { ...commands, claude } })
  const run = backend.queueRun({ prompt: 'Make it.', folder: 'big' })
  await backend.settled(run.id)
  const { type, error } = backend.events(run.id).at(-1)
  assert.deepEqual([type, error], ['failed', words], lines.join('\n'))
  assert.ok(sends > 0 && sends < 8, String(sends))
  assert.deepEqual(run.uploads, [])
})

test('the record of a Grok conversation is read only from a plain file of its own', UNIX, t => {
  const p = place(t)
  const [id, folder] = ['made-up-1', join(p.task, 'sessions/one/made-up-1')]
  const record = join(folder, 'chat_history.jsonl')
  mkdirSync(folder, { recursive: true })
  writeFileSync(p.own, JSON.stringify({ type: 'user', prompt_index: 3 }))
  writeFileSync(record, JSON.stringify({ type: 'user', prompt_index: 2 }))
  assert.equal(keptLastAsked(p.task, id), 2)
  rmSync(record)
  symlinkSync(p.own, record)
  assert.equal(keptLastAsked(p.task, id), null)
})

test('a chat goes on with real files, whichever agent worked in its folder before', async t => {
  const { backend, start, dir, home, commands } = await setup(t)
  const apart = join(dir, 'apart')
  mkdirSync(apart)
  writeFileSync(join(apart, 'own.md'), 'own')
  const claude = fakeAgent(dir, 'claude-with-links', `
if (process.argv.includes('--version')) return console.log('2.1.347 (Claude Code)')
if (process.argv.includes('auth')) return console.log('{"loggedIn":true}')
const fs = require('node:fs')
process.stdin.resume().on('end', () => {
  if (!fs.existsSync('answer.md')) {
    fs.symlinkSync(${JSON.stringify(apart)}, 'inputs', 'junction')
    fs.linkSync(${JSON.stringify(join(apart, 'own.md'))}, 'report.md')
    fs.writeFileSync('answer.md', 'one')
  } else fs.writeFileSync('answer.md', fs.readFileSync('inputs/own.md'))
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'The answer is ready.' }))
})`)
  const { lines } = start({ commands: { ...commands, claude } })
  const first = backend.queueRun({ prompt: 'Answer.', folder: 'real-files' })
  await backend.settled(first.id)
  assert.deepEqual(first.uploads.map(({ path }) => path), ['answer.md'])
  assert.ok(lines.some(line => line.endsWith('report.md is not a plain file of its own, so it stays on this computer.')), lines.join('\n'))
  const second = backend.queueRun({ prompt: 'Go on.', folder: 'real-files', inputs: [{ fileId: backend.addFile('own.md', 'from the chat'), path: 'inputs/own.md' }] })
  await backend.settled(second.id)
  assert.equal(backend.events(second.id).at(-1).type, 'done')
  assert.deepEqual(second.uploads.map(({ path, fileId }) => [path, String(backend.files.get(fileId).bytes)]), [['answer.md', 'from the chat']])
  assert.ok(lstatSync(join(home.tasks, 'real-files/inputs')).isDirectory())
  assert.equal(readFileSync(join(apart, 'own.md'), 'utf8'), 'own')
  assert.deepEqual(readdirSync(apart), ['own.md'])
})
