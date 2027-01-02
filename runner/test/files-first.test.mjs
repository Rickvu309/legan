import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { createApi, LeaseLost, Refused, Revoked, Unreachable } from '../api.mjs'
import { FileChanged, MAX_FILE, withResult } from '../files.mjs'
import { filesFirst } from '../files-first.mjs'
import { doorTo } from './door-to.mjs'
import { fakeToolUser } from './fake-tool-users.mjs'
import { setup } from './harness.mjs'

const UNIX = { skip: process.platform === 'win32' && 'links need rights on Windows' }
const shaOf = text => createHash('sha256').update(text).digest('hex')
const asked = (...files) => ({ subagents: [{ key: 'one', title: 'Part', task: 'Read it', files }] })
const filesIn = ({ args }) => args.subagents.flatMap(({ files }) => files ?? [])

function folder(t, files = {}, more = {}) {
  const root = mkdtempSync(join(tmpdir(), 'legan-files-first-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const cwd = join(root, 'work')
  for (const at of [cwd, join(cwd, 'notes')]) mkdirSync(at)
  const write = (path, text) => writeFileSync(join(cwd, path), text)
  for (const [path, text] of Object.entries(files)) write(path, text)
  const [known, cache, sent] = [{}, {}, []]
  const first = filesFirst({
    cwd, known: () => known, cache: () => cache,
    send: async ({ path, sha }) => { sent.push(path); return { fileId: `file_${sha.slice(0, 8)}`, sha256: sha } },
    ...more,
  })
  return { root, cwd, write, known, sent, first, give: (...names) => first.prepared(asked(...names), 'subagents') }
}
const idOf = text => `file_${shaOf(text).slice(0, 8)}`

test('a file that the agent wrote in this turn goes up first, and the call names exactly that version', async t => {
  const { give, sent, write } = folder(t, { 'plan.md': 'one', 'notes/offer.md': 'two' })
  assert.deepEqual(filesIn(await give('./plan.md', 'offer.md')), [idOf('one'), idOf('two')])
  assert.deepEqual(sent, ['plan.md', 'notes/offer.md'])
  write('plan.md', 'changed')
  assert.deepEqual(filesIn(await give('plan.md')), [idOf('changed')])
  write('plan.md', 'one')
  assert.deepEqual(filesIn(await give('plan.md')), [idOf('one')], 'back to the first version, the call names the first version')
  assert.deepEqual(sent, ['plan.md', 'notes/offer.md', 'plan.md'], 'each version goes up once')
})

test('a file that Legan has already keeps its name, and goes up when it changed and changed back', async t => {
  const { give, known, sent, write } = folder(t, { 'plan.md': 'old' })
  known['plan.md'] = shaOf('old')
  assert.deepEqual(await give('plan.md'), { isChecked: true, args: asked('plan.md') })
  assert.deepEqual(sent, [])
  write('plan.md', 'new')
  await give('plan.md')
  write('plan.md', 'old')
  assert.deepEqual(filesIn(await give('plan.md')), [idOf('old')], 'by its name Legan would take the newer version')
})

test('a name of something else passes on, and only an id counts as looked at', async t => {
  const { give, sent } = folder(t)
  assert.deepEqual(await give('file_made_up'), { isChecked: true, args: asked('file_made_up') })
  assert.deepEqual(await give('gone.md'), { isChecked: false, args: asked('gone.md') })
  assert.deepEqual(sent, [])
})

test('a name that leads out of the folder, or to a hidden file, is refused and nothing is sent', async t => {
  const { root, cwd, give, sent, write } = folder(t, { 'plan.md': 'own' })
  writeFileSync(join(root, 'secret.md'), 'secret')
  write('.hidden.md', 'hidden')
  for (const name of ['../secret.md', 'notes/../../secret.md', join(root, 'secret.md'), join(cwd, 'plan.md'), '.hidden.md', './.hidden.md', '.', 'a\0b']) {
    await assert.rejects(give('plan.md', name), { name: 'Error', message: /is not a file that Legan may send\. .*So this call did nothing\./ }, name)
  }
  assert.deepEqual(sent, [], 'also the good file of such a call stays here')
})

test('a link is refused, as a file and as a folder, and its last name alone finds no file', UNIX, async t => {
  const { root, cwd, give, sent } = folder(t)
  mkdirSync(join(root, 'other'))
  writeFileSync(join(root, 'other/secret.md'), 'secret')
  symlinkSync(join(root, 'other/secret.md'), join(cwd, 'notes/link.md'))
  symlinkSync(join(root, 'other'), join(cwd, 'outside'))
  for (const name of ['notes/link.md', 'outside/secret.md']) await assert.rejects(give(name), /is a link or not a plain file/, name)
  assert.deepEqual(await give('link.md'), { isChecked: false, args: asked('link.md') })
  assert.deepEqual(sent, [])
})

test('the limits are those of the end of a turn: size, depth and number of files', async t => {
  const { cwd, give, sent, write } = folder(t, { 'large.bin': '' })
  truncateSync(join(cwd, 'large.bin'), MAX_FILE + 1)
  await assert.rejects(give('large.bin'), /is over 50 MB/)
  const deep = 'a/b/c/d/e'
  mkdirSync(join(cwd, deep), { recursive: true })
  write(`${deep}/deep.md`, 'deep')
  await assert.rejects(give(`${deep}/deep.md`), /lies too deep, or there are too many files/)
  rmSync(join(cwd, 'a'), { recursive: true })
  rmSync(join(cwd, 'large.bin'))
  for (let i = 0; i < 201; i++) write(`f${i}.md`, `${i}`)
  const names = Array.from({ length: 201 }, (_, i) => `f${i}.md`)
  const { message } = await give(...names).catch(error => error)
  assert.match(message, /there are too many files/)
  const left = names.filter(name => !message.startsWith(`"${name}"`))
  assert.deepEqual([left.length, sent.length], [200, 0])
  await give(...left)
  assert.equal(sent.length, 200)
})

test('a name that fits two files is refused with both', async t => {
  const { cwd, give, sent, write } = folder(t, { 'notes/plan.md': 'one' })
  assert.deepEqual(filesIn(await give('plan.md')), [idOf('one')])
  mkdirSync(join(cwd, 'more'))
  write('more/plan.md', 'two')
  await assert.rejects(give('plan.md'), /"plan\.md" fits 2 files\. Name one of them: "(?:more|notes)\/plan\.md", "(?:more|notes)\/plan\.md"/)
  assert.equal(sent.length, 1)
})

test('a name is shown in one line, without signs that are not seen, and cut', async t => {
  const { give } = folder(t)
  const error = await give(`../a\n\u202eb\u2028${'x'.repeat(500)}`).catch(caught => caught)
  assert.match(error.message, /^"\.\.\/a b x+…" is not a file/)
  assert.ok(!/[\n\u202e\u2028]/.test(error.message) && error.message.length < 400)
})

test('a folder that can’t be read ends the call with a sentence too', async t => {
  const { give, sent } = folder(t, { 'plan.md': 'one' }, { cache: () => { throw new Error('No.') } })
  await assert.rejects(give('plan.md'), /couldn’t read the files of your folder\. So this call did nothing\./)
  assert.deepEqual(sent, [])
})

test('a sending that takes too long or fails ends the call with a sentence, and the next try sends again', async t => {
  let how = signal => sleep(10_000, null, { signal })
  const tries = []
  const { give } = folder(t, { 'plan.md': 'one' }, { ms: 200, send: async ({ path, sha }, signal) => { tries.push(path); await how(signal); return { fileId: 'file_one', sha256: sha } } })
  const began = performance.now()
  await assert.rejects(give('plan.md'), /couldn’t send .* within 0\.2 seconds\. So this call did nothing\. .*Legan has it when this turn ends\./)
  assert.ok(performance.now() - began < 2000)
  how = async () => { throw new Error('No.') }
  await assert.rejects(give('plan.md'), /couldn’t send "plan\.md", because this computer couldn’t read it \(Error\)\. So this call did nothing\. Try it again\./)
  how = async () => {}
  assert.deepEqual(filesIn(await give('plan.md')), ['file_one'])
  assert.equal(tries.length, 3)
})

test('a short break of the connection is tried once more, and another version than the one that was looked at is never named', async t => {
  let times = 0
  const broken = folder(t, { 'plan.md': 'one' }, { send: async ({ sha }) => { if (++times === 1) throw new Unreachable('Gone for a moment.'); return { fileId: 'file_one', sha256: sha } } })
  assert.deepEqual([filesIn(await broken.give('plan.md')), times], [['file_one'], 2])
  const moving = folder(t, { 'plan.md': 'one' }, { send: async () => ({ fileId: 'file_two', sha256: shaOf('two') }) })
  await assert.rejects(moving.give('plan.md'), /because something still writes to it\. So this call did nothing\./)
  assert.equal(moving.first.before('plan.md', shaOf('one')), null, 'the end of the turn does not take it for this version')
})

test('a file that changed while it was sent is sent once more as it is now, with the same call', async t => {
  const tries = []
  const { give, write } = folder(t, { 'plan.md': 'half', 'offer.md': 'other' }, { send: async ({ path, sha }) => {
    tries.push([path, sha])
    if (path === 'plan.md' && sha === shaOf('half')) {
      write(path, 'whole')
      throw new FileChanged('It changed.')
    }
    return { fileId: `file_${sha.slice(0, 8)}`, sha256: sha }
  } })
  assert.deepEqual(filesIn(await give('plan.md', 'offer.md')), [idOf('whole'), idOf('other')])
  assert.deepEqual(tries.toSorted(), [['plan.md', shaOf('half')], ['offer.md', shaOf('other')], ['plan.md', shaOf('whole')]].toSorted())
})

test('a file that changes again in the second try is refused', async t => {
  let n = 0
  const moving = folder(t, { 'plan.md': 'one' }, { send: async ({ path }) => { moving.write(path, `version ${++n}`); throw new FileChanged('It changed.') } })
  await assert.rejects(moving.give('plan.md'), /couldn’t send "plan\.md", because something still writes to it\. So this call did nothing\. Try it again\./)
  assert.equal(n, 2)
})

test('a file that is gone for a moment, because a program saves it that way, goes along with the same call', async t => {
  let n = 0
  const one = folder(t, { 'plan.md': 'one' }, { send: async ({ path, sha }) => {
    if (++n > 1) return { fileId: `file_${sha.slice(0, 8)}`, sha256: sha }
    rmSync(join(one.cwd, path))
    setTimeout(() => one.write(path, 'two'), 50)
    throw Object.assign(new Error('No file.'), { code: 'ENOENT' })
  } })
  assert.deepEqual(filesIn(await one.give('plan.md')), [idOf('two')])
  assert.equal(n, 2)
})

test('a file that is deleted while it is tried again is refused with that reason', async t => {
  const one = folder(t, { 'plan.md': 'one' }, { send: async () => { rmSync(join(one.cwd, 'plan.md')); throw new FileChanged('It changed.') } })
  await assert.rejects(one.give('plan.md'), /couldn’t send "plan\.md", because it was deleted or moved\./)
})

const REASONS = {
  'this computer couldn’t reach Legan': () => new Unreachable('Gone.'),
  'Legan had a problem of its own (error 500)': () => new Unreachable('Legan answered 500.', 500),
  'Legan answered “A result file may be at most 50 MB.”': () => new Refused(413, 'file_too_large', 'A result file may be at most 50 MB.'),
  'it was deleted or moved': () => new Error('It was deleted.', { cause: Object.assign(new Error('No file.'), { code: 'ENOENT' }) }),
  'it is a link or not a plain file now': () => Object.assign(new Error('A link.'), { code: 'NOT_REAL' }),
  'this computer couldn’t read it (EACCES)': () => Object.assign(new Error('Not allowed.'), { code: 'EACCES' }),
}
test('every refused sending says why, and the log of the computer has the error itself', async t => {
  for (const [reason, error] of Object.entries(REASONS)) {
    const lines = []
    const { give } = folder(t, { 'plan.md': 'one' }, { log: line => lines.push(line), send: async () => { throw error() } })
    const { message } = await give('plan.md').catch(caught => caught)
    assert.ok(message.startsWith(`Legan couldn’t send "plan.md", because ${reason}. So this call did nothing. Try it again.`), message)
    assert.deepEqual(lines, [`couldn’t send "plan.md" with a call: ${error().message}`])
  }
})

test('when the turn is over or the computer is disconnected, the refusal asks for nothing that can’t work', async t => {
  for (const [reason, error] of [['this computer is no longer connected to Legan', new Revoked('No.')], ['this turn is over for Legan', new LeaseLost('No.')]]) {
    const { give } = folder(t, { 'plan.md': 'one' }, { send: async () => { throw error } })
    await assert.rejects(give('plan.md'), { message: `Legan couldn’t send "plan.md", because ${reason}. So this call did nothing.` })
  }
})

test('a file whose sending failed goes up again as it is now, also when it is back to what Legan had before', async t => {
  const arrived = []
  let isLost = true
  const { give, known, write } = folder(t, { 'plan.md': 'new' }, { send: async ({ path, sha }) => {
    arrived.push([path, sha])
    if (isLost) throw new Error('The answer got lost after Legan stored the file.')
    return { fileId: `file_${sha.slice(0, 8)}`, sha256: sha }
  } })
  known['plan.md'] = shaOf('old')
  await assert.rejects(give('plan.md'), /couldn’t send "plan\.md"/)
  write('plan.md', 'old')
  await assert.rejects(give('plan.md'), /couldn’t send "plan\.md"/, 'the name alone would give the copy that was given up')
  isLost = false
  assert.deepEqual(filesIn(await give('plan.md')), [idOf('old')])
  assert.deepEqual(arrived.map(([, sha]) => sha), [shaOf('new'), shaOf('old'), shaOf('old')])
})

test('a file that Legan did not keep counts as not sent', async t => {
  let sha256 = ''
  const { give } = folder(t, { 'plan.md': 'one' }, { send: async ({ sha }) => ({ fileId: sha256 ? 'file_one' : 'not_kept', sha256: sha256 && sha }) })
  await assert.rejects(give('plan.md'), /couldn’t send "plan\.md", because Legan no longer takes files from this turn\. So this call did nothing\./)
  sha256 = 'kept'
  assert.deepEqual(filesIn(await give('plan.md')), ['file_one'])
})

test('two calls share one sending: the end of one leaves it to the other, and the end of both ends it', async t => {
  const sends = []
  const { first } = folder(t, { 'plan.md': 'one' }, { send: ({ sha }, signal) => new Promise((resolve, reject) => {
    sends.push({ signal, finish: () => resolve({ fileId: 'file_one', sha256: sha }) })
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  }) })
  const until = async isSo => { while (!isSo()) await sleep(5) }
  const [one, two] = [new AbortController(), new AbortController()].map(stop => ({ stop, ready: first.prepared(asked('plan.md'), 'subagents', stop.signal) }))
  await until(() => sends.length === 1)
  await sleep(100)
  one.stop.abort()
  await assert.rejects(one.ready, /So this call did nothing\./)
  assert.equal(sends[0].signal.aborted, false)
  sends[0].finish()
  assert.deepEqual([filesIn(await two.ready), sends.length], [['file_one'], 1])
  const other = folder(t, { 'plan.md': 'one' }, { send: (file, signal) => new Promise((_, reject) => { sends.push({ signal }); signal.addEventListener('abort', () => reject(signal.reason), { once: true }) }) })
  const stops = [new AbortController(), new AbortController()]
  const both = stops.map(stop => other.first.prepared(asked('plan.md'), 'subagents', stop.signal).catch(error => error.message))
  await until(() => sends.length === 2)
  await sleep(100)
  for (const stop of stops) stop.abort()
  for (const message of await Promise.all(both)) assert.match(message, /So this call did nothing\./)
  assert.deepEqual([sends[1].signal.aborted, sends.length], [true, 2])
})

const LISTED = [{ name: 'find_chats', annotations: { readOnlyHint: true } }, { name: 'start_subagent', _meta: { 'legan/repeats': 'same-id', 'legan/files': 'subagents' } }]

async function legan(t, { tools = LISTED, waitMs = 0, broken = 0 } = {}) {
  const [calls, uploads] = [[], []]
  let left = broken
  const server = createServer(async (req, res) => {
    const parts = []
    for await (const part of req) parts.push(part)
    const body = Buffer.concat(parts)
    await sleep(waitMs)
    const say = (value, status = 200) => res.writeHead(status, { 'content-type': 'application/json', 'x-legan-answer': '1' }).end(JSON.stringify(value))
    if (req.url.endsWith('/artifacts')) {
      const form = await new Request('http://x', { method: 'POST', headers: { 'content-type': req.headers['content-type'] }, body }).formData()
      const text = await form.get('file').text()
      uploads.push({ path: form.get('path'), text })
      return say({ fileId: idOf(text), sha256: shaOf(text) })
    }
    const { id, method, params } = JSON.parse(body)
    if (method === 'tools/list') return say({ jsonrpc: '2.0', id, result: { tools } })
    if (method === 'initialize') return say({ jsonrpc: '2.0', id, result: { protocolVersion: params.protocolVersion } })
    calls.push({ name: params.name, args: params.arguments, text: body.toString(), call: req.headers['legan-call-id'], files: req.headers['legan-files'] })
    if (left-- > 0) return res.writeHead(503).end()
    return say({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'Started' }] } })
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(() => { server.closeAllConnections(); server.close() })
  return { calls, uploads, api: createApi({ server: `http://127.0.0.1:${server.address().port}`, token: 'made-up' }) }
}

async function opened(t, { api }, { cwd, isOpen = () => true, withFiles = true }) {
  const first = filesFirst({ cwd, known: () => ({}), cache: () => ({}), send: ({ path, sha }, signal) => withResult(cwd, path, file => api.artifact('run_1', 'made-up', path, file, sha, signal)) })
  const door = doorTo(t, null, null, { ask: (body, options) => api.tools({ path: '/api/runs/tools', key: 'made-up' }, body, options), ...(withFiles && { files: { prepared: first.prepared, isOpen } }) })
  await door.open({ settings: where => where })
  const { url, secret } = JSON.parse(readFileSync(door.file, 'utf8'))
  const ask = async (method, params) => {
    const text = JSON.stringify({ jsonrpc: '2.0', id: 7, method, params })
    const answer = await fetch(url, { method: 'POST', body: text, headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' } })
    return { asked: text, ...await answer.json() }
  }
  await ask('tools/list', {})
  return args => ask('tools/call', { name: 'start_subagent', arguments: args })
}

test('at the door a call with files goes on with their ids, says that they were looked at, and a repeat of it sends nothing twice', async t => {
  const server = await legan(t, { broken: 1 })
  const { cwd } = folder(t, { 'plan.md': 'one' })
  const call = await opened(t, server, { cwd })
  assert.equal((await call(asked('plan.md'))).result.content[0].text, 'Started')
  assert.deepEqual(server.uploads, [{ path: 'plan.md', text: 'one' }])
  assert.equal(server.calls.length, 2, 'the first one was cut off, so the door asked again')
  const [one, two] = server.calls
  assert.deepEqual([one.args, one.files, one.call], [asked(idOf('one')), 'sent', two.call])
  assert.equal(one.text, two.text)
  await call(asked('plan.md'))
  assert.equal(server.uploads.length, 1, 'the same version stays one')
})

test('a refused file ends the call at the door, and Legan hears nothing of it', async t => {
  const server = await legan(t)
  const { cwd } = folder(t)
  const call = await opened(t, server, { cwd })
  const { id, result } = await call(asked('../secret.md'))
  assert.deepEqual([id, result.isError, server.calls, server.uploads], [7, true, [], []])
  assert.match(result.content[0].text, /^"\.\.\/secret\.md" is not a file that Legan may send\./)
})

const AS_BEFORE = {
  'without files': { args: { subagents: [{ key: 'one', title: 'Part', task: 'Read it' }] } },
  'with an empty list of files': { args: asked() },
  'to a server that does not ask for files': { args: asked('plan.md'), tools: LISTED.map(({ name, annotations }) => ({ name, annotations })) },
  'from a turn that has ended': { args: asked('plan.md'), isOpen: () => false },
  'from work that sends no files': { args: asked('plan.md'), withFiles: false },
  'with something else in place of the parts': { args: { subagents: 'all', files: ['plan.md'] } },
}
for (const [name, { args, tools, ...more }] of Object.entries(AS_BEFORE)) test(`a call ${name} goes on as the agent wrote it, letter by letter`, async t => {
  const server = await legan(t, { tools })
  const { cwd } = folder(t, { 'plan.md': 'one' })
  const call = await opened(t, server, { cwd, ...more })
  const { asked: text } = await call(args)
  assert.deepEqual([server.calls.map(one => [one.text, one.files]), server.uploads], [[[text, undefined]], []])
})

test('a small file costs about one more way to Legan, and a call without files costs nothing more', async t => {
  const server = await legan(t, { waitMs: 40 })
  const { cwd, write } = folder(t)
  const [withStep, without] = [await opened(t, server, { cwd }), await opened(t, server, { cwd, withFiles: false })]
  const times = { 'no step, no files': [], 'step, no files': [], 'step, a new small file': [] }
  const timed = async (name, call, args) => { const at = performance.now(); await call(args); times[name].push(performance.now() - at) }
  for (let i = 0; i < 20; i++) {
    write('plan.md', `version ${i}`)
    await timed('no step, no files', without, AS_BEFORE['without files'].args)
    await timed('step, no files', withStep, AS_BEFORE['without files'].args)
    await timed('step, a new small file', withStep, asked('plan.md'))
  }
  const middle = Object.fromEntries(Object.entries(times).map(([name, all]) => [name, Math.round(all.toSorted((a, b) => a - b)[10] * 10) / 10]))
  const said = `At 40 ms to Legan: ${JSON.stringify(middle)}`
  assert.equal(server.uploads.length, 20)
  assert.ok(middle['step, no files'] < middle['no step, no files'] + 20, said)
  assert.ok(middle['step, a new small file'] < middle['no step, no files'] + 200, said)
})

const TOOLS = { path: '/api/runs/tools', token: 'runs_only-this-run', allow: ['mcp__legan__start_subagent'] }
for (const agent of ['claude', 'codex']) test(`${agent}: a file that went up with a call is not sent or shown twice at the end of the turn, and a later version is a new one`, { skip: agent === 'codex' && process.platform === 'win32' && 'Codex has no tools of Legan there' }, async t => {
  const calls = []
  const answersTools = ({ id, method, params }, req, res) => {
    const say = result => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }))
    if (method === 'initialize') return say({ protocolVersion: params.protocolVersion })
    if (method === 'tools/list') return say({ tools: LISTED })
    calls.push(params.arguments.subagents[0].files)
    return say({ content: [{ type: 'text', text: 'Started' }] })
  }
  const ctx = await setup(t, { backend: { answersTools } })
  fakeToolUser(ctx, agent)
  ctx.start()
  const give = (...files) => ({ name: 'start_subagent', args: asked(...files) })
  const turn = async steps => {
    const run = ctx.backend.queueRun({ agent, prompt: `[calls ${JSON.stringify(steps)}]`, folder: 'chat-1', mode: 'work', web: true, tools: TOOLS })
    await ctx.backend.settled(run.id, 60_000)
    const last = ctx.backend.events(run.id).at(-1)
    assert.equal(last.type, 'done', JSON.stringify(last))
    return { uploads: run.uploads, files: last.files }
  }
  const first = await turn([{ write: { path: 'plan.md', text: 'one' } }, { write: { path: 'offer.md', text: 'first' } }, give('plan.md', 'offer.md'), { write: { path: 'offer.md', text: 'second' } }])
  assert.deepEqual(first.uploads.map(({ path, sha256 }) => [path, sha256]).toSorted(), [['offer.md', shaOf('first')], ['offer.md', shaOf('second')], ['plan.md', shaOf('one')]].toSorted())
  const of = text => first.uploads.find(({ sha256 }) => sha256 === shaOf(text)).fileId
  assert.deepEqual(calls[0], [of('one'), of('first')])
  assert.deepEqual(first.files.toSorted(), [of('one'), of('second')].toSorted())
  const next = await turn([give('plan.md')])
  assert.deepEqual([next.uploads, next.files, calls[1]], [[], [], ['plan.md']], 'the next turn knows that Legan has it')
})
