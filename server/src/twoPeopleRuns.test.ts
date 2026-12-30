import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunSpec } from './modules/machines/index.ts'
import { ownedBy } from './modules/machines/testing/install.ts'
import type { MachineId, RunId } from './platform/index.ts'
import { asForNobody, type Ask, type Person } from './testing/addresses.ts'
import { standInComputer, type StandIn } from './testing/standInComputer.ts'
import { eachFinds, oneWorkspace, pickOf, recordsOf, whoFinds, whoIsTold } from './testing/twoPeople.ts'

type Data = Record<string, unknown>
type Desk = StandIn & { pick: Awaited<ReturnType<typeof pickOf>> }
type Given = { who: Person; desk: Desk; spec: RunSpec; text: string }

const place = await oneWorkspace()
const { platform, runs, fresh, send, owner, admin, member, colleague, guest, stranger } = place
const everyone = [owner, admin, member, colleague, guest]

const paragraph = (text: string) => ({ id: 'b1', type: 'p', text })
const entry = (who: Person) => ({ person: who.accountId, role: 'Can view' })
const DONE = { type: 'done', text: 'Done.', files: [] }
const read = (who: Person) => recordsOf(place, who)

async function document(who: Person, id: string, data: Data = {}): Promise<string[]> {
  const words = [`Title ${id}.`, `Text ${id}.`]
  await who.put('documents', id, { owner: who.accountId, title: words[0], body: [paragraph(words[1] ?? '')], visibility: 'Restricted', ...data })
  return words
}

const shares = (id: string, people: readonly Person[]) => member.patch('documents', id, { access: people.map(entry) })

async function upload(who: Person, name: string, words: string): Promise<string> {
  const form = new FormData()
  form.set('file', new Blob([words], { type: 'text/plain' }), name)
  return (await who.ok<{ id: string }>('POST', '/files', form)).id
}

const desks = new Map<Person, Desk>()

async function desk(who: Person): Promise<Desk> {
  const made = await standInComputer(place, who, `${who.name} desk`)
  const computer = { ...made, pick: await pickOf(place, who, made) }
  await who.ok('PUT', `/machines/${computer.machineId}/at-once`, { atOnce: 4 })
  await ownedBy(platform.db, computer.machineId as MachineId, who.accountId)
  desks.set(who, computer)
  return computer
}

const ownDesk = await desk(owner)
const memberDesk = await desk(member)
const colleagueDesk = await desk(colleague)
await owner.put('settings', 'computer', { agent: 'claude', models: {}, machine: ownDesk.machineId })

async function claimed(): Promise<Given[]> {
  const given: Given[] = []
  for (const [who, computer] of desks) {
    for (const spec of await computer.claim()) {
      const files: string[] = []
      for (const { fileId } of spec.inputs) files.push((await send('GET', { path: `/runner/runs/${spec.id}/inputs/${fileId}`, headers: computer.headers })).text)
      given.push({ who, desk: computer, spec, text: [spec.prompt, ...files].join('\n') })
    }
  }
  return given
}

async function allDone(): Promise<Given[]> {
  const given = await claimed()
  for (const { desk: computer, spec } of given) await computer.report(spec, { type: 'started' }, DONE)
  return given
}

const asks = (more: Data): Ask => ({ path: '/runs', body: { requestId: fresh(), sessionId: fresh(), message: 'Hello', ...more } })

async function starts(who: Person, more: Data): Promise<RunId> {
  const { status, text } = await who.ask('POST', asks(more))
  assert.equal(status, 200, text)
  return (JSON.parse(text) as { run: { id: RunId } }).run.id
}

async function works(who: Person, more: Data, agentSession: string): Promise<Given> {
  const id = await starts(who, more)
  const given = await claimed()
  const own = given.find(({ spec }) => spec.id === id)
  assert.ok(own, `${who.name} started ${id}, and the computers were given ${given.map(({ spec }) => spec.id).join(', ')}`)
  for (const { desk: computer, spec } of given) if (spec.id !== id) await computer.report(spec, { type: 'started' }, DONE)
  await own.desk.report(own.spec, { type: 'started', sessionId: agentSession })
  return own
}

const run = (id: string): Ask => ({ path: `/runs/${id}` })
const events = (id: string): Ask => ({ path: `/runs/${id}/events` })

test('F1 a run, its question, steps and result are read by who may open everything it was given', async () => {
  await document(member, 'given-listed', { access: [entry(colleague)] })
  await document(member, 'given-closed')
  const told = async (name: string, sources: readonly string[]) => {
    const words = [`Message ${name}.`, `Step ${name}.`, `Result ${name}.`, `file-${name}.txt`, `Question ${name}?`]
    const ends = await works(member, { message: words[0], sources, pick: memberDesk.pick }, `agent-session-${name}-1`)
    const file = await memberDesk.upload(ends.spec, `file-${name}.txt`, 'Bytes')
    await memberDesk.report(ends.spec, { type: 'text', text: words[1] }, { type: 'done', text: words[2], files: [file] })
    const waits = await works(member, { sources, pick: memberDesk.pick }, `agent-session-${name}-2`)
    await memberDesk.report(waits.spec, { type: 'question', text: words[4] })
    const ids = [ends.spec.id, waits.spec.id]
    const from = async (who: Person) => {
      const answers = [await read(who)]
      for (const id of ids) for (const ask of [run, events]) answers.push((await who.ask('GET', ask(id))).text)
      return answers.join('\n')
    }
    assert.deepEqual(await whoFinds([member, stranger], words, from), eachFinds([member], words))
    for (const id of ids) assert.deepEqual(await whoIsTold([stranger], id, [run, events]), [])
    return { words, ids, from }
  }
  const listed = await told('listed', ['given-listed'])
  const closed = await told('closed', ['given-listed', 'given-closed'])
  const found = [...await whoFinds(everyone, listed.words, listed.from), ...await whoFinds(everyone, closed.words, closed.from)]
  for (const id of listed.ids) found.push(...await whoIsTold([owner, admin, guest], id, [run, events]))
  for (const id of closed.ids) found.push(...await whoIsTold([owner, admin, colleague, guest], id, [run, events]))
  assert.deepEqual(found, [...eachFinds([member, colleague], listed.words), ...eachFinds([member], closed.words)])
})

await member.put('teams', 'quiet', { id: 'quiet', name: 'Quiet', access: 'invite', members: [member.accountId] })
await member.put('projects', 'launch', { id: 'launch', name: 'Lamorna', team: 'quiet', members: [member.accountId] })

test('F2 a closed document, issue, project and file is neither used nor named when work is started or asked about', async () => {
  await document(member, 'start-page')
  await document(member, 'start-source')
  await member.put('issues', 'start-issue', { title: 'Title start-issue.', status: 'todo', team: 'quiet', project: null, priority: 'none', assignee: null, creator: null, labels: [] })
  const closed: ReadonlyArray<readonly [word: string, id: string, more: (id: string) => Data]> = [
    ['Title start-page.', 'start-page', documentId => ({ documentId })],
    ['Text start-source.', 'start-source', id => ({ sources: [id] })],
    ['Title start-issue.', 'start-issue', issueId => ({ issueId })],
    ['Lamorna', 'launch', projectId => ({ projectId })],
    ['Marazion', await upload(member, 'Marazion.txt', 'Marazion'), fileId => ({ files: [{ fileId }] })],
  ]
  const used = async (who: Person) => {
    const found: string[] = []
    for (const [word, id, more] of closed) {
      const { theirs, none } = await asForNobody(who, id, one => asks(more(one)), 'POST')
      const about = await asForNobody(who, id, one => ({ path: '/runs/resolve', body: { kind: 'chat', ...more(one) } }), 'POST')
      if ((await allDone()).some(({ text }) => text.includes(word))) found.push(`${who.name} is given ${word}`)
      for (const [name, one, other] of [['a start', theirs, none], ['a question', about.theirs, about.none]] as const) {
        if (JSON.stringify(one) !== JSON.stringify(other)) found.push(`${who.name}: ${name} with ${word} answered ${one.status} ${one.text.slice(0, 80)}, not ${other.status} ${other.text.slice(0, 80)}`)
      }
    }
    return found
  }
  const own = await used(member)
  assert.deepEqual(closed.map(([word]) => `${member.name} is given ${word}`).filter(one => !own.includes(one)), [])
  assert.deepEqual(await used(stranger), [])
  assert.deepEqual(await used(colleague), [])
})

test('F3 only who started a run stops it, answers it and goes on with it', async () => {
  const acts: ReadonlyArray<readonly [name: string, end: Data | null, ask: (id: string, sessionId: string) => Ask]> = [
    ['stops it', null, id => ({ path: `/runs/${id}/stop`, body: {} })],
    ['answers it', { type: 'question', text: 'Which year?' }, id => ({ path: `/runs/${id}/answer`, body: { requestId: fresh(), text: 'This one' } })],
    ['goes on with it', DONE, (_id, sessionId) => asks({ sessionId })],
  ]
  const acted = async (who: Person) => {
    const changed: string[] = []
    for (const [n, [name, end, ask]] of acts.entries()) {
      const sessionId = `acts-${who.name}-${n}`
      const { spec } = await works(member, { sessionId, pick: memberDesk.pick }, `agent-session-${sessionId}`)
      if (end) await memberDesk.report(spec, end)
      const now = async () => JSON.stringify([(await member.all('agentSessions')).find(({ id }) => id === sessionId), (await member.ask('GET', run(spec.id))).text])
      const before = await now()
      await who.ask('POST', ask(spec.id, sessionId))
      const altered = await now() !== before
      if (!end) await memberDesk.report(spec, DONE)
      const next = await allDone()
      if (altered || next.some(given => given.spec.sessionId === sessionId)) changed.push(`${who.name} ${name}`)
    }
    return changed
  }
  assert.deepEqual(await acted(member), acts.map(([name]) => `${member.name} ${name}`))
  assert.deepEqual(await acted(stranger), [])
  const changed: string[] = []
  for (const who of [owner, admin, colleague, guest]) changed.push(...await acted(who))
  assert.deepEqual(changed, [])
})

const refusalOf = ({ status, text }: { status: number; text: string }) => [status, (JSON.parse(text) as { error?: { code: string } }).error?.code]
const again = (id: string): Ask => ({ path: `/runs/${id}/rerun`, body: { requestId: fresh() } })

test('F3 work without an issue is tried again only by who started it', async () => {
  await document(member, 'again-open', { visibility: 'Workspace' })
  await document(member, 'again-closed')
  const of = async (name: string) => {
    const given = await works(member, { sessionId: `tried-${name}`, sources: [`again-${name}`], pick: memberDesk.pick }, `agent-session-tried-${name}`)
    assert.match(given.text, new RegExp(`Text again-${name}\\.`))
    await memberDesk.report(given.spec, { type: 'done', text: `Result again-${name}.`, files: [] })
    return given
  }
  const [open, closed] = [await of('open'), await of('closed')]
  assert.deepEqual(refusalOf(await colleague.ask('POST', again(open.spec.id))), [409, 'issue_required'])
  assert.deepEqual(await allDone(), [])
  const { theirs, none } = await asForNobody(colleague, closed.spec.id, again, 'POST')
  assert.deepEqual(await allDone(), [])
  assert.ok(!theirs.text.includes('again-closed'))
  assert.deepEqual(theirs, none)
})

test('F4 work with a closed document goes to the computer of who asked', async () => {
  await document(member, 'place-closed')
  const goesTo = async (computer: Desk) => {
    const { status } = await member.ask('POST', asks({ sources: ['place-closed'], pick: computer.pick }))
    const given = await allDone()
    return { status, computers: given.map(({ who }) => who.name) }
  }
  assert.deepEqual(await goesTo(memberDesk), { status: 200, computers: [member.name] })
  assert.deepEqual(await goesTo(ownDesk), { status: 403, computers: [] })
})

test('F4 work is refused when who asked has no computer', async () => {
  await document(admin, 'place-none')
  assert.deepEqual(refusalOf(await admin.ask('POST', asks({ sources: ['place-none'] }))), [403, 'not_your_source'])
  assert.deepEqual(await allDone(), [])
})

test('F5 work that waits does not start once its document is closed to who asked', async () => {
  const words = await document(member, 'lost-waiting', { access: [entry(colleague)] })
  const ask = () => starts(colleague, { sources: ['lost-waiting'], pick: colleagueDesk.pick })
  await ask()
  assert.deepEqual((await allDone()).map(({ text }) => words.filter(word => text.includes(word))), [words])
  await ask()
  await shares('lost-waiting', [])
  const given = await allDone()
  assert.deepEqual(given.map(({ who }) => who.name), [])
})

const runDetails = (id: string) => async (who: Person) => [await read(who), (await who.ask('GET', run(id))).text, (await who.ask('GET', events(id))).text].join('\n')

test('F5 work that runs stops once its document is closed to who asked, and its result is not used', async () => {
  await document(member, 'lost-running', { access: [entry(colleague)] })
  const ask = (name: string) => works(colleague, { sources: ['lost-running'], pick: colleagueDesk.pick }, `agent-session-${name}`)
  const kept = await ask('kept')
  await colleagueDesk.report(kept.spec, { type: 'done', text: 'Result kept.', files: [] })
  assert.deepEqual(await whoFinds([colleague], ['Result kept.'], runDetails(kept.spec.id)), eachFinds([colleague], ['Result kept.']))
  const lost = await ask('lost')
  await shares('lost-running', [])
  await platform.outbox.drain()
  await claimed()
  const state = (await runs.get(owner.accountId, lost.spec.id))?.state
  await colleagueDesk.report(lost.spec, { type: 'done', text: 'Result lost.', files: [] })
  assert.notEqual(state, 'running')
  assert.deepEqual(await whoFinds(everyone, ['Result lost.'], runDetails(lost.spec.id)), [])
})

const talks = async (sessionId: string, n: number, more: Data = {}) => {
  const { spec } = await works(colleague, { sessionId, pick: colleagueDesk.pick, ...more }, `agent-${sessionId}-${n}`)
  await colleagueDesk.report(spec, DONE)
  return { goesOn: spec.resumeSessionId ?? null, folder: spec.folder }
}

test('F6 a session goes on when its document is closed and opened again before the next start', async () => {
  await document(member, 'back-before', { access: [entry(colleague)] })
  await talks('back-before', 1, { sources: ['back-before'] })
  await shares('back-before', [])
  await shares('back-before', [colleague])
  const { goesOn } = await talks('back-before', 2)
  assert.equal(goesOn, 'agent-back-before-1')
})

test('F6 a start while the document is closed is fresh, and the older session does not come back', async () => {
  await document(member, 'back-after', { access: [entry(colleague)] })
  const first = await talks('back-after', 1, { sources: ['back-after'] })
  await shares('back-after', [])
  const during = await talks('back-after', 2)
  await shares('back-after', [colleague])
  const later = await talks('back-after', 3)
  assert.deepEqual([during.goesOn, during.folder === first.folder], [null, false])
  assert.deepEqual([later.goesOn, later.folder === first.folder], ['agent-back-after-2', false])
})

test('F7 a refused answer or continuation leaves the starter’s conversation and folder intact', async () => {
  for (const answering of [true, false]) {
    const sessionId = answering ? 'person-answered' : 'person-continued'
    const fileId = await upload(member, sessionId + '.txt', 'Earlier')
    const { spec } = await works(member, { sessionId, files: [{ fileId }], pick: memberDesk.pick }, 'agent-' + sessionId)
    await memberDesk.report(spec, answering ? { type: 'question', text: 'Which one?' } : DONE)
    const next = (): Ask => answering
      ? { path: `/runs/${spec.id}/answer`, body: { requestId: fresh(), text: 'This one' } }
      : asks({ sessionId })
    const denied = await colleague.ask('POST', next())
    assert.deepEqual(refusalOf(denied), answering ? [403, 'starter_answers'] : [404, 'not_found'])
    assert.deepEqual(await allDone(), [])
    const accepted = await member.ask('POST', next())
    assert.equal(accepted.status, 200, accepted.text)
    const continued = await allDone()
    assert.deepEqual(continued.map(job => [job.who.name, job.spec.resumeSessionId, job.spec.folder]), [[member.name, 'agent-' + sessionId, spec.folder]])
  }
})

test('F10 the work of another person names no computer, account or folder', async () => {
  const { spec } = await works(owner, { message: 'Message shown.', pick: ownDesk.pick }, 'agent-session-shown')
  await ownDesk.report(spec, { type: 'done', text: 'Result shown.', files: [] })
  const from = runDetails(spec.id)
  const identifiers = [ownDesk.machineId, ownDesk.pick.source]
  assert.deepEqual(await whoFinds([owner], identifiers, from), eachFinds([owner], identifiers))
  await starts(owner, { sessionId: spec.sessionId, pick: ownDesk.pick })
  const next = await allDone()
  assert.ok(spec.folder)
  assert.deepEqual(next.map(given => [given.who.name, given.spec.folder]), [[owner.name, spec.folder]])
  const words = [...identifiers, spec.folder]
  assert.deepEqual(await whoFinds([stranger], words, from), [])
  assert.deepEqual(await whoFinds([admin, member, colleague, guest], words, from), [])
})

test('F11 only the starter sees the computer in their weekly usage', async () => {
  const { spec } = await works(member, { pick: memberDesk.pick }, 'agent-session-counted')
  await memberDesk.report(spec, { ...DONE, tokens: { total: { haiku: { fresh: 7, cached: 0, written: 0, output: 5 } } } })
  for (const who of [...everyone, stranger]) {
    const usage = await who.ask('GET', { path: '/runs/tokens?from=2026-12-10&days=7&zone=UTC', headers: { 'x-legan-workspace': owner.accountId } })
    assert.equal(usage.status, who === stranger || who === guest ? 404 : 200, who.name)
    assert.equal(usage.text.includes(memberDesk.machineId), who === member, who.name)
  }
})

const oneRequest = (who: Person, message: string) => asks({ requestId: 'one-request', sessionId: `request-${who.name}`, message })
const asked = async (who: Person, message: string) => {
  const { status, text } = await who.ask('POST', oneRequest(who, message))
  assert.equal(status, 200, text)
  const { run: { id } } = JSON.parse(text) as { run: { id: RunId } }
  return { id, text }
}

test('F13 the request id of another person’s work answers as if nothing is there', async () => {
  const theirs = await asked(member, 'Message first.')
  assert.equal((await asked(member, 'Message first.')).id, theirs.id)
  const refused = await colleague.ask('POST', oneRequest(colleague, 'Message second.'))
  assert.deepEqual(refusalOf(refused), [404, 'not_found'])
  for (const word of ['Message first.', theirs.id, `request-${member.name}`]) assert.ok(!refused.text.includes(word), word)
  const other = await asked(stranger, 'Message third.')
  await allDone()
  assert.deepEqual([other.id === theirs.id, other.text.includes('Message third.')], [false, true])
})

test('F12 the computer of a person who left takes no work and is given no input', async () => {
  const left = await desk(admin)
  const fileId = await upload(admin, 'left.txt', 'Handed over')
  const { spec } = await works(admin, { files: [{ fileId }], pick: left.pick }, 'agent-session-left')
  const input = () => send('GET', { path: `/runner/runs/${spec.id}/inputs/${fileId}`, headers: left.headers })
  assert.equal((await input()).text, 'Handed over')
  const queued = await starts(admin, { pick: left.pick })
  await owner.ok('DELETE', '/members/' + admin.accountId, undefined, { 'x-legan-workspace': owner.accountId })
  const poll = await send('POST', { path: '/runner/poll', headers: left.headers, body: { running: [spec.id], agents: [] } })
  assert.deepEqual(refusalOf(poll), [401, 'device_unauthorized'])
  const handed = await input()
  assert.deepEqual(refusalOf(handed), [401, 'device_unauthorized'])
  assert.ok(!handed.text.includes('Handed over'))
  for (const id of [spec.id, queued]) assert.equal((await runs.get(owner.accountId, id))?.state, 'stopped')
})
