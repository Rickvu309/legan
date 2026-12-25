import assert from 'node:assert/strict'
import { test } from 'node:test'
import { firstPart } from './firstPart.ts'
import { evidence, setupBuilds } from './testing/builds.ts'

const FAMILY = '👩‍👩‍👧‍👦'

test('a text that is too long ends between two characters, and one that fits is left alone', () => {
  assert.equal(firstPart('Remind clients', 6), 'Remind')
  assert.equal(firstPart('Remind', 6), 'Remind')
  assert.equal(firstPart('ab😀c', 3), 'ab')
  assert.equal(firstPart(`ab${FAMILY}c`, 8), 'ab')
  assert.equal(firstPart(`ab${FAMILY}c`, 2 + FAMILY.length), `ab${FAMILY}`)
  assert.equal(firstPart('Nhắc'.normalize('NFD'), 3), 'Nh')
  assert.equal(firstPart('🇻🇳🇻🇳', 6), '🇻🇳')
})

test('one character longer than the room is cut without leaving half of a letter', () => {
  assert.equal(firstPart(FAMILY, 4), '👩\u200d')
  assert.equal(firstPart(`a${'\u0301'.repeat(50)}`, 10).length, 10)
})

test('the title of a build and what it reports end between two characters', async () => {
  const t = await setupBuilds({ title: `${'a'.repeat(193)}${FAMILY.repeat(3)}` })
  await t.press('go')
  const [run] = await t.desk.claim()
  assert.ok(run)
  const sessions = (await t.records.snapshot(t.person.accountId)).records.filter(record => record.collection === 'agentSessions')
  assert.deepEqual(sessions.map(({ data }) => (data as { title?: string }).title), [`WO-1 ${'a'.repeat(193)}`])
  assert.equal(await t.desk.report(run, [{ seq: 1, type: 'done', text: `${'a'.repeat(19_999)}😀 the end`, evidence: evidence() }]), 200)
  assert.equal((await t.attempt(1)).summary, 'a'.repeat(19_999))
})
