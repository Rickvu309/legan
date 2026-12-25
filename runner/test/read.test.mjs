import assert from 'node:assert/strict'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import files from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { fakeAgent } from './fake-agents.mjs'
import { commit, repository, run } from './git-fixture.mjs'
import { WIDE, eventually, setup } from './harness.mjs'
import { withMarksThatFit } from '../copy.mjs'
import { repo } from '../repos.mjs'

const POSIX = { skip: process.platform === 'win32' && 'Legan reads repositories on Linux and macOS' }

const AGENT = `const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
if (process.argv.includes('auth')) { console.log(JSON.stringify({ loggedIn: true })); process.exit(0) }
const out = m => console.log(JSON.stringify(m))
let prompt = ''
process.stdin.on('data', d => prompt += d).on('end', () => {
  out({ type: 'system', subtype: 'init', session_id: 'b5a0c2d4-0000-4000-8000-000000000001', model: 'haiku' })
  const files = fs.existsSync('repository') ? fs.readdirSync('repository', { recursive: true }).sort() : null
  const writes = files && ['repository/README.md', 'repository/src/sum.js'].filter(name => { try { fs.writeFileSync(name, 'x'); return true } catch { return false } })
  fs.writeFileSync('.seen.json', JSON.stringify({ prompt, files, writes, args: process.argv.slice(2), noMemory: process.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS ?? null }))
  if (prompt.includes('[linger]')) return void setInterval(() => {}, 1000)
  const text = prompt.includes('[ask]') ? 'LEGAN_QUESTION: Which one?' : JSON.stringify({ prompt, files, writes })
  out({ type: 'assistant', message: { model: 'haiku', content: [{ type: 'text', text }] } })
  out({ type: 'result', subtype: 'success', is_error: false, result: text, total_cost_usd: 0, duration_ms: 1 })
})`

async function reader(t, files) {
  const ctx = await setup(t)
  ctx.commands.claude = fakeAgent(ctx.dir, 'reader', AGENT)
  const source = repository(ctx.dir, 'app', files)
  assert.equal(await repo(ctx.home, ['add', source.folder], () => {}), 0)
  const started = ctx.start()
  const folder = join(ctx.home.tasks, 'chat-1')
  const ask = (spec = {}) => ctx.backend.queueRun({ folder: 'chat-1', prompt: 'What does it do?', model: 'haiku', closed: true, read: { repository: source.key }, ...spec })
  const answer = async task => {
    await ctx.backend.settled(task.id)
    const events = ctx.backend.events(task.id)
    const done = events.at(-1)
    assert.equal(done.type, 'done', JSON.stringify(done))
    return { ...JSON.parse(done.text), sent: done.files, read: events.find(e => e.type === 'started').read }
  }
  return { ...ctx, ...source, ...started, folder, ask, answer }
}

test('a chat reads a copy that it can’t write in, hears which commit it is, and the copy goes when the run ends', POSIX, async t => {
  const r = await reader(t, { 'README.md': '# App\n', 'src/sum.js': 'export {}\n', '.env': 'KEY=1\n' })
  const { files, writes, prompt, sent, read } = await r.answer(r.ask())
  assert.deepEqual(files, ['README.md', 'src', 'src/sum.js'])
  if (process.getuid() !== 0) assert.deepEqual(writes, [])
  assert.deepEqual(read, { repository: r.key, commit: r.first, leftOut: 1 })
  assert.match(prompt, new RegExp(`What does it do\\?\\n\\n\\[The folder repository has the files of ${r.key} at commit ${r.first}\\.[\\s\\S]*One file is left out`))
  assert.deepEqual(sent, [])
  await eventually(() => !existsSync(join(r.folder, 'repository')), 'the copy is gone')
  const pushed = commit(join(r.dir, 'app'), { 'later.js': 'x\n' })
  run(join(r.dir, 'app'), 'push', '-q', 'origin', 'main')
  const next = await r.answer(r.ask())
  assert.equal(next.read.commit, pushed)
  assert.ok(next.files.includes('later.js'))
})

test('a chat runs without the copy when there is none to make, and says why', POSIX, async t => {
  const r = await reader(t)
  const gone = await r.answer(r.ask({ read: { repository: 'git.example.com/acme/other' } }))
  assert.deepEqual([gone.files, gone.read], [null, { repository: 'git.example.com/acme/other', reason: 'not_ready' }])
  assert.match(gone.prompt, /There is no folder repository: this computer doesn’t have it ready\. Work from the records/)
  mkdirSync(join(r.folder, 'repository'), { recursive: true })
  writeFileSync(join(r.folder, 'repository', 'old.js'), 'left by a crash')
  const plain = await r.answer(r.ask({ read: undefined }))
  assert.deepEqual([plain.files, plain.read, plain.prompt], [null, undefined, 'What does it do?'])
})

test('only a closed chat gets a copy, whatever the run names', POSIX, async t => {
  const r = await reader(t)
  const open = await r.answer(r.ask({ closed: undefined }))
  assert.deepEqual([open.files, open.read], [null, undefined])
})

test('a stopped chat leaves no copy behind', POSIX, async t => {
  const r = await reader(t)
  const task = r.ask({ prompt: '[linger]' })
  await r.backend.until(() => existsSync(join(r.folder, '.seen.json')), WIDE, 'the agent looks')
  assert.ok(existsSync(join(r.folder, 'repository')))
  r.backend.askStop(task.id)
  await r.backend.settled(task.id)
  await eventually(() => !existsSync(join(r.folder, 'repository')), 'the copy is gone')
})

test('a copy that a stopped runner left behind goes when the runner starts again', POSIX, async t => {
  const r = await reader(t)
  r.ask({ prompt: '[linger]' })
  await r.backend.until(() => existsSync(join(r.folder, '.seen.json')), WIDE, 'the agent looks')
  await r.runner.close()
  assert.ok(existsSync(join(r.folder, 'repository')))
  r.start()
  await eventually(() => !existsSync(join(r.folder, 'repository')), 'the copy is gone')
})

test('the copy goes when the answer is done, also while Legan can’t be reached, and stays gone after a restart', POSIX, async t => {
  const r = await reader(t)
  const task = r.ask()
  task.onPost.push(events => events.some(event => event.type === 'done'))
  await eventually(() => r.lines.some(line => line.includes('uploading → settling')), 'the answer is done')
  await eventually(() => !existsSync(join(r.folder, 'repository')), 'the copy is gone')
  assert.notEqual(task.status, 'done')
  await r.runner.close()
  mkdirSync(join(r.folder, 'repository'), { recursive: true })
  const state = r.home.readState()
  r.home.writeState({ ...state, folders: { ...state.folders, 'chat-1': { ...state.folders['chat-1'], copy: true } } })
  task.onPost.length = 0
  r.start()
  await r.backend.settled(task.id)
  await eventually(() => !existsSync(join(r.folder, 'repository')), 'the copy is gone')
  await eventually(() => !r.home.readState().folders['chat-1'].copy, 'nothing is left to remove')
})

for (const [when, late] of [['at the moment the copy is ready', false], ['while the copy gets its name', true]]) test(`the copy goes when the run is lost ${when}`, POSIX, async t => {
  const r = await reader(t)
  const { rename } = files
  let named = !late
  const lost = () => r.lines.some(line => line.includes('preparing → lost'))
  t.mock.method(files, 'rename', async (from, to) => {
    if (!String(to).endsWith('repository')) return rename(from, to)
    const now = late ? `${from}-late` : to
    await rename(from, now)
    r.backend.loseLease(task.id)
    await eventually(lost, 'the run is lost')
    if (!late) return
    await sleep(300)
    await rename(now, to)
    named = true
  })
  syncBuiltinESMExports()
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })
  const task = r.ask()
  await eventually(lost, 'the run is lost')
  await eventually(() => named, 'the copy has its name')
  await eventually(() => !existsSync(join(r.folder, 'repository')) && !r.home.readState().folders['chat-1'].copy, 'the copy is gone')
})

test('when a chat ends, the files that its draft names go back with a mark, also with a question', POSIX, async t => {
  const r = await reader(t, { 'README.md': '# App\n' })
  const names = [{ path: 'README.md', isNew: false }, { path: 'src/new.mjs', isNew: true }, { path: 'src/gone.mjs', isNew: false }]
  const marks = [{ path: 'README.md', mark: 'there' }, { path: 'src/new.mjs', mark: 'new' }, { path: 'src/gone.mjs', mark: 'not_found' }]
  for (const [prompt, type] of [['Plan it', 'done'], ['Plan it [ask]', 'question']]) {
    const task = r.ask({ prompt, names })
    await r.backend.settled(task.id)
    const end = r.backend.events(task.id).at(-1)
    assert.deepEqual([end.type, end.read], [type, { files: marks }])
  }
  const unheard = r.ask()
  await r.backend.settled(unheard.id)
  assert.deepEqual([r.backend.events(unheard.id).at(-1).type, r.backend.events(unheard.id).at(-1).read], ['done', undefined])
})

test('the answer of a chat that names very many files arrives, with as many marks as fit', POSIX, async t => {
  const r = await reader(t, { 'README.md': '# App\n' })
  const names = Array.from({ length: 5000 }, (_, n) => ({ path: `src/${'tệp-'.repeat(12)}${n}.mjs`, isNew: false }))
  for (const [prompt, type] of [['Plan it', 'done'], ['Plan it [ask]', 'question']]) {
    const task = r.ask({ prompt, names })
    await r.backend.settled(task.id)
    const end = r.backend.events(task.id).at(-1)
    assert.equal(end.type, type)
    assert.ok(end.text.length > 5)
    assert.ok(end.read.files.length > 1000 && end.read.files.length < names.length)
    assert.deepEqual(end.read.files.map(file => file.path), names.slice(0, end.read.files.length).map(file => file.path))
  }
})

test('marks go before the answer does', () => {
  const size = event => Buffer.byteLength(JSON.stringify(event))
  const event = { seq: 9, type: 'done', text: 'Trả lời', read: { files: Array.from({ length: 40 }, (_, n) => ({ path: `src/ă${n}.mjs`, mark: 'there' })) } }
  assert.deepEqual(withMarksThatFit(event), event)
  for (let limit = size({ ...event, read: { files: [] } }); limit <= size(event) + 2; limit++) {
    const { read, ...rest } = withMarksThatFit(event, limit)
    assert.deepEqual(rest, { seq: 9, type: 'done', text: 'Trả lời' })
    assert.ok(size({ ...rest, ...(read && { read }) }) <= limit)
  }
  assert.deepEqual(withMarksThatFit(event, 10), { seq: 9, type: 'done', text: 'Trả lời' })
  assert.deepEqual(withMarksThatFit({ type: 'started', read: { commit: 'a' } }, 10), { type: 'started', read: { commit: 'a' } })
})
