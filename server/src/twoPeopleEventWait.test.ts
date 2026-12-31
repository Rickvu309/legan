import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import type { Person } from './testing/addresses.ts'
import { standInComputer } from './testing/standInComputer.ts'
import { oneWorkspace, pickOf } from './testing/twoPeople.ts'

const place = await oneWorkspace()
const { owner, member, colleague, records, fresh } = place
const desk = await standInComputer(place, owner, 'Studio')
const pick = await pickOf(place, owner, desk)

async function follow(reader: Person, document: string | null, revoke: () => Promise<void>) {
  const body = { requestId: fresh(), sessionId: fresh(), message: 'Read this', pick, sources: document ? [document] : [] }
  const { run } = await owner.ok<{ run: { id: string } }>('POST', '/runs', body)
  const spec = await desk.next(one => one.id === run.id)
  await desk.report(spec, { type: 'started' })
  const path = `/runs/${run.id}/events`
  const read = () => reader.ask('GET', { path })
  const first = await read()
  assert.equal(first.status, 200)
  const { lastSeq } = JSON.parse(first.text) as { lastSeq: number }
  assert.ok(lastSeq > 0)
  const wait = (who: Person) => who.ask('GET', { path: `${path}?after=${lastSeq}&wait=1` })
  const pending = wait(reader)
  const control = wait(owner)
  assert.equal(await Promise.race([pending, control, delay(100)]), undefined)
  await revoke()
  const early = !document && await Promise.race([pending.then(() => true), delay(1000, false, { ref: false })])
  await desk.report(spec, { type: 'text', text: 'Next event' }, { type: 'done', text: 'Finished', files: [] })
  const [held, kept, immediate] = await Promise.all([pending, control, read()])
  assert.equal(kept.status, 200)
  assert.match(kept.text, /Next event/)
  const answers = [held, immediate].map(answer => [answer.status, answer.text.includes('Next event')])
  assert.deepEqual({ early, answers }, { early: !document, answers: [[404, false], [404, false]] })
}

test('F19 leaving ends the open request before another event arrives', () => follow(member, null, async () => {
  await owner.ok('DELETE', '/members/' + member.accountId, undefined, { 'x-legan-workspace': owner.accountId })
}))

test('F19 a reader who loses access to the document gets no more events', async () => {
  await owner.put('documents', 'brief', { owner: 'mv', title: 'Brief', visibility: 'Restricted', access: [{ person: colleague.accountId, role: 'Can view' }] })
  const visible = async () => (await records.openTo({ workspace: owner.accountId, person: colleague.accountId }, ['brief'])).has('brief')
  assert.equal(await visible(), true)
  await follow(colleague, 'brief', async () => {
    await owner.patch('documents', 'brief', { access: [] })
    assert.equal(await visible(), false)
  })
})
