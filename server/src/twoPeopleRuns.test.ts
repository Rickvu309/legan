import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunSpec } from './modules/machines/index.ts'
import { ownedBy } from './modules/machines/testing/install.ts'
import type { MachineId, RunId } from './platform/index.ts'
import { asForNobody, type Ask, type Person } from './testing/addresses.ts'
import { standInComputer, type StandIn } from './testing/standInComputer.ts'
import { eachFinds, oneWorkspace, pickOf, recordsOf, waitsFor, whoFinds, whoIsTold } from './testing/twoPeople.ts'

type Data = Record<string, unknown>
type Desk = StandIn & { pick: Awaited<ReturnType<typeof pickOf>> }
type Given = { who: Person; desk: Desk; spec: RunSpec; text: string }

const place = await oneWorkspace()
const { platform, runs, fresh, send, owner, admin, member, colleague, guest, stranger, leaves } = place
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

const shares = (id: string, people: readonly Person[]) => member.ok('POST', '/sync/mutations', { mutations: [{ mutationId: fresh(), collection: 'documents', id, op: 'patch', data: { access: people.map(entry) } }] })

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

async function starts(who: Person, more: Data): Promise<string> {
  const { status, text } = await who.ask('POST', asks(more))
  assert.equal(status, 200, text)
  return (JSON.parse(text) as { run: { id: string } }).run.id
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

test('F1 a run, its question, steps and result are read by who may open everything it was given', async t => {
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
  await waitsFor(t, '6a', async () => {
    const found = [...await whoFinds(everyone, listed.words, listed.from), ...await whoFinds(everyone, closed.words, closed.from)]
    for (const id of listed.ids) found.push(...await whoIsTold([owner, admin, guest], id, [run, events]))
    for (const id of closed.ids) found.push(...await whoIsTold([owner, admin, colleague, guest], id, [run, events]))
    assert.deepEqual(found, [...eachFinds([member, colleague], listed.words), ...eachFinds([member], closed.words)])
  })
})

await owner.put('teams', 'quiet', { id: 'quiet', name: 'Quiet', access: 'invite', members: [member.accountId] })
await owner.put('projects', 'launch', { id: 'launch', name: 'Lamorna', team: 'quiet', members: [member.accountId] })

test('F2 a closed document, issue, project and file is neither used nor named when work is started or asked about', async t => {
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
  await waitsFor(t, '6a, 6c', async () => assert.deepEqual(await used(colleague), []))
})

test('F3 only who started a run stops it, answers it and goes on with it', async t => {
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
      if (await now() !== before) changed.push(`${who.name} ${name}`)
      if (!end) await memberDesk.report(spec, DONE)
      await allDone()
    }
    return changed
  }
  assert.deepEqual(await acted(member), acts.map(([name]) => `${member.name} ${name}`))
  assert.deepEqual(await acted(stranger), [])
  await waitsFor(t, '6a, 6c', async () => {
    const changed: string[] = []
    for (const who of [owner, admin, colleague, guest]) changed.push(...await acted(who))
    assert.deepEqual(changed, [])
  })
})

const again = (id: string): Ask => ({ path: `/runs/${id}/rerun`, body: { requestId: fresh() } })

test('F3 a run that another person tries again is fresh work with their own rights', async t => {
  await document(member, 'again-open', { visibility: 'Workspace' })
  await document(member, 'again-closed')
  const of = async (name: string) => {
    const given = await works(member, { sessionId: `tried-${name}`, sources: [`again-${name}`], pick: memberDesk.pick }, `agent-session-tried-${name}`)
    assert.match(given.text, new RegExp(`Text again-${name}\\.`))
    await memberDesk.report(given.spec, { type: 'done', text: `Result again-${name}.`, files: [] })
    return given
  }
  const [open, closed] = [await of('open'), await of('closed')]
  const tried = await colleague.ask('POST', again(open.spec.id))
  const fromOpen = await allDone()
  const { theirs, none } = await asForNobody(colleague, closed.spec.id, again, 'POST')
  const fromClosed = await allDone()
  await waitsFor(t, '6a, 6c', async () => {
    assert.equal(tried.status, 200, tried.text)
    assert.deepEqual(fromOpen.map(({ spec, text }) => ({ goesOn: spec.resumeSessionId ?? null, sameFolder: spec.folder === open.spec.folder, result: text.includes('Result again-open.'), document: text.includes('Text again-open.') })), [{ goesOn: null, sameFolder: false, result: false, document: true }])
    assert.deepEqual(fromClosed.map(({ text }) => text.includes('Text again-closed.')), [])
    assert.deepEqual(theirs, none)
  })
})

test('F4 work with a closed document goes to the computer of who asked', async t => {
  await document(member, 'place-closed')
  const goesTo = async (computer: Desk) => {
    const { status } = await member.ask('POST', asks({ sources: ['place-closed'], pick: computer.pick }))
    const given = await allDone()
    return { status, computers: given.map(({ who }) => who.name) }
  }
  assert.deepEqual(await goesTo(memberDesk), { status: 200, computers: [member.name] })
  const { computers } = await goesTo(ownDesk)
  await waitsFor(t, '6b', async () => assert.deepEqual(computers.filter(name => name !== member.name), []))
})

test('F4 work with a closed document waits and says why when who asked has no computer', async t => {
  await document(admin, 'place-none')
  await waitsFor(t, '6b', async () => {
    const id = await starts(admin, { sources: ['place-none'] })
    const given = (await allDone()).map(({ who }) => who.name)
    const view = (await admin.ok<{ run: { state: string; queuedReason: string | null } }>('GET', `/runs/${id}`)).run
    assert.deepEqual([given, view.state, !!view.queuedReason], [[], 'queued', true])
  })
})

test('F5 work that waits does not start once its document is closed to who asked', async t => {
  const words = await document(member, 'lost-waiting', { access: [entry(colleague)] })
  const ask = () => starts(colleague, { sources: ['lost-waiting'], pick: colleagueDesk.pick })
  await ask()
  assert.deepEqual((await allDone()).map(({ text }) => words.filter(word => text.includes(word))), [words])
  await ask()
  await shares('lost-waiting', [])
  const given = await allDone()
  await waitsFor(t, '6b', async () => assert.deepEqual(given.map(({ who }) => who.name), []))
})

test('F5 work that runs stops once its document is closed to who asked, and its result is not used', async t => {
  await document(member, 'lost-running', { access: [entry(colleague)] })
  const ask = (name: string) => works(colleague, { sources: ['lost-running'], pick: colleagueDesk.pick }, `agent-session-${name}`)
  const kept = await ask('kept')
  await colleagueDesk.report(kept.spec, { type: 'done', text: 'Result kept.', files: [] })
  assert.deepEqual(await whoFinds([colleague], ['Result kept.'], read), eachFinds([colleague], ['Result kept.']))
  const lost = await ask('lost')
  await shares('lost-running', [])
  await platform.outbox.drain()
  await claimed()
  const state = (await runs.get(owner.accountId, lost.spec.id))?.state
  await colleagueDesk.report(lost.spec, { type: 'done', text: 'Result lost.', files: [] })
  await waitsFor(t, '6b', async () => {
    assert.notEqual(state, 'running')
    assert.deepEqual(await whoFinds(everyone, ['Result lost.'], read), [])
  })
})

const talks = async (sessionId: string, n: number, more: Data = {}) => {
  const { spec } = await works(colleague, { sessionId, pick: colleagueDesk.pick, ...more }, `agent-${sessionId}-${n}`)
  await colleagueDesk.report(spec, DONE)
  return { goesOn: spec.resumeSessionId ?? null, folder: spec.folder }
}

test('F6 a session goes on when its document is closed and opened again before the next start', async t => {
  await document(member, 'back-before', { access: [entry(colleague)] })
  await talks('back-before', 1, { sources: ['back-before'] })
  await shares('back-before', [])
  await shares('back-before', [colleague])
  const { goesOn } = await talks('back-before', 2)
  await waitsFor(t, '6c', async () => assert.equal(goesOn, 'agent-back-before-1'))
})

test('F6 a start while the document is closed is fresh, and the older session does not come back', async t => {
  await document(member, 'back-after', { access: [entry(colleague)] })
  const first = await talks('back-after', 1, { sources: ['back-after'] })
  await shares('back-after', [])
  const during = await talks('back-after', 2)
  await shares('back-after', [colleague])
  const later = await talks('back-after', 3)
  await waitsFor(t, '6c', async () => {
    assert.deepEqual([during.goesOn, during.folder === first.folder], [null, false])
    assert.deepEqual([later.goesOn, later.folder === first.folder], ['agent-back-after-2', false])
  })
})

const answers = (id: string): Ask => ({ path: `/runs/${id}/answer`, body: { requestId: fresh(), text: 'This one' } })
const goesOn = (_id: string, sessionId: string) => asks({ sessionId })

test('F7 another person who answers or goes on starts fresh, and so does the first person after them', async t => {
  const carried = async (name: string, other: Person, end: Data, ask: (id: string, sessionId: string) => Ask) => {
    const sessionId = `person-${name}`
    const words = [`Message ${name}.`, `Said ${name}.`, `earlier-${name}.txt`]
    const fileId = await upload(member, `earlier-${name}.txt`, 'Earlier')
    const earlier = await works(member, { sessionId, message: words[0], files: [{ fileId }], pick: memberDesk.pick }, `agent-${sessionId}`)
    await memberDesk.report(earlier.spec, { ...end, text: words[1] })
    await other.ask('POST', ask(earlier.spec.id, sessionId))
    const next = await allDone()
    await member.ask('POST', asks({ sessionId, pick: memberDesk.pick }))
    const kept = (given: readonly Given[]) => given.flatMap(({ spec, text }) => [
      ...(spec.resumeSessionId ? ['goes on'] : []), ...(spec.folder === earlier.spec.folder ? ['same folder'] : []), ...words.filter(word => text.includes(word)),
    ])
    const last = kept(await allDone())
    return { next: kept(next), after: next.some(({ spec }) => spec.sessionId === sessionId) ? last : [] }
  }
  const own = await carried('own', member, DONE, (_id, sessionId) => asks({ sessionId, pick: memberDesk.pick }))
  assert.deepEqual(own.next, ['goes on', 'same folder'])
  const found = [await carried('answered', colleague, { type: 'question' }, answers), await carried('continued', colleague, DONE, goesOn)]
  await waitsFor(t, '6c', async () => assert.deepEqual(found.map(({ next, after }) => [next, after.includes('same folder')]), [[[], false], [[], false]]))
})

test('F10 the work of another person names no computer, account or folder', async t => {
  const { spec } = await works(owner, { message: 'Message shown.', pick: ownDesk.pick }, 'agent-session-shown')
  await ownDesk.report(spec, { type: 'done', text: 'Result shown.', files: [] })
  const from = async (who: Person) => [await read(who), (await who.ask('GET', run(spec.id))).text, (await who.ask('GET', events(spec.id))).text].join('\n')
  const words = [ownDesk.machineId, ownDesk.pick.source, spec.folder]
  assert.deepEqual(await whoFinds([owner], words, from), eachFinds([owner], words))
  assert.deepEqual(await whoFinds([stranger], words, from), [])
  await waitsFor(t, 'LEG-787', async () => assert.deepEqual(await whoFinds([admin, member, colleague, guest], words, from), []))
})

const usage = async (who: Person) => [(await who.ask('GET', { path: '/runs/tokens?from=2026-12-10&days=7&zone=UTC' })).text, (await who.ask('GET', { path: '/machines/left' })).text].join('\n')

test('F11 a person is told the use of their own computers alone', async t => {
  const { spec } = await works(member, { pick: memberDesk.pick }, 'agent-session-counted')
  await memberDesk.report(spec, { ...DONE, tokens: { total: { haiku: { fresh: 7, cached: 0, written: 0, output: 5 } } } })
  const mark = 'a'.repeat(64)
  await standInComputer(place, member, 'member laptop', { accounts: [{ ...memberDesk.signIn, fingerprint: mark, mark }], left: [{ agent: 'claude', window: 'five_hour', used: 37, resetsAt: null, agoMs: 0 }] })
  const words = [memberDesk.machineId, '"used":37']
  assert.deepEqual(await whoFinds([member], words, usage), eachFinds([member], words))
  assert.deepEqual(await whoFinds([stranger], words, usage), [])
  await waitsFor(t, 'LEG-787', async () => assert.deepEqual(await whoFinds([owner, admin, colleague, guest], words, usage), []))
})

const asked = async (who: Person, message: string) => {
  const { status, text } = await who.ask('POST', asks({ requestId: 'one-request', sessionId: `request-${who.name}`, message }))
  assert.equal(status, 200, text)
  const { run: { id } } = JSON.parse(text) as { run: { id: RunId } }
  return { id, text }
}

test('F13 work under the request id of another person’s work is work of its own', async t => {
  const theirs = await asked(member, 'Message first.')
  assert.equal((await asked(member, 'Message first.')).id, theirs.id)
  const other = await asked(stranger, 'Message third.')
  await allDone()
  assert.deepEqual([other.id === theirs.id, other.text.includes('Message third.')], [false, true])
  await waitsFor(t, '6a', async () => {
    const own = await asked(colleague, 'Message second.')
    assert.deepEqual([own.id === theirs.id, own.text.includes('Message first.'), own.text.includes('Message second.')], [false, false, true])
  })
})

test('F12 the computer of a person who left takes no work and is given no input', async t => {
  const left = await desk(admin)
  const fileId = await upload(admin, 'left.txt', 'Handed over')
  const { spec } = await works(admin, { files: [{ fileId }], pick: left.pick }, 'agent-session-left')
  const input = async () => (await send('GET', { path: `/runner/runs/${spec.id}/inputs/${fileId}`, headers: left.headers })).text
  assert.equal(await input(), 'Handed over')
  await starts(admin, { pick: left.pick })
  assert.ok(leaves(admin))
  const takes = await left.claim().then(given => given.length, () => 0)
  const handed = await input()
  await waitsFor(t, 'LEG-787, 6b', async () => assert.deepEqual([takes, handed.includes('Handed over')], [0, false]))
})
