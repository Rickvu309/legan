import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { StartInput } from './index.ts'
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

async function silent(place: keyof typeof PLACES) {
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
    const [run] = (await s.poll(computers[on].token, [], [CLAUDE], { closes: true })).flatMap(command => (command.type === 'run' ? [command.run] : []))
    assert.ok(run)
    return run
  }
  const report = async (on: 'A' | 'B', run: Awaited<ReturnType<typeof take>>, events: object[]) => {
    const res = await s.report(computers[on].token, run.id, run.leaseToken, events.map((event, i) => ({ seq: i + 1, ...event })))
    assert.equal(res.status, 200)
    return res.json()
  }
  if (begins) {
    await send('Begin', begins)
    await report(begins, await take(begins), [STARTED, { type: 'done', text: 'Ready', files: [] }])
  }
  const { id: fileId } = await s.files.put(account, { name: 'plan.md', body: Buffer.from('Rule 3'), source: 'upload' })
  await send(CHANGE, 'A', { inputs: [{ fileId, path: PLAN }] })
  const run = await take('A')
  assert.equal(run.resumeSessionId, begins === 'A' ? 'agent-notes' : undefined)
  await report('A', run, [])
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.equal((await s.runs.get(account, run.id))?.state, 'lost')
  await s.poll(a.token, [run.id])
  const lateReport = (events: object[]) => report('A', run, events)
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
  const later = async (taken: Awaited<ReturnType<typeof take>>) => {
    await report(where, taken, [{ type: 'started', sessionId: 'agent-next' }, { type: 'done', text: 'Two', files: [] }])
    const other = where === 'A' ? 'B' : 'A'
    await send('Say it again', other)
    const full = await take(other)
    assert.equal(full.resumeSessionId, undefined)
    return full.prompt
  }
  return { ...s, account, run, next, later, lateReport, take: () => take(where), send: () => send(NEXT, where) }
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
