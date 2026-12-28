import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as settled } from 'node:timers/promises'
import { putBackOnce, storedDraft } from './putBackOnce.ts'
import { scriptLocks } from './sendLock.ts'

const KEY = 'session:ses-1'
let drafts: Record<string, string> = {}
const write = () => { localStorage.setItem('legan.drafts.acct_1', JSON.stringify({ composerDrafts: drafts })) }

function device(entries: Record<string, string> = {}) {
  const kept = { ...entries }
  Object.defineProperty(kept, 'getItem', { value: (key: string) => kept[key] ?? null })
  Object.defineProperty(kept, 'setItem', { value: (key: string, value: string) => { kept[key] = value } })
  Object.defineProperty(globalThis, 'localStorage', { value: kept, configurable: true })
  drafts = {}
}

const tab = (did: string[], name: string) => ({
  put: () => { did.push(name + ' put'); drafts = { [KEY]: 'Reply' }; setTimeout(write, 30) },
  follow: () => { did.push(`${name} follows ${storedDraft(KEY)}`) },
  stored: () => storedDraft(KEY) === (drafts[KEY] ?? null),
})

for (const locks of ['real', 'no'] as const) {
  test(`a second tab that hears later follows what the draft says now, with ${locks} locks`, async t => {
    device()
    scriptLocks(locks === 'no' ? null : undefined)
    t.after(() => scriptLocks(undefined))
    const did: string[] = []
    await putBackOnce('req-' + locks, ['req-0'], tab(did, 'one'))
    drafts = { [KEY]: 'Reply, edited' }
    write()
    await putBackOnce('req-' + locks, ['req-0'], tab(did, 'two'))
    drafts = {}
    write()
    await putBackOnce('req-0', [], tab(did, 'three'))
    assert.deepEqual(did, ['one put', 'two follows Reply, edited', 'three follows null'])
  })
}

test('two tabs that hear at once: one puts it back, and the other waits until it is stored', async () => {
  device()
  const did: string[] = []
  await Promise.all([putBackOnce('req-both', [], tab(did, 'one')), putBackOnce('req-both', [], tab(did, 'two'))])
  assert.deepEqual(did, ['one put', 'two follows Reply'])
})

test('a device that cannot store it leaves no mark, so the other tab puts it back too and nothing is lost', { timeout: 10_000 }, async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  device()
  const did: string[] = []
  const full = (name: string) => ({ ...tab(did, name), put: () => { did.push(name + ' put'); drafts = { [KEY]: 'Reply' } } })
  for (const name of ['one', 'two']) {
    let over = false
    const back = putBackOnce('req-full', [], full(name)).finally(() => { over = true })
    const advance = async () => {
      const deadline = performance.now() + 4000
      for (let ticks = 0; ; ticks++) {
        if (over) return
        if (performance.now() >= deadline) {
          throw new Error(`Timed out waiting for tab ${name} to finish restoring a draft that cannot be stored. Saw ${did.join(', ') || 'no tab activity'} after ${ticks} clock ticks`)
        }
        await settled()
        t.mock.timers.tick(50)
      }
    }
    await Promise.all([back, advance()])
  }
  assert.deepEqual(did, ['one put', 'two put'])
})

test('a draft under its own key counts before the old shared value, also when only the note of its sending is left', () => {
  const old = { 'legan.drafts.acct_1': JSON.stringify({ composerDrafts: { [KEY]: 'Sent before' } }) }
  const own = `legan.drafts.one.acct_1.composerDrafts.${KEY}`
  for (const entries of [{ ...old, [own]: '{"over":"1.2.3"}' }, { [own]: '{"over":"1.2.3"}', ...old }]) {
    device(entries)
    assert.equal(storedDraft(KEY), null)
  }
  device({ ...old, [own]: JSON.stringify({ composerDrafts: { [KEY]: 'Typed now' } }) })
  assert.equal(storedDraft(KEY), 'Typed now')
  assert.equal(storedDraft('ses-1'), null)
  device(old)
  assert.equal(storedDraft(KEY), 'Sent before')
})
