import assert from 'node:assert/strict'
import { test } from 'node:test'
import { invitedWorkspace } from './testing/invited.ts'
import { asForNobody, type Ask, type Person } from './testing/addresses.ts'
import { standInComputer } from './testing/standInComputer.ts'

const place = await invitedWorkspace()
const { owner, admin, member, colleague, guest, stranger, platform, channels, fresh, named } = place
const others = [admin, member, colleague, guest, stranger]

const DAY = platform.clock.now().toISOString().slice(0, 10)
const CONVERSATION: ReadonlyArray<readonly [method: string, ask: Ask, told: RegExp]> = [
  ['GET', { path: '/bot/history' }, /Rannoch is blue/],
  ['GET', { path: `/bot/days/${DAY}?zone=UTC` }, /"messages":[1-9]/],
  ['POST', { path: '/bot/search', body: { words: 'Rannoch' } }, /Rannoch is blue/],
  ['GET', { path: '/bot/export' }, /Rannoch is blue/],
  ['GET', { path: '/bot/facts' }, /Rannoch is blue/],
]

test('G1 the conversation of the owner is in nobody’s records and is told to the owner alone', async () => {
  await owner.ok('POST', '/channels/app/messages', { id: 'message-owner', text: 'Remember: Rannoch is blue', seen: null })
  platform.clock.advance(2100)
  while (await channels.processNext()) {}
  await platform.outbox.drain()
  const heard = async (who: Person) => {
    const answers: string[] = []
    for (const [method, ask, told] of CONVERSATION) if (told.test((await who.ask(method, { ...ask, headers: named(who) })).text)) answers.push(`${who.name}: ${ask.path}`)
    return answers
  }
  assert.deepEqual(await heard(owner), CONVERSATION.map(([, { path }]) => `${owner.name}: ${path}`))
  for (const who of others) {
    assert.deepEqual(await heard(who), [])
    const snapshot = await who.ask('GET', { path: '/sync/snapshot', headers: named(who) })
    assert.equal(snapshot.status, who === guest || who === stranger ? 404 : 200)
    assert.doesNotMatch(snapshot.text, /Rannoch/)
    const sent = await who.ask('POST', { path: '/channels/app/messages', headers: named(who), body: { id: fresh(), text: 'Find that message', seen: null } })
    assert.equal(sent.status, 404)
  }
})

test('E8 a file in the conversation of one person is opened by nobody else', async () => {
  const form = new FormData()
  form.set('file', new Blob(['Yarmouth'], { type: 'text/plain' }), 'private.txt')
  const { id } = await owner.ok<{ id: string }>('POST', '/files', form)
  await owner.ok('POST', '/channels/app/messages', { id: 'message-with-file', text: 'Look at this', seen: null, files: [id] })
  platform.clock.advance(2100)
  while (await channels.processNext()) {}
  await platform.outbox.drain()
  const { entries } = await owner.ok<{ entries: Array<{ id: string; text: string | null }> }>('GET', '/bot/history')
  const said = entries.find(one => one.text === 'Look at this')
  assert.ok(said)
  for (const part of ['', '/text']) {
    const ask = (entry: string): Ask => ({ path: `/bot/entries/${entry}/files/${id}${part}` })
    const own = await owner.ask('GET', ask(said.id))
    assert.equal(own.status, 200)
    assert.match(own.text, /Yarmouth/)
    for (const who of others) {
      for (const headers of [named(who), {}]) {
        const { theirs, none } = await asForNobody(who, said.id, entry => ({ ...ask(entry), headers }))
        assert.equal(theirs.status, 404)
        assert.deepEqual(theirs, none, who.name)
      }
    }
  }
})

test('G4 only the owner sees a waiting question from a run they started in their workspace', async () => {
  const desk = await standInComputer(place, owner, 'owner desk')
  const title = 'Question about Freshwater'
  const sessionId = fresh()
  const { run } = await owner.ok<{ run: { id: string } }>('POST', '/runs', { requestId: fresh(), sessionId, message: 'Hello', title, agent: 'claude', model: 'haiku', machineId: desk.machineId })
  const spec = await desk.next(one => one.id === run.id)
  await desk.report(spec, { type: 'started' }, { type: 'question', text: 'Which one?' })
  const { needs } = await owner.ok<{ needs: { run: string; reason: string; title: string }[] }>('GET', '/needs')
  const waiting = needs.find(one => one.run === run.id)
  assert.equal(waiting?.reason, 'waiting')
  assert.equal(waiting.title, title)
  for (const who of others) {
    const answer = await who.ask('GET', { path: '/needs', headers: named(who) })
    assert.equal(answer.status, 404, who.name)
    assert.deepEqual(JSON.parse(answer.text), { error: { code: 'not_found', message: 'Nothing is here.' } })
  }
})

test('F11 only the person who paired a computer sees its plan usage from the shared workspace', async () => {
  const mark = 'a'.repeat(64)
  Object.assign(member.headers, named(member))
  await standInComputer(place, member, 'member laptop', {
    accounts: [{ agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: mark, mark, expiresAt: null }],
    left: [{ agent: 'claude', window: 'five_hour', used: 37, resetsAt: null, agoMs: 0 }],
  })
  for (const who of [owner, ...others]) {
    const answer = await who.ask('GET', { path: '/machines/left', headers: named(who) })
    assert.equal(answer.status, who === guest || who === stranger ? 404 : 200, who.name)
    assert.equal(answer.text.includes('"used":37'), who === member, who.name)
  }
})
