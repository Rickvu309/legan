import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { LATEST_RUNNER_VERSION, type RunnerCommand, type RunSpec } from '../machines/index.ts'
import { settleAll } from './testing/chatting.ts'
import { CLAUDE, sendEmail } from './testing/support.ts'
import { talking } from './testing/talking.ts'

const FAILS = [{ seq: 1, type: 'started' }, { seq: 2, type: 'failed', error: 'Out of credit' }]

const rules = (n: number) => ({ title: `Rules ${n}`, issue: null, owner: null, body: [{ type: 'p', text: `Rule ${n} says to open at eight.` }] })

async function withDocuments(t: TestContext, made: number | readonly Record<string, unknown>[] = 1) {
  const c = await talking(t)
  let writes = 0
  const write = async (collection: string, id: string, op: 'put' | 'patch' | 'delete', data: Record<string, unknown> = {}, accountId = c.accountId, baseRev?: number) => {
    const [result] = await c.records.mutate<string>(accountId, 'browser', [{ mutationId: `w-${++writes}`, collection, id, op, ...(op !== 'delete' && { data }), ...(baseRev !== undefined && { baseRev }) }])
    assert.equal(result?.status, 'applied')
  }
  for (const [i, data] of (typeof made === 'number' ? Array.from({ length: made }, (_, n) => rules(n + 1)) : made).entries()) await write('documents', `doc-rules${i + 1}`, 'put', data)
  const propose = async (open: readonly string[], text: string, question = 'Is that fine?') => {
    await c.write('Look at my rules. Say what you would cut and ask me')
    const turn = await c.turn()
    assert.match(await turn.use('find_work', { words: 'Rules' }), /doc-rules1/)
    for (const id of open) assert.match(await turn.use('read_work', { id }), /open at eight/)
    await turn.done(`${text}\nLEGAN_ASKS: ${question}`)
    await c.settle()
    c.platform.clock.advance(1000)
  }
  const agree = async (item?: string) => {
    await c.write(item ? `Yes, do exactly that in ${item}` : 'Yes, do exactly that')
    const turn = await c.turn()
    assert.match(await turn.use(item ? 'continue_work' : 'start_work', { ...(item && { item }), messages: turn.ids }), /goes with it/)
    await turn.done()
    await c.settle()
  }
  const again = async (text: string) => {
    await c.write(text)
    const turn = await c.turn()
    assert.match(await turn.use('continue_work', { item: 'ISS-1', messages: turn.ids }), /^Noted\./)
    await turn.done()
    await c.settle()
  }
  const started = async () => {
    const [run] = await c.work()
    assert.ok(run)
    const view = await c.s.runs.get(c.accountId, run.id)
    return { run, sources: view?.sources.toSorted(), has: [...run.prompt.matchAll(/Rule (\d) says/g)].map(found => Number(found[1])).toSorted() }
  }
  return { ...c, put: write, propose, agree, again, started }
}

const LONG = 160_000
const long = (n: number, chars: number) => ({ ...rules(n), body: [{ type: 'p', text: `Rule ${n} says to open at eight.${'x'.repeat(chars)}` }] })

test('a document that someone else’s text came into since closes the work off', async t => {
  const c = await withDocuments(t)
  await c.propose(['doc-rules1'], 'I would cut the first rule.')
  await c.put('documents', 'doc-rules1', 'patch', { outside: true })
  await c.write('Yes, do exactly that')
  const turn = await c.turn()
  await turn.use('start_work', { messages: turn.ids })
  await turn.done()
  await c.settle()
  const { run, has } = await c.started()
  assert.deepEqual([has, run.mode, run.web], [[1], 'outside', false])
})

test('a yes with a document answers the build that the issue’s chat waits on, with its words alone', async t => {
  const c = await withDocuments(t)
  c.s.runs.buildGate(async () => null)
  c.s.machines.buildGate(async () => null)
  await c.put('storeValues', 'settings', 'put', { value: { features: { factory: { enabled: true } } } })
  const repository = 'github.com/Kestrel/client-portal'
  const poll = async (): Promise<RunSpec[]> => {
    const res = await c.app.request('/api/runner/poll', { method: 'POST', headers: { authorization: `Bearer ${c.computer.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ agents: [CLAUDE], running: [], version: LATEST_RUNNER_VERSION, commands: true, repos: [{ key: repository, name: 'app', defaultBranch: 'main', host: 'github' }], accounts: [{ agent: 'claude', method: 'claude.ai', plan: null, label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), mark: 'c'.repeat(64), address: null, expiresAt: null }] }) })
    const { commands } = (await res.json()) as { commands: RunnerCommand[] }
    return commands.flatMap(command => (command.type === 'run' ? [command.run] : []))
  }
  await c.asked('Write a memo')
  await c.settle()
  const [memo] = await c.work()
  assert.ok(memo)
  await c.computer.finish(memo, 'Done.')
  await c.settle()
  c.platform.clock.advance(1000)
  await poll()
  const [signedIn] = await c.s.machines.signIns(c.platform.db, c.accountId, c.computer.machineId)
  assert.ok(signedIn)
  const build = await c.s.runs.start(c.accountId, {
    startedBy: c.accountId, sessionId: 'wo-wor_1', requestId: 'attempt:wor_1:1', title: 'WO-1 Add the job', message: 'Attempt 1', prompt: 'Build the job.', agent: 'claude', model: 'haiku', machineId: c.computer.machineId,
    work: { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add the job', repository, from: null, account: signedIn.id, proxy: null },
  })
  await c.put('agentSessions', 'wo-wor_1', 'patch', { issue: 'ISS-1' })
  const spec = (await poll()).find(one => one.id === build.id)
  assert.ok(spec)
  await c.computer.events(spec, [{ seq: 1, type: 'started' }, { seq: 2, type: 'question', text: 'Which zone?' }])
  await c.settle()
  assert.deepEqual(await c.s.runs.latestForIssue(c.accountId, 'ISS-1'), { sessionId: 'wo-wor_1', runId: build.id, state: 'waiting_input' })
  c.platform.clock.advance(1000)
  await c.propose(['doc-rules1'], 'I would cut the first rule.')
  await c.agree('ISS-1')
  const next = (await c.s.runs.latestForIssue(c.accountId, 'ISS-1'))?.runId
  assert.notEqual(next, build.id)
  const answer = await c.s.runs.get(c.accountId, next as typeof build.id)
  assert.deepEqual([answer?.message, answer?.sources, answer?.work?.action], ['Look at my rules. Say what you would cut and ask me\n\nYes, do exactly that in ISS-1', [], 'build'])
})

test('a plain yes is not tied to a proposal when work asked something after it', async t => {
  const c = await withDocuments(t)
  await c.asked('Write a memo')
  await c.settle()
  const [memo] = await c.work()
  assert.ok(memo)
  await c.computer.events(memo, [{ seq: 1, type: 'started' }])
  const promptOf = async () => {
    await c.write('Yes')
    const { run, done } = await c.turn()
    await done('')
    await c.settle()
    assert.match(run.prompt, /I would cut the first rule/)
    return run.prompt
  }
  await c.propose(['doc-rules1'], 'I would cut the first rule.')
  assert.match(await promptOf(), /or else your newest question/)
  await c.propose(['doc-rules1'], 'I would cut the first rule.')
  await c.computer.events(memo, [{ seq: 2, type: 'question', text: 'Send it to An?' }])
  await c.settle()
  c.platform.clock.advance(1000)
  assert.doesNotMatch(await promptOf(), /or else your newest question/)
})

test('a plain yes is not tied to an older question when the newest one can’t be shown any more', async t => {
  const c = await withDocuments(t, 2)
  await c.put('issues', 'SHUT-1', 'put', { title: 'Salary', importedPrivate: true, project: null })
  await c.propose(['doc-rules1'], 'I would cut the first rule.')
  await c.propose(['doc-rules2'], 'I would cut the second rule.')
  const promptOf = async (text: string) => {
    await c.write(text)
    const { run, done } = await c.turn()
    await done('')
    await c.settle()
    return run.prompt
  }
  const newest = /answers the message it replies to, or else your newest question/
  const open = await promptOf('Yes, change it.')
  assert.match(open, newest)
  assert.match(open, /I would cut the second rule/)
  await c.propose(['doc-rules2'], 'I would cut the second rule.')
  await c.put('documents', 'doc-rules2', 'patch', { issue: 'SHUT-1' })
  const shut = await promptOf('Yes, change it.')
  assert.doesNotMatch(shut, newest)
  assert.match(shut, /your message, [^>]*>>>\nLinked\. This chat/)
  assert.doesNotMatch(shut, /I would cut the second rule/)
})

const titled = (...titles: string[]) => titles.map((title, i) => ({ ...rules(i + 1), title }))

for (const [what, documents, open, text, question, expected] of [
  ['the only document that goes along, named or not', 1, [1], 'I would cut a rule.', undefined, [1]],
  ['the only document that the proposal names', 2, [], 'I would cut a rule in doc-rules2.', undefined, [2]],
  ['of two only the one named by its title', 2, [1, 2], 'I would cut a rule in Rules 2.', undefined, [2]],
  ['of two only the one named by its id', 2, [1, 2], 'I would cut a rule in doc-rules2.', undefined, [2]],
  ['of two both when both are named', 2, [1, 2], 'I would cut a rule in Rules 1 and in doc-rules2.', undefined, [1, 2]],
  ['of two only the one named in the question', 2, [1, 2], 'I would cut a rule.', 'Shall I change Rules 2?', [2]],
  ['none of two when none is named', 2, [1, 2], 'I would cut a rule.', undefined, []],
  ['none of two with one title when only the title is named', titled('Rules', 'Rules'), [1, 2], 'I would cut a rule in Rules.', undefined, []],
  ['of two with one title the one named by its id', titled('Rules', 'Rules'), [1, 2], 'I would cut a rule in Rules (doc-rules1).', undefined, [1]],
  ['not the one whose title is only part of a longer title', titled('Rules', 'Rules for staff'), [1, 2], 'I would cut a line in Rules for staff.', undefined, [2]],
  ['not the one whose title is only part of a word', titled('Rules', 'Hours'), [1, 2], 'I would cut Ruleset one, as in Hours.', undefined, [2]],
  ['the one with the short title when both titles are named', titled('Rules', 'Rules for staff'), [1, 2], 'I would cut Rules, as in Rules for staff.', undefined, [1, 2]],
] as const) test(`after a yes the work can change ${what}`, async t => {
  const c = await withDocuments(t, documents)
  await c.propose(open.map(n => `doc-rules${n}`), text, question)
  await c.agree()
  const { run, sources } = await c.started()
  const view = await c.s.runs.get(c.accountId, run.id)
  assert.deepEqual(view?.chosen.toSorted(), expected.map(n => `doc-rules${n}`))
  assert.equal(run.inputs.length, expected.length)
  if (sources?.length !== expected.length) assert.match(run.prompt, /Legan can’t change (?:any other document that came with it|the documents that came with this request) in this work/)
})

for (const [how, lose] of [
  ['deleted', c => c.put('documents', 'doc-rules2', 'delete')],
  ['too long', async c => c.put('documents', 'doc-rules2', 'patch', { body: long(2, LONG).body }, c.accountId, (await c.records.get(c.accountId, 'documents', 'doc-rules2'))?.rev)],
] satisfies [string, (c: Awaited<ReturnType<typeof withDocuments>>) => Promise<void>][]) for (const named of [true, false]) test(`of two agreed documents one is ${how} before the work starts, and the other ${named ? 'can be changed because it is named' : 'can’t be changed because it is not named'}`, async t => {
  const c = await withDocuments(t, 2)
  await c.propose(['doc-rules1', 'doc-rules2'], named ? 'I would cut a rule in Rules 1.' : 'I would cut a rule.')
  await c.write('Yes, do exactly that')
  const turn = await c.turn()
  await turn.use('start_work', { messages: turn.ids })
  await lose(c)
  await turn.done()
  await c.settle()
  const { run, has } = await c.started()
  assert.deepEqual([has, run.inputs.map(({ path }) => path)], [[1], named ? ['documents/Rules 1.md'] : []])
})

for (const named of [true, false]) test(`of two agreed documents one is closed to Legan, and the other ${named ? 'can be changed because it is named' : 'can’t be changed because it is not named'}`, async t => {
  const c = await withDocuments(t, 2)
  await c.put('issues', 'SHUT-1', 'put', { title: 'Salary', importedPrivate: true, project: null })
  await c.propose(['doc-rules1', 'doc-rules2'], named ? 'I would cut a rule in Rules 1.' : 'I would cut a rule.')
  await c.agree()
  const { rows } = await c.platform.db.query<{ id: string }>("select id from channels_inbound where account_id = $1 and payload->'message'->>'text' = 'Yes, do exactly that'", [c.accountId])
  await c.put('documents', 'doc-rules2', 'patch', { issue: 'SHUT-1' })
  assert.deepEqual(await c.conversation.changeableDocuments(c.accountId, rows.map(row => row.id)), named ? ['doc-rules1'] : [])
})

test('after a yes the document that the proposal names has one new version with the change, and everything else is the same', async t => {
  const c = await withDocuments(t, titled('Rules', 'Hours'))
  const read = async (id: string) => JSON.stringify((await c.records.get(c.accountId, 'documents', id))?.data)
  const hours = await read('doc-rules2')
  await c.propose(['doc-rules1', 'doc-rules2'], 'In Rules I would open at nine.')
  await c.agree()
  const { run } = await c.started()
  const [input, ...more] = run.inputs
  assert.ok(input)
  assert.deepEqual([input.path, more], ['documents/Rules.md', []])
  const text = await (await c.app.request(`/api/runner/runs/${run.id}/inputs/${input.fileId}`, { headers: { authorization: `Bearer ${c.computer.token}` } })).text()
  await c.computer.finish(run, 'I changed it.', [{ path: input.path, content: text.replace('eight', 'nine') }])
  await c.settle()
  const texts = ((await c.records.get(c.accountId, 'documents', 'doc-rules1'))?.data?.['body'] as { text: string }[] | undefined)?.map(block => block.text)
  assert.deepEqual(texts, ['Rule 1 says to open at nine.'])
  const { versions } = (await (await c.app.request('/api/documents/doc-rules1/versions', { headers: c.headers })).json()) as { versions: { reason: string }[] }
  assert.deepEqual(versions.map(({ reason }) => reason), ['agent', 'saved'])
  assert.equal(await read('doc-rules2'), hours)
  assert.deepEqual((await c.records.list(c.accountId, 'documents')).filter(({ data }) => !data?.['sample']).map(({ data }) => data?.['title']).toSorted(), ['Hours', 'Rules'])
})

for (const [what, n, told, item] of [
  ['stays in the item that the question is about', 1, /^Noted in ISS-1: /, 'ISS-1'],
  ['becomes new work when the question is about something else', 2, /^Noted as new work, not in ISS-1: /, 'ISS-2'],
] as const) test(`a plain yes that ${what} gives its work the right to change the document of that question, and no other`, async t => {
  const c = await withDocuments(t, 2)
  await c.propose(['doc-rules1'], 'I would cut the first rule.')
  await c.agree()
  await c.computer.finish((await c.started()).run, 'Done.')
  await c.settle()
  c.platform.clock.advance(1000)
  await c.propose([`doc-rules${n}`], 'I would cut half of it.')
  await c.write('Yes, do exactly that')
  const turn = await c.turn()
  assert.match(await turn.use('continue_work', { item: 'ISS-1', messages: turn.ids.slice(-1) }), told)
  await turn.done()
  await c.settle()
  const { run } = await c.started()
  const view = await c.s.runs.get(c.accountId, run.id)
  assert.deepEqual([view?.issueId, view?.chosen, run.inputs.map(({ path }) => path)], [item, [`doc-rules${n}`], [`documents/Rules ${n}.md`]])
})

test('a title is found in a proposal whatever its letter case or accent form', async t => {
  const c = await withDocuments(t, titled('Rules', 'Bảng Giá'))
  await c.propose(['doc-rules1', 'doc-rules2'], `I would cut a line in the ${'bảng giá'.normalize('NFD')}.`)
  await c.agree()
  const view = await c.s.runs.get(c.accountId, (await c.started()).run.id)
  assert.deepEqual(view?.chosen, ['doc-rules2'])
})

test('after agreed work that failed, “Try again” in the chat can change the same document', async t => {
  const c = await withDocuments(t)
  await c.propose(['doc-rules1'], 'I would cut the first rule.')
  await c.agree()
  await c.computer.events((await c.started()).run, FAILS)
  await c.settle()
  c.platform.clock.advance(1000)
  await c.again('Try again')
  assert.deepEqual((await c.started()).run.inputs.map(({ path }) => path), ['documents/Rules 1.md'])
})

for (const [what, words] of [['the yes', 'Yes, do exactly that'], ['the proposal', 'I would cut the first rule.']] as const) test(`${what} that is deleted after the work failed takes the right to change the document with it, also for the answer after it`, async t => {
  const c = await withDocuments(t)
  await c.propose(['doc-rules1'], 'I would cut the first rule.')
  await c.agree()
  await c.computer.events((await c.started()).run, FAILS)
  await c.settle()
  c.platform.clock.advance(1000)
  const entry = (await c.entries()).findLast(one => one.text?.startsWith(words))
  assert.equal((await c.app.request(`/api/bot/entries/${entry?.id}`, { method: 'DELETE', headers: c.headers })).status, 200)
  for (const text of ['Try again', 'Open at nine']) {
    await c.again(text)
    for (const run of await c.work()) assert.deepEqual(run.inputs, [])
    c.platform.clock.advance(1000)
  }
  const latest = await c.s.runs.latestForIssue(c.accountId, 'ISS-1')
  assert.deepEqual((await c.s.runs.get(c.accountId, latest?.runId as RunSpec['id']))?.chosen, [])
})

test('an agreement that is taken back after the work failed takes the right to change the document with it', async t => {
  const c = await withDocuments(t)
  await c.propose(['doc-rules1'], 'I would cut the first rule.')
  await c.agree()
  const { run } = await c.started()
  await c.computer.events(run, FAILS)
  await c.settle()
  assert.deepEqual((await c.s.runs.get(c.accountId, run.id))?.chosen, ['doc-rules1'])
  const entry = (await c.entries()).findLast(one => one.content['undo'])
  assert.ok(entry)
  assert.equal((await c.app.request(`/api/bot/entries/${entry.id}/undo`, { method: 'POST', headers: { ...c.headers, 'content-type': 'application/json' }, body: '{}' })).status, 200)
  await c.settle()
  assert.deepEqual((await c.s.runs.get(c.accountId, run.id))?.chosen, [])
  await c.again('Open at nine')
  for (const next of await c.work()) assert.deepEqual(next.inputs, [])
  const latest = await c.s.runs.latestForIssue(c.accountId, 'ISS-1')
  assert.deepEqual((await c.s.runs.get(c.accountId, latest?.runId as RunSpec['id']))?.chosen, [])
})

test('after stopped work a mail that asks to start it again gives no right to change the document: Legan asks for the whole request, and the reply to that work names the document that was not changed', async t => {
  const c = await withDocuments(t)
  await c.propose(['doc-rules1'], 'I would cut the first rule.')
  await c.agree()
  const { run } = await c.started()
  assert.equal((await c.app.request(`/api/runs/${run.id}/stop`, { method: 'POST', headers: c.headers })).status, 200)
  await c.computer.events(run, [{ seq: 1, type: 'stopped' }])
  await c.settle()
  assert.equal((await c.s.runs.get(c.accountId, run.id))?.state, 'stopped')
  let mails = 0
  const sent = () => c.platform.mail.sent.splice(0).map(({ text }) => text).join('\n')
  const mail = async (text: string) => {
    sent()
    c.platform.clock.advance(3000)
    const to = await c.handle.replyAddress(c.accountId, 'ISS-1')
    const res = await sendEmail(c.s, Buffer.from(`From: An <an@khachhang.vn>\r\nTo: ${to}\r\nSubject: Re: rules\r\nMessage-ID: <again-${++mails}@khachhang.vn>\r\nAuthentication-Results: mx.cloudflare.net; dmarc=pass header.from=khachhang.vn\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${text}\r\n`), { to })
    assert.equal(res.status, 202)
    await settleAll(c.s)
  }
  const later = async () => {
    for (let round = 0; round < 4; round++) {
      await settleAll(c.s)
      c.platform.clock.advance(10 * 60_000)
    }
  }
  await mail('Start it again')
  assert.deepEqual(await c.work(), [])
  await later()
  assert.match(sent(), /Please write the whole request in one sentence\./)
  await mail('Open at nine in Rules 1')
  const [next] = await c.work()
  assert.ok(next)
  assert.deepEqual(next.inputs, [])
  await c.computer.finish(next, 'I opened it at nine.', [{ path: 'documents/Rules 1.md', content: 'Rule 1 says to open at nine.\n' }])
  await later()
  assert.match(sent(), /Legan didn’t change “Rules 1”\./)
  assert.match(JSON.stringify((await c.records.get(c.accountId, 'documents', 'doc-rules1'))?.data), /open at eight/)
})

test('the answer to a question of agreed work keeps the right to change the document, and a later message does not', async t => {
  const c = await withDocuments(t)
  await c.propose(['doc-rules1'], 'I would cut the first rule.')
  await c.agree()
  const { run } = await c.started()
  await c.computer.events(run, [{ seq: 1, type: 'started' }, { seq: 2, type: 'question', text: 'All of it?' }])
  await c.settle()
  c.platform.clock.advance(1000)
  await c.again('Only half')
  const answered = (await c.started()).run
  assert.deepEqual(answered.inputs.map(({ path }) => path), ['documents/Rules 1.md'])
  await c.computer.finish(answered, 'Done.')
  await c.settle()
  c.platform.clock.advance(1000)
  await c.again('And close at five')
  assert.deepEqual((await c.started()).run.inputs, [])
})
