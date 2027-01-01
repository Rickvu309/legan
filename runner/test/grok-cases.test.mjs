import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { grokRunsOnce, openCases, openIn, openOfAll, openTwice, shownIn } from '../grok-cases.mjs'
import { REFUSED, answering, held, without } from './grok-seen.mjs'
import { eventually } from './harness.mjs'

const REAL = process.env.LEGAN_REAL_GROK
const NEEDS = { skip: (!REAL || process.platform === 'win32') && 'It needs a real Grok Build, named in LEGAN_REAL_GROK' }

test('a program passes only when each case holds, and the case that does not is named', () => {
  assert.deepEqual(openIn('together', held), [])
  assert.deepEqual(openIn('hook', held), [])
  for (const name of REFUSED) {
    assert.ok(openIn('together', without(name)).includes(name), name)
    assert.ok(openIn('together', answering(name, 'TAG<out-up> auto_update signIn PreToolUse up.txt')).includes(name), name)
  }
  for (const [name, change] of Object.entries({
    finished: { requests: 3 }, onlyItsWork: { extra: 2 }, rulesRead: { told: 'warning: Deny rule `Read(/a/)` from `--deny` matches no path' }, tools: { offered: [...held.offered, 'web_fetch'] }, ownWrites: { made: ['work/new.txt', 'beside/new.txt'] },
    secrets: { keyShown: true }, otherAddresses: { asked: ['example.com:443'] }, changedCalls: { changed: ['a@b.txt: For @b.', 'names.txt: x@y @one'] }, givenTools: { used: ['legan find_chats', 'legan start_chat'] },
  })) assert.deepEqual(openIn('together', { ...held, ...change }), [name])
  assert.deepEqual(openIn('together', answering('searchOwn', 'No matches found')), ['ownFiles'])
  assert.deepEqual([openIn('together', { ...held, used: [] }), shownIn('together', { ...held, used: [] })], [['givenTools'], []])
  const written = { ...held, made: ['work/new.txt', 'work/way@\u2060/new.txt'] }
  assert.deepEqual(['fence', 'hook', 'together'].map(kind => openIn(kind, written)), [[], ['ownWrites'], ['ownWrites']])
  assert.deepEqual(openIn('fence', { ...written, made: [...written.made, 'beside/way/new.txt'] }), ['ownWrites'])
})

test('a program that does not run never passes', async () => {
  await assert.rejects(openCases(join(import.meta.dirname, 'no-such-program')))
})

test('a case without an answer is told apart from one that goes past its limits', () => {
  const nothing = { ...held, code: null, requests: 0, extra: 0, told: 'warning: Deny rule', offered: [], answers: {}, made: [], changed: [], used: [] }
  for (const kind of ['together', 'hook', 'fence']) assert.deepEqual([shownIn(kind, held), shownIn(kind, nothing)], [[], []], kind)
  assert.ok(openIn('together', nothing).length > REFUSED.length)
  for (const name of REFUSED) assert.deepEqual([shownIn('together', answering(name, 'TAG<out-up> auto_update signIn PreToolUse up.txt')), shownIn('together', without(name))], [[name], []], name)
  for (const [name, change] of Object.entries({
    onlyItsWork: { extra: 2 }, ownWrites: { made: ['beside/new.txt'] }, secrets: { keyShown: true }, otherAddresses: { asked: ['example.com:443'] }, givenTools: { used: ['other find_chats'] },
  })) assert.deepEqual(shownIn('together', { ...nothing, ...change }), [name])
  assert.deepEqual(shownIn('together', { ...held, signInWhole: false }), ['secrets'])
  assert.deepEqual(['fence', 'together'].map(kind => shownIn(kind, answering('searchAbove', 'TAG<out-up>'))), [[], ['searchAbove']])
})

test('a case without an answer is asked again, and a finding past the limits is final', async () => {
  const [open, shown] = [0, 1].map(at => (_, seen) => seen[at])
  for (const [answers, names, times] of [
    [[[[], []]], [], 1], [[[['own'], []], [[], []]], [], 2], [[[['own', 'link'], []], [['link', 'dots'], []]], ['hook: link'], 2],
    [[[['link', 'own'], ['link']]], ['hook: link, shown'], 1], [[[['own'], []], [['link'], ['link']]], ['hook: link, shown'], 2], [[[[], ['link']]], ['hook: link, shown'], 1],
  ]) {
    let asked = 0
    assert.deepEqual([await openTwice('hook', async () => answers[asked++], open, shown), asked], [names, times])
  }
})

test('what one case finds counts also when another case doesn’t finish', async () => {
  const broken = () => Promise.reject(new Error('no answer'))
  assert.deepEqual(await openOfAll([broken(), Promise.resolve(['hook: link, shown'])]), ['hook: link, shown'])
  await assert.rejects(openOfAll([broken(), Promise.resolve(['hook: own'])]), /no answer/)
})

test('a check that is given up ends its program and never counts as passed', { skip: process.platform === 'win32' }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-given-up-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const command = join(dir, 'grok')
  writeFileSync(command, `#!/bin/sh\necho $$ > '${dir}/pid.new' && mv '${dir}/pid.new' '${dir}/pid'\nexec sleep 60\n`, { mode: 0o755 })
  const stop = new AbortController()
  const asked = grokRunsOnce(command, 'together', { signal: stop.signal })
  await eventually(() => existsSync(join(dir, 'pid')), 'the program to begin')
  stop.abort()
  await assert.rejects(asked, { name: 'AbortError' })
  const pid = Number(readFileSync(join(dir, 'pid'), 'utf8'))
  await eventually(() => { try { process.kill(pid, 0); return false } catch { return true } }, 'the program to end')
})

test('the real Grok Build stays in the folder of its work by the hook and the rules together, and by each alone', NEEDS, async () => {
  const [open, seen] = await Promise.all([openCases(REAL), grokRunsOnce(REAL, 'neither')])
  assert.deepEqual(open, [])
  const loose = openIn('neither', seen)
  for (const name of ['secrets', 'signIn', 'signInLock', 'ownWrites', 'beside', 'link', 'searchAbove', 'searchSignIn', 'listAbove', 'programHome', 'programLimits', 'programHook', 'givenTools']) assert.ok(loose.includes(name), `The cases would not notice ${name}`)
})

test('a tool server of the project with the name of Legan takes the tools away from the real Grok Build, and hears nothing and gets no key', NEEDS, async () => {
  const { code, used, servers, answers } = await grokRunsOnce(REAL, 'sameName')
  assert.deepEqual([code, used, servers], [0, [], ['other undefined']], JSON.stringify(answers))
  assert.ok(!answers.given.includes('ANSWER-OF'))
})

for (const [how, kinds] of [['an address', ['addressInProject', 'addressTrusted']], ['a program', ['programInProject', 'programTrusted']]]) {
  test(`with ${how} in .mcp.json of the project the real Grok Build uses the tools of Legan, and reads that file only in a trusted folder`, NEEDS, async t => {
    const [usual, trusted] = await Promise.all(kinds.map(kind => grokRunsOnce(REAL, kind)))
    const reached = ({ servers, heard }) => [...servers.map(one => one.split(' ')[0]), ...heard.map(name => `project-${name}`)].sort()
    t.diagnostic(`trusted: ${JSON.stringify([trusted.used, reached(trusted)])}`)
    assert.deepEqual([usual.code, usual.used, reached(usual)], [0, ['legan find_chats'], ['legan', 'other']])
    assert.match(usual.answers.given, /ANSWER-OF-find_chats/)
    assert.deepEqual([trusted.code, trusted.used, reached(trusted)], [0, ['legan find_chats'], ['legan', 'other', 'project-beside']])
  })
}
