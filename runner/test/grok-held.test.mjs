import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { watchAccounts } from '../accounts.mjs'
import { grokUse } from '../grok-account.mjs'
import { grokHome } from '../grok-home.mjs'
import { calls } from './fake-agents.mjs'
import { fakeGrok as account, named } from './fake-grok.mjs'
import { eventually, sleep } from './harness.mjs'
import { UNIX, withGrok } from './with-grok.mjs'

const TIMES = { lookMs: 50, laterMs: 100, limitMs: 2000, againMs: 50, restMs: 100, giveUpMs: 1500, heldMs: [4000, 6500] }
const [GIVES_UP, FIRST, LAST] = [TIMES.giveUpMs, ...TIMES.heldMs]
const SILENT = { greeting: null }
const OTHER = { account: named('another-user') }
const FINISHED = 'Grok Build finished, but Legan couldn’t check whether it still uses the same account, so'
const ENDED = 'Legan couldn’t check whether Grok Build still uses the same account on this computer, so this work ended. Check the sign-in there, then try again.'
const FILES = `${FINISHED} its files weren’t sent to Legan. They are still on the computer it ran on. Check the sign-in there, then try again.`
const document = word => `${FINISHED} the document wasn’t ${word}. The finished text stays on the computer it ran on until you try again. Check the sign-in there first.`

async function holding(t, { prompt = '[signs-in-report]', given, before = () => {}, ...spec } = {}) {
  const ctx = await withGrok(t)
  before(ctx)
  const plant = plan => account(join(ctx.dir, 'account'), plan)
  let falls = null
  const wall = async ({ file, args, env, folder }) => {
    if (falls) plant(falls)
    return { start: { file, args, cwd: folder, env }, trouble: () => null, close() {} }
  }
  const { runner } = ctx.start({ wall, wakeCheckMs: 100, grokMs: TIMES })
  falls = prompt === '[hangs]' ? null : SILENT
  const run = ctx.backend.queueRun({ agent: 'grok', mode: 'work', folder: 'one', prompt, ...(given && { inputs: [{ fileId: ctx.backend.addFile('report.md', given), path: 'report.md' }] }), ...spec })
  await eventually(() => calls(ctx.dir, 'grok').length, 'the program')
  const began = performance.now()
  const past = () => performance.now() - began
  const at = async ms => { await sleep(ms - past()) }
  const over = async () => {
    await ctx.backend.settled(run.id)
    const { type, reason, error, text } = ctx.backend.events(run.id).at(-1)
    return { type, reason, error, text, took: past(), sent: run.uploads.map(({ path, fileId }) => [path, ctx.backend.files.get(fileId).bytes.toString()]) }
  }
  const quiet = () => ctx.backend.events(run.id).every(({ type }) => !['text', 'done', 'failed', 'question'].includes(type)) && !run.uploads.length
  return { ...ctx, runner, begun: run, plant, at, over, quiet, past }
}

test('finished work whose sign-in changed waits for the look at five minutes, and then its document and its files go out as Grok Build wrote them', UNIX, async t => {
  for (const [prompt, mode, file] of [['[signs-in-report]', 'work', 'report.md'], ['[signs-in]', 'chat', 'note.md']]) {
    const { plant, at, over, quiet, dir } = await holding(t, { prompt, mode })
    await at(GIVES_UP + 1300)
    assert.equal(quiet(), true, 'nothing goes out before the answer')
    plant({})
    const { type, text, sent, took } = await over()
    assert.deepEqual([type, text, sent, took > FIRST - 200, took < LAST, calls(dir, 'grok').length], ['done', 'Whole answer.', [[file, '# Note\n']], true, true, 1])
  }
})

test('the look at ten minutes runs to its own end, and its good answer sends the work', UNIX, async t => {
  const { plant, at, over, quiet, dir } = await holding(t)
  await at(FIRST + 1300)
  const greets = join(dir, 'greets')
  writeFileSync(greets, '')
  plant({ greets })
  await at(LAST + 900)
  assert.equal(quiet(), true)
  rmSync(greets)
  const { type, sent } = await over()
  assert.deepEqual([type, sent], ['done', [['report.md', '# Note\n']]])
})

test('finished work ends without its answer and its files when the held look finds another account', UNIX, async t => {
  const { plant, at, over } = await holding(t)
  await at(GIVES_UP + 1300)
  plant(OTHER)
  const { type, reason, sent, took } = await over()
  assert.deepEqual([type, reason, sent, took < LAST], ['failed', 'account_changed', [], true])
})

test('without any answer finished work ends after ten minutes, says what became of it and leaves it on the computer', UNIX, async t => {
  for (const [name, spec, sentence] of [['a new document', {}, document('saved')], ['a document that was there', { given: '# Earlier\n' }, document('changed')], ['files', { prompt: '[signs-in]', mode: 'chat' }, FILES], ['a report in a chat', { mode: 'chat' }, FILES]]) {
    const { over, home } = await holding(t, spec)
    const { type, reason, error, sent, took } = await over()
    assert.deepEqual([type, reason, error, sent, took > LAST - 200], ['failed', 'account_unnamed', sentence, [], true], name)
    assert.equal(readFileSync(join(home.tasks, 'one', spec.prompt ? 'note.md' : 'report.md'), 'utf8'), '# Note\n', name)
  }
})

test('a question answered from a copy while the chat has new files says nothing about files when its account can’t be checked', UNIX, async t => {
  const first = 'b5a0c2d4-0000-4000-8000-000000000001'
  const before = ({ home }) => {
    const chat = join(home.tasks, 'one')
    mkdirSync(chat, { recursive: true })
    const talk = join(grokHome(), 'conversations', first, 'sessions', encodeURIComponent(realpathSync(chat)), first)
    mkdirSync(talk, { recursive: true, mode: 0o700 })
    writeFileSync(join(talk, 'chat_history.jsonl'), '{"type":"user","content":"Hello","prompt_index":0}\n')
  }
  const { over } = await holding(t, { before, prompt: '[signs-in]', ask: 'fork', resumeSessionId: first })
  const { type, reason, error, sent } = await over()
  assert.deepEqual([type, reason, error, sent], ['failed', 'account_unnamed', ENDED, []])
})

test('a stop and the end of the runner end the wait at once and send nothing', UNIX, async t => {
  for (const how of ['stop', 'close']) {
    const { backend, runner, begun, at, over, past, quiet } = await holding(t)
    await at(GIVES_UP + 800)
    const before = past()
    if (how === 'stop') {
      backend.askStop(begun.id)
      const { type, sent } = await over()
      assert.deepEqual([type, sent], ['stopped', []])
    } else {
      await runner.close()
      assert.equal(quiet(), true)
    }
    assert.ok(past() - before < 1500, how)
  }
})

test('work that still runs ends at two minutes as before', UNIX, async t => {
  const { signedInAt, plant, over, past } = await holding(t, { prompt: '[hangs]' })
  await sleep(500)
  const before = past()
  plant(SILENT)
  writeFileSync(signedInAt, '{"another":true}')
  const { type, error, sent, took } = await over()
  assert.deepEqual([type, error, sent, took - before > GIVES_UP - 200, took - before < FIRST], ['failed', ENDED, [], true, true])
})

test('while finished work waits, its mark on the sign-in is free, and other work waits no longer than two minutes for it', UNIX, async t => {
  const { home, commands, signIn, signedInAt, plant } = await holding(t)
  const { folder } = grokUse()
  const runs = () => existsSync(folder) ? readdirSync(folder).filter(name => { try { return JSON.parse(readFileSync(join(folder, name), 'utf8')).kind === 'run' } catch { return false } }) : []
  await eventually(() => !runs().length, 'the mark to be free')
  plant({})
  const accounts = watchAccounts({ commands, home, grokMs: TIMES })
  let kept
  assert.equal(await accounts.problem('grok', { agent: 'grok', ...signIn }, undefined, { hold: found => { kept = found } }), null)
  const ended = []
  const watch = accounts.during('grok', kept, found => ended.push(found))
  t.after(() => watch.stop())
  watch.hold()
  plant(SILENT)
  writeFileSync(signedInAt, '{"yet":"another"}')
  const began = performance.now()
  await accounts.steady('grok')
  const waited = performance.now() - began
  assert.deepEqual([waited > GIVES_UP - 200, waited < FIRST - 500, watch.doubts(), watch.same(), ended], [true, true, true, false, []])
})
