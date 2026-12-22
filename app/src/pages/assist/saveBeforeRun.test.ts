import assert from 'node:assert/strict'
import test from 'node:test'
import { runAfter, saveAll } from './saveBeforeRun.ts'
import type { Saved } from './saveBeforeRun.ts'

const DOC = { id: 'd1', title: 'Kiosk sales note' }

function held() {
  let answer: (result: Saved) => void = () => {}
  let refuse: (error: unknown) => void = () => {}
  const saving = new Promise<Saved>((ok, no) => { answer = ok; refuse = no })
  return { saving, answer, refuse }
}

function run(save: Promise<Saved> | null) {
  let starts = 0
  const start = runAfter(() => saveAll([DOC], () => save), async () => { starts++; return 'run' })
  return { start, starts: () => starts }
}

test('with nothing to save, the run leaves before Send returns', async () => {
  const { start, starts } = run(null)
  const sent = start()
  assert.equal(starts(), 1)
  assert.equal(await sent, 'run')
})

test('the run never starts before the server answers the save', async () => {
  const { saving, answer } = held()
  const { start, starts } = run(saving)
  const sent = start()
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(starts(), 0)
  answer({ status: 'saved' })
  assert.equal(await sent, 'run')
  assert.equal(starts(), 1)
})

test('the run waits for the slowest of several documents', async () => {
  const slow = held()
  let started = false
  const saves: Record<string, Promise<Saved> | null> = { a: Promise.resolve({ status: 'saved' }), b: null, c: slow.saving }
  const sent = runAfter(() => saveAll(['a', 'b', 'c'].map(id => ({ id, title: id })), id => saves[id]!), async () => { started = true })()
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(started, false)
  slow.answer({ status: 'saved' })
  await sent
  assert.equal(started, true)
})

test('a refused save, a lost connection and a conflict each stop the run and say why', async () => {
  const cases: [Promise<Saved>, RegExp][] = [
    [Promise.reject(Object.assign(new Error('too big'), { code: 'too_large' })), /^Error: Your edits to “Kiosk sales note” weren’t saved\.$/],
    [Promise.reject(Object.assign(new Error('Legan can’t be reached.'), { network: true })), /can’t be reached/],
    [Promise.resolve({ status: 'conflict', version: { n: 4 } }), /were kept as version 4/],
  ]
  for (const [save, why] of cases) {
    const { start, starts } = run(save)
    await assert.rejects(start(), why)
    assert.equal(starts(), 0)
  }
})
