import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Tx } from '../../platform/index.ts'
import type { StartInput } from './index.ts'
import { LATE_ELSEWHERE } from './prompt.ts'
import { CLAUDE, newAccount, setup } from './testing/setup.ts'

const CHANGE = 'Take out Rule 3'
const NEXT = 'Count the rules'
const PLAN = 'inputs/plan.md'
const STARTED = { type: 'started', sessionId: 'agent-notes' }
const NO_NAME = { type: 'started', sessionId: '?' }
const DONE = { type: 'done', text: 'Rule 3 is out', files: [] }
const STOPPED = { type: 'stopped' }
const FAILED = { type: 'failed', error: 'Couldn’t get the input files: fetch failed' }

type Row = { late: string; events: object[]; is: 'begun' | 'never begun' | 'not known'; old?: true }

const ROWS: Row[] = [
  { late: 'nothing', events: [], is: 'not known' },
  { late: 'a start', events: [STARTED], is: 'begun' },
  { late: 'a start without a conversation name', events: [NO_NAME], is: 'begun' },
  { late: 'a start and an answer', events: [STARTED, DONE], is: 'begun' },
  { late: 'a start and a question', events: [STARTED, { type: 'question', text: 'Which one?' }], is: 'begun' },
  { late: 'a start and a stop', events: [STARTED, STOPPED], is: 'begun' },
  { late: 'a start and a failure', events: [STARTED, FAILED], is: 'begun' },
  { late: 'only an answer', events: [DONE], is: 'begun' },
  { late: 'only a stop', events: [STOPPED], is: 'never begun' },
  { late: 'only a failure', events: [FAILED], is: 'never begun' },
  { late: 'a start with a name, kept before the note existed', events: [STARTED, STOPPED], is: 'begun', old: true },
  { late: 'a start without a name, kept before the note existed', events: [NO_NAME], is: 'not known', old: true },
  { late: 'a start without a name and a stop, kept before the note existed', events: [NO_NAME, STOPPED], is: 'not known', old: true },
  { late: 'only a stop, kept before the note existed', events: [STOPPED], is: 'never begun', old: true },
]

const PLACES = {
  'the same computer and conversation': { begins: 'A', next: 'A', resumes: true },
  'the same computer in a new conversation': { begins: null, next: 'A', resumes: false },
  'another computer in a new conversation': { begins: 'A', next: 'B', resumes: false },
  'another computer in its own earlier conversation': { begins: 'B', next: 'B', resumes: true },
} as const

async function silent(place: keyof typeof PLACES, { inside = false, starts = false, inTime = false, change = {}, ...first }: Partial<StartInput> & { inside?: boolean; starts?: boolean; inTime?: boolean; change?: Partial<StartInput> } = {}) {
  const { begins, next: where, resumes } = PLACES[place]
  const s = await setup()
  const account = newAccount()
  const a = await s.pair(account, 'A')
  const b = await s.pair(account, 'B')
  await s.poll(a.token)
  await s.poll(b.token)
  const computers = { A: a, B: b }
  const send = (message: string, on: 'A' | 'B', more: Partial<StartInput> = {}) => s.start(account, { sessionId: 'ses-notes', message, machineId: computers[on].machineId, ...more })
  const take = async (on: 'A' | 'B') => {
    for (let looks = 0; looks < 3; looks += 1) {
      const [run] = (await s.poll(computers[on].token, [], [CLAUDE], { closes: true })).flatMap(command => (command.type === 'run' ? [command.run] : []))
      if (run) return run
    }
    throw new Error('nothing was claimed')
  }
  const report = async (on: 'A' | 'B', run: Awaited<ReturnType<typeof take>>, events: object[], from = 1) => {
    const res = await s.report(computers[on].token, run.id, run.leaseToken, events.map((event, i) => ({ seq: i + from, ...event })))
    assert.equal(res.status, 200)
    return res.json()
  }
  if (begins) {
    await send('Begin', begins, first)
    await report(begins, await take(begins), [STARTED, { type: 'done', text: 'Ready', files: [] }])
  }
  const { id: fileId } = await s.files.put(account, { name: 'plan.md', body: Buffer.from('Rule 3'), ...(inside ? { source: 'run', outside: false } : { source: 'upload' }) })
  await send(CHANGE, 'A', { inputs: [{ fileId, path: PLAN }], ...change })
  const run = await take('A')
  assert.equal(run.resumeSessionId, begins === 'A' ? 'agent-notes' : undefined)
  await report('A', run, starts ? [{ type: 'started', sessionId: 'agent-on-a' }] : [])
  if (!inTime) {
    s.platform.clock.advance(61_000)
    await s.runs.sweep()
    assert.equal((await s.runs.get(account, run.id))?.state, 'lost')
    await s.poll(a.token, [run.id])
  }
  const lateReport = (events: object[]) => report('A', run, events, starts ? 2 : 1)
  const next = async ({ events, old }: Pick<Row, 'events' | 'old'>, meanwhile = () => {}) => {
    await send(NEXT, where)
    const late = begins === 'A' ? events : events.map(event => (event === STARTED ? { ...event, sessionId: 'agent-late' } : event))
    if (late.length) await lateReport(late)
    if (old) await s.platform.db.query("update runs_runs set late = late - 'began' where id = $1", [run.id])
    meanwhile()
    const taken = await take(where)
    assert.equal(taken.resumeSessionId, resumes ? 'agent-notes' : undefined)
    return taken
  }
  const later = async (taken: Awaited<ReturnType<typeof take>> | null) => {
    if (taken) await report(where, taken, [{ type: 'started', sessionId: 'agent-next' }, { type: 'done', text: 'Two', files: [] }])
    const other = where === 'A' ? 'B' : 'A'
    await send('Say it again', other)
    const full = await take(other)
    assert.equal(full.resumeSessionId, undefined)
    return full.prompt
  }
  const saved = async (id: string) => (await s.platform.db.query<{ given: string[]; prompt: string }>('select given, prompt from runs_runs where id = $1', [id])).rows[0]!
  return { ...s, account, computers, run, where, next, later, lateReport, report, say: send, takeOn: take, saved, take: () => take(where), send: () => send(NEXT, where) }
}

const personsLine = (is: Row['is']) => `\nPerson${is === 'never begun' ? ' (not started)' : ''}: ${CHANGE}\n`

for (const place of Object.keys(PLACES) as (keyof typeof PLACES)[]) for (const row of ROWS) {
  const isKnown = row.is === 'begun' && place === 'the same computer and conversation'
  const isThere = row.is === 'begun' && place.startsWith('the same')
  const isMarked = row.is === 'never begun' && PLACES[place].resumes
  const what = isKnown ? 'neither words nor file go along again' : `the words go along ${isMarked ? 'as not started' : 'without a mark'}${isThere ? ', the file is there already' : ', and the file'}`
  test(`${row.late} came late, ${place}: ${what}`, async () => {
    const { next, later } = await silent(place)
    const run = await next(row)
    if (isKnown) assert.ok(run.prompt.endsWith(`\n\n---\n\n${NEXT}`), run.prompt)
    else assert.ok(run.prompt.includes(personsLine(isMarked ? row.is : 'not known')), run.prompt)
    assert.equal(run.prompt.split(CHANGE).length, isKnown ? 1 : 2)
    assert.doesNotMatch(run.prompt, /cancelled/)
    assert.deepEqual(run.inputs.map(file => file.path), isThere ? [] : [PLAN])
    assert.ok((await later(run)).includes(personsLine(row.is)), 'a full prompt written later')
  })
}

for (const row of ROWS) test(`${row.late} came late and the message was deleted: ${row.is === 'begun' ? 'a later full prompt keeps its words' : 'its words stay out'}`, async () => {
  const { runs, run, next, later } = await silent('the same computer and conversation')
  let deleted = false
  runs.deletedMessages(async (_tx, _account, ids) => new Set(ids.filter(id => deleted && id === run.id)))
  const taken = await next(row, () => { deleted = true })
  assert.ok(taken.prompt.endsWith(`\n\n---\n\n${NEXT}`), taken.prompt)
  assert.equal((await later(taken)).includes(CHANGE), row.is === 'begun')
})

test('a computer that comes back with work that never began is told to stop, and the request still goes along', async () => {
  const s = await silent('the same computer and conversation')
  await s.send()
  await s.lateReport([])
  assert.deepEqual(await s.lateReport([]), { stop: true })
  await s.lateReport([STOPPED])
  const run = await s.take()
  assert.ok(run.prompt.includes(personsLine('never begun')), run.prompt)
  assert.deepEqual(run.inputs.map(file => file.path), [PLAN])
})

const ELSEWHERE = {
  'another computer in a new conversation': 'This conversation so far',
  'another computer in its own earlier conversation': 'This came in this conversation since your last turn',
} as const

for (const [place, heading] of Object.entries(ELSEWHERE) as [keyof typeof ELSEWHERE, string][]) {
  for (const [what, end, text] of [['answer', DONE, 'Rule 3 is out'], ['question', { type: 'question', text: 'Which one?' }, 'Which one?']] as const) test(`${place} is told the ${what} that came late, and that its files may miss a change`, async () => {
    const { next } = await silent(place, { inside: true })
    const run = await next({ events: [STARTED, end] })
    const at = run.prompt.indexOf(heading)
    assert.ok(at >= 0, run.prompt)
    assert.ok(run.prompt.slice(at).endsWith(`\nPerson: ${CHANGE}\nYou: ${text}\n${LATE_ELSEWHERE}\n\n${NEXT}`), run.prompt)
    assert.equal(run.prompt.split(text).length, 2)
    assert.deepEqual(run.inputs.map(file => file.path), [PLAN])
  })

  test(`${place} is told a late answer once, also after it changed the same file itself`, async () => {
    const s = await silent(place, { inside: true })
    const run = await s.next({ events: [STARTED, DONE] })
    const { id: fileId } = await s.files.put(s.account, { name: 'plan.md', body: Buffer.from('Rule 4'), source: 'run', outside: false })
    await s.report('B', run, [{ type: 'started', sessionId: run.resumeSessionId ?? 'agent-other' }, { type: 'done', text: 'Two', files: [] }])
    await s.platform.db.query('update runs_runs set result_files = $2 where id = $1', [run.id, JSON.stringify([{ fileId, path: PLAN }])])
    await s.say('Once more', 'B')
    const same = await s.takeOn('B')
    assert.ok(same.resumeSessionId)
    assert.doesNotMatch(same.prompt, /Rule 3 is out|came from another computer/)
    await s.platform.db.query('update runs_runs set agent_session_id = null, resume_session_id = null, fresh_prompt = null where session_id = $1', ['ses-notes'])
    await s.report('B', same, [{ type: 'started', sessionId: 'agent-same' }, { type: 'failed', error: 'No network' }])
    await s.platform.db.query('update runs_runs set agent_session_id = null where session_id = $1', ['ses-notes'])
    await s.say('And again', 'B')
    const anew = await s.takeOn('B')
    assert.equal(anew.resumeSessionId, undefined)
    assert.ok(anew.prompt.includes(`\nYou: Rule 3 is out\n${LATE_ELSEWHERE}\nPerson: ${NEXT}\nYou: Two\n`), anew.prompt)
  })
}

test('the answer to a late question stands right below it, and the question comes once', async () => {
  const s = await silent('another computer in a new conversation', { inside: true })
  const prompt = await s.later(await s.next({ events: [STARTED, { type: 'question', text: 'Which one?' }] }))
  assert.ok(prompt.includes(`\nPerson: ${CHANGE}\nYou: Which one?\nPerson: ${NEXT}\n`), prompt)
  assert.equal(prompt.split('Which one?').length, 2)
})

test('the same computer in a new conversation is told a late answer, and nothing about its files', async () => {
  const { next } = await silent('the same computer in a new conversation', { inside: true })
  const { prompt, inputs } = await next({ events: [STARTED, DONE] })
  assert.ok(prompt.endsWith(`\nPerson: ${CHANGE}\nYou: Rule 3 is out\n\n${NEXT}`), prompt)
  assert.deepEqual(inputs, [])
})

test('a late answer is not told to the conversation that gave it', async () => {
  const { next } = await silent('the same computer and conversation')
  assert.doesNotMatch((await next({ events: [STARTED, DONE] })).prompt, /Rule 3 is out|came from another computer/)
})

test('a late answer that can repeat what others wrote stands between the marks, and the word about the files stands outside them', async () => {
  const letter = 'Words from a letter'
  const { next } = await silent('another computer in a new conversation', { message: letter, quoted: [[0, letter.length]] })
  const run = await next({ events: [STARTED, DONE] })
  assert.equal(run.mode, 'outside')
  assert.match(run.prompt, new RegExp(`\\nYou: <<<TEXT_FROM_OUTSIDE id="(\\w+)">>>\\n\\s*Rule 3 is out\\n\\s*<<<END_TEXT_FROM_OUTSIDE id="\\1">>>\\n${LATE_ELSEWHERE}\\n`))
})

test('a prompt that waits is written again once for a late answer, and holds no sign of it that the agent can’t read', async t => {
  const s = await silent('another computer in a new conversation', { inside: true })
  let writes = 0
  const { tx } = s.platform.db
  t.mock.method(s.platform.db, 'tx', (work: (inner: Tx) => Promise<unknown>) => tx.call(s.platform.db, async inner => {
    const { query } = inner
    inner.query = ((sql: string, params?: unknown[]) => {
      if (sql.includes('update runs_runs set prompt = $2, fresh_prompt')) writes += 1
      return query.call(inner, sql, params)
    }) as typeof inner.query
    return work(inner)
  }))
  const run = await s.next({ events: [STARTED, DONE] })
  assert.equal(writes, 1)
  const { given, prompt } = await s.saved(run.id)
  assert.deepEqual(given.filter(id => id.startsWith('\u0002')), [`\u0002${s.run.id}`])
  assert.ok(prompt.includes(`\u0002${s.run.id}\u0002`))
  assert.ok(!run.prompt.includes('\u0002'))
  await s.report('B', run, [{ type: 'started', sessionId: 'agent-other' }, { type: 'done', text: 'Two', files: [] }])
  await s.say('Once more', 'A')
  assert.match((await s.takeOn('A')).prompt, /You: Rule 3 is out/)
  assert.equal(writes, 1, 'the next prompt has the answer from the start')
})

for (const gone of [false, true]) test(`a late answer and an agreement that ${gone ? 'was withdrawn' : 'stands'} are noted apart`, async () => {
  const s = await silent('another computer in a new conversation', { requestId: 'channels:inb_1', inside: true })
  s.runs.standing(async (_tx, _account, runs) => !gone || !runs.some(run => run.agreed))
  const { rows: [begin] } = await s.platform.db.query<{ id: string }>("update runs_runs set agreed = 'own' where request_id = 'channels:inb_1' returning id")
  assert.ok(begin)
  const run = await s.next({ events: [STARTED, DONE] })
  const { given } = await s.saved(run.id)
  assert.deepEqual(given.filter(id => id < ' ').toSorted(), gone ? [`\u0002${s.run.id}`] : [`\u0001${begin.id}`, `\u0002${s.run.id}`])
  assert.equal(run.prompt.includes('You: Rule 3 is out'), !gone, 'the late work went on from what was agreed')
  assert.equal(run.prompt.includes('You: Ready'), !gone)
})

for (const between of [true, false]) for (const [late, events] of [['an answer', [DONE]], ['a failure', [FAILED]], ['nothing', []]] as const) test(`work that began on another computer is told with its file when ${late} came late${between ? ' and a request was cancelled meanwhile' : ''}`, async () => {
  const s = await silent('another computer in its own earlier conversation', { inside: true, starts: true })
  const { id } = await s.say(between ? 'Count the pages' : NEXT, 'B')
  if (events.length) await s.lateReport([...events])
  if (between) {
    assert.equal((await s.runs.stop(s.account, id as typeof s.run.id))?.state, 'stopped')
    await s.say(NEXT, 'B')
  }
  const run = await s.takeOn('B')
  assert.equal(run.resumeSessionId, between && events.length ? 'agent-notes' : undefined)
  assert.ok(run.prompt.includes(`\nPerson: ${CHANGE}\n${late === 'an answer' ? `You: Rule 3 is out\n${LATE_ELSEWHERE}\n` : ''}`), run.prompt)
  assert.equal(run.prompt.split(CHANGE).length, 2)
  assert.equal(run.prompt.includes('> Count the pages'), between)
  assert.deepEqual(run.inputs.map(file => file.path), [PLAN])
})

test('once an answer came late, the same request can’t be run again', async () => {
  const s = await silent('another computer in a new conversation', { inside: true })
  const run = await s.next({ events: [STARTED, DONE] })
  await assert.rejects(s.runs.rerun(s.account, s.run.id), { code: 'run_superseded' })
  await s.report('B', run, [{ type: 'started', sessionId: 'agent-other' }, FAILED])
  await assert.rejects(s.runs.rerun(s.account, s.run.id), { code: 'run_superseded' })
})

for (const place of ['the same computer and conversation', ...Object.keys(ELSEWHERE)] as (keyof typeof PLACES)[]) for (const [late, isDone] of [['an answer', true], ['nothing', false]] as const) test(`agreed work that a computer reported ${isDone ? 'done late is not called unfinished' : 'nothing on is called unfinished'}, ${place}`, async () => {
  const s = await silent(place, { inside: true, change: { requestId: 'channels:inb_1' } })
  s.runs.material(async (_tx, { requestId }) => (requestId === 'channels:inb_1' ? { text: 'What Legan proposed: take out Rule 3.', given: [] } : null))
  const { prompt } = await s.next({ events: isDone ? [STARTED, DONE] : [] })
  assert.equal(/that work did not finish/.test(prompt), !isDone, prompt)
  assert.equal(prompt.includes('You: Rule 3 is out'), late === 'an answer' && place.startsWith('another'))
})

for (const place of ['the same computer and conversation', ...Object.keys(ELSEWHERE)] as (keyof typeof PLACES)[]) test(`a yes to a new proposal after agreed work that was done late takes only the new proposal along, ${place}`, async () => {
  const s = await silent(place, { inside: true, change: { requestId: 'channels:inb_1' } })
  s.runs.material(async (_tx, { requestId }) => (requestId.startsWith('channels:') ? { text: `Proposal ${requestId.at(-1)}`, given: [] } : null))
  await s.say('Go ahead', s.where, { requestId: 'channels:inb_2' })
  await s.lateReport([STARTED, DONE])
  const { prompt } = await s.take()
  assert.ok(prompt.endsWith('\n\nGo ahead\n\nProposal 2'), prompt)
  assert.doesNotMatch(prompt, /Proposal 1|did not finish|cancelled/)
})

test('an answer that comes after the next request was picked up changes only the request after that one', async () => {
  const s = await silent('another computer in its own earlier conversation', { inside: true, change: { requestId: 'channels:inb_1' } })
  s.runs.material(async (_tx, { requestId }) => (requestId === 'channels:inb_1' ? { text: 'Proposal 1', given: [] } : null))
  await s.send()
  const second = await s.take()
  assert.match(second.prompt, /that work did not finish[^]*Proposal 1$/)
  await s.report('B', second, [STARTED])
  const written = await s.saved(second.id)
  await s.lateReport([{ ...STARTED, sessionId: 'agent-late' }, DONE])
  assert.deepEqual(await s.saved(second.id), written)
  assert.deepEqual((await s.poll(s.computers.B.token, [second.id], [CLAUDE], { closes: true })).filter(command => command.type === 'run'), [])
  await s.report('B', second, [{ type: 'done', text: 'Two', files: [] }], 2)
  const third = await s.later(null)
  assert.ok(third.includes(`\nPerson: ${CHANGE}\nYou: Rule 3 is out\nPerson: ${NEXT}\nYou: Two\n`), third)
  assert.doesNotMatch(third, /did not finish|Proposal 1/)
})

const ANSWERS = {
  'in time': [1, 0, 0, 0],
  'before the next request is picked up': [1, 0, 0, 0],
  'after the next request was picked up': [0, 1, 0, 0],
} as const

async function goingOn(place: keyof typeof ELSEWHERE, when: keyof typeof ANSWERS = 'after the next request was picked up', end: object = DONE) {
  const s = await silent(place, { inside: true, inTime: when === 'in time' })
  const { begins, resumes } = PLACES[place]
  const own = resumes && when !== 'in time' ? 'agent-notes' : 'agent-other'
  const answered = () => s.lateReport([{ ...STARTED, sessionId: begins === 'A' ? 'agent-notes' : 'agent-late' }, end])
  if (when === 'in time') await answered()
  await s.send()
  if (when.startsWith('before')) await answered()
  const next = await s.take()
  assert.equal(next.resumeSessionId, own === 'agent-notes' ? own : undefined)
  await s.report('B', next, [{ type: 'started', sessionId: own }])
  if (when.startsWith('after')) await answered()
  await s.report('B', next, [{ type: 'done', text: 'Two', files: [] }], 2)
  const pickUp = async () => {
    const run = await s.takeOn('B')
    assert.equal(run.resumeSessionId, own)
    return run
  }
  const answer = (run: Awaited<ReturnType<typeof pickUp>>) => s.report('B', run, [{ type: 'started', sessionId: own }, { type: 'done', text: 'Fine', files: [] }])
  const ask = async (message: string) => {
    await s.say(message, 'B')
    const run = await pickUp()
    await answer(run)
    return run.prompt
  }
  return { ...s, next: next.prompt, pickUp, answer, ask }
}

const LATE_TOLD = `\nPerson: ${CHANGE}\nYou: Rule 3 is out\n${LATE_ELSEWHERE}\n`
const timesTold = (prompt: string) => prompt.split('Rule 3 is out').length - 1

for (const place of Object.keys(ELSEWHERE) as (keyof typeof ELSEWHERE)[]) {
  for (const [when, told] of Object.entries(ANSWERS) as [keyof typeof ANSWERS, readonly number[]][]) test(`${place} hears once of an answer that comes ${when}`, async () => {
    const { next, ask } = await goingOn(place, when)
    const prompts = [next, await ask('Fourth'), await ask('Fifth'), await ask('Sixth')]
    assert.deepEqual(prompts.map(timesTold), told)
    const prompt = prompts[told.indexOf(1)] ?? ''
    if (when === 'in time') assert.ok(prompt.includes(`\nPerson: ${CHANGE}\nYou: Rule 3 is out\n\n`), prompt)
    else assert.ok(prompt.endsWith(`${LATE_TOLD}\n${prompt === next ? NEXT : 'Fourth'}`), prompt)
  })

  test(`${place} hears once of a question that comes after the next request was picked up`, async () => {
    const { ask } = await goingOn(place, undefined, { type: 'question', text: 'Which one?' })
    const prompt = await ask('Fourth')
    assert.ok(prompt.endsWith(`\nPerson: ${CHANGE}\nYou: Which one?\n${LATE_ELSEWHERE}\n\nFourth`), prompt)
    assert.equal(prompt.split('Which one?').length, 2)
    assert.ok(!(await ask('Fifth')).includes('Which one?'))
  })

  for (const picked of [false, true]) test(`${place} is told the late answer by the next request when the one before was stopped ${picked ? 'after it was picked up and before it was read' : 'while it waited'}`, async () => {
    const { runs, account, say, takeOn, report, ask } = await goingOn(place)
    const { id } = await say('Fourth', 'B')
    const run = picked ? await takeOn('B') : null
    await runs.stop(account, id as Parameters<typeof runs.stop>[1])
    if (run) await report('B', run, [STOPPED])
    assert.equal((await runs.get(account, id as Parameters<typeof runs.get>[1]))?.state, 'stopped')
    const prompt = await ask('Fifth')
    assert.ok(prompt.includes(LATE_TOLD), prompt)
    assert.deepEqual([timesTold(prompt), timesTold(await ask('Sixth'))], [1, 0])
  })
}

for (const [where, resumes] of [['a third computer', false], ['another agent on the same computer', true]] as const) test(`a computer hears once of a late answer when ${where} was told it in between`, async () => {
  const s = await goingOn('another computer in its own earlier conversation')
  const { token, machineId } = resumes ? s.computers.B : await s.pair(s.account, 'C')
  const agents = resumes ? [CLAUDE, { id: 'codex', name: 'Codex', version: '0.177.3' }] : [CLAUDE]
  await s.poll(token, [], agents)
  await s.start(s.account, { sessionId: 'ses-notes', message: 'Fourth', machineId, agent: resumes ? 'codex' : 'claude' })
  const [there] = (await s.poll(token, [], agents, { closes: true })).flatMap(command => (command.type === 'run' ? [command.run] : []))
  assert.ok(there)
  assert.deepEqual([there.agent, there.resumeSessionId, timesTold(there.prompt)], [resumes ? 'codex' : 'claude', undefined, 1])
  const send = (run: typeof there, by: string, sessionId: string, text: string) => s.request('POST', `/api/runner/runs/${run.id}/events`, { token: by, body: { leaseToken: run.leaseToken, events: [{ seq: 1, type: 'started', sessionId }, { seq: 2, type: 'done', text, files: [] }] } })
  assert.equal((await send(there, token, 'agent-third', 'Four')).status, 200)
  await s.say('Fifth', 'B')
  const back = await s.takeOn('B')
  assert.equal(back.resumeSessionId, resumes ? 'agent-notes' : undefined)
  assert.ok(back.prompt.endsWith(`${LATE_TOLD}${resumes ? '' : `Person: ${NEXT}\nYou: Two\n`}Person: Fourth\nYou: Four\n\nFifth`), back.prompt)
  assert.equal(timesTold(back.prompt), 1)
  assert.equal((await send(back, s.computers.B.token, 'agent-notes', 'Five')).status, 200)
  await s.say('Sixth', 'B')
  const same = await s.takeOn('B')
  assert.deepEqual([same.resumeSessionId, timesTold(same.prompt)], ['agent-notes', 0])
})

for (const place of Object.keys(ELSEWHERE) as (keyof typeof ELSEWHERE)[]) test(`${place} hears nothing of late work that ended without words`, async () => {
  const { ask } = await goingOn(place, undefined, { ...DONE, text: '' })
  const prompt = await ask('Fourth')
  assert.ok(prompt.endsWith('\n\n---\n\nFourth'), prompt)
  assert.ok(!prompt.includes(CHANGE), prompt)
})

test('a conversation that began anew without the late work hears nothing of it', async () => {
  const s = await silent('another computer in its own earlier conversation', { inside: true })
  const note = async (data: Record<string, unknown>, op: 'put' | 'patch') => {
    const [result] = await s.records.mutate<string>(s.account, 'browser', [{ mutationId: `note-${op}`, collection: 'issues', id: 'NOTE', op, data }])
    assert.equal(result?.status, 'applied')
  }
  await note({ title: 'Budget notes' }, 'put')
  await s.say(NEXT, 'B', { sources: ['NOTE'] })
  await s.report('B', await s.takeOn('B'), [STARTED, { type: 'done', text: 'Two', files: [] }])
  await note({ importedPrivate: true, project: null }, 'patch')
  await s.say('Fourth', 'B')
  const anew = await s.takeOn('B')
  assert.equal(anew.resumeSessionId, undefined)
  const { rows: [kept] } = await s.platform.db.query<{ without: string[] }>('select without from runs_runs where id = $1', [anew.id])
  assert.ok(kept?.without.includes(s.run.id))
  await s.report('B', anew, [{ type: 'started', sessionId: 'agent-anew' }])
  await s.lateReport([{ ...STARTED, sessionId: 'agent-late' }, DONE])
  await s.report('B', anew, [{ type: 'done', text: 'Four', files: [] }], 2)
  await s.say('Fifth', 'B')
  const { resumeSessionId, prompt } = await s.takeOn('B')
  assert.equal(resumeSessionId, 'agent-anew')
  assert.ok(prompt.endsWith('\n\n---\n\nOne linked work item is private and was left out. Say so in your answer if that matters.\n\nFifth'), prompt)
  assert.ok(!prompt.includes(CHANGE), prompt)
})

test('a late answer is told with its request also after the message of that request was deleted', async () => {
  const s = await goingOn('another computer in its own earlier conversation')
  s.runs.deletedMessages(async (_tx, _account, ids) => new Set(ids.filter(id => id === s.run.id)))
  assert.ok((await s.ask('Fourth')).endsWith(`${LATE_TOLD}\nFourth`))
  assert.equal(timesTold(await s.ask('Fifth')), 0)
})

test('a late answer that a request without notes told is told once more, and then no more', async () => {
  const s = await goingOn('another computer in its own earlier conversation')
  const { id } = await s.say('Fourth', 'B')
  await s.platform.db.query('update runs_runs set given = null where session_id = $1', ['ses-notes'])
  const run = await s.pickUp()
  assert.equal(run.id, id)
  assert.equal((await s.saved(run.id)).given, null)
  await s.answer(run)
  assert.deepEqual([timesTold(run.prompt), timesTold(await s.ask('Fifth')), timesTold(await s.ask('Sixth')), timesTold(await s.ask('Seventh'))], [1, 1, 0, 0])
})
