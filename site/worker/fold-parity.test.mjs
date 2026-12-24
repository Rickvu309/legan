import { test } from 'node:test'
import assert from 'node:assert/strict'
import { foldRun } from '../../server/src/modules/runs/testing/fold.ts'
import { foldEvents, liveView } from '../../app/src/lib/remote/testing/live.ts'

const RUN = 'run_parity'
const at = seq => new Date(Date.UTC(2026, 11, 18, 12, 0, seq)).toISOString()

function events(...list) {
  return list.map((event, i) => ({ seq: i + 1, at: at(i + 1), ...event }))
}

const stored = list => list.map(({ seq, type, at: when, ...data }) => ({ seq, type, at: when, data }))
const shape = activities => activities.map(a => [a.id, a.type, a.action?.state ?? null, a.action?.detail ?? null, a.type === 'thought' || (a.type === 'response' && !a.signal) ? a.body : null])
const serverFold = (list, state = 'running') => foldRun(RUN, state, null, stored(list)).activities

const started = { type: 'started', sessionId: 'agent-session-1', model: 'model-a' }
const FIXTURES = {
  'thoughts, steps and a plan, then an answer in new words': events(
    started,
    { type: 'text', text: 'Reading the brief.' },
    { type: 'step', id: 's1', tool: 'Read', label: 'Read brief.md', detail: '' },
    { type: 'plan', items: [{ text: 'Read', state: 'in_progress' }, { text: 'Write', state: 'pending' }] },
    { type: 'stepDone', id: 's1', ok: true },
    { type: 'text', text: '   ' },
    { type: 'step', id: 's1', tool: 'Read', label: 'Read brief.md', detail: '' },
    { type: 'step', id: 's2', tool: 'Bash', label: 'Run the checks', detail: 'npm test' },
    { type: 'stepDone', id: 's2', ok: false, label: 'Checks failed' },
    { type: 'text', text: 'One check fails, fixing it.' },
    { type: 'step', id: 's3', tool: 'Edit', label: 'Edit report.md', detail: '' },
    { type: 'done', text: 'Here is the report.' },
  ),
  'an answer with the same words as the last thought': events(
    started,
    { type: 'step', id: 's1', tool: 'Read', label: 'Read notes.txt', detail: '' },
    { type: 'stepDone', id: 's1', ok: true },
    { type: 'text', text: 'All set.' },
    { type: 'done', text: 'All set.' },
  ),
  'an empty answer': events(started, { type: 'text', text: 'Looking.' }, { type: 'done', text: '' }),
  'a question': events(
    started,
    { type: 'text', text: 'Two files match.' },
    { type: 'step', id: 's1', tool: 'Glob', label: 'Find the budget', detail: '' },
    { type: 'question', text: 'Which file should I use?' },
  ),
  'the run that answers the question': events(started, { type: 'text', text: 'Using budget.xlsx.' }, { type: 'done', text: 'Done with budget.xlsx.' }),
  'a reply and a file streamed as they are written': events(
    started,
    { type: 'textDelta', id: 'text-1', text: 'Writing the ' },
    { type: 'step', id: 'w1', tool: 'Write', label: 'Writing brief.md', detail: '' },
    { type: 'writeDelta', id: 'w1', text: '# Brief\n' },
    { type: 'text', id: 'text-1', text: 'Writing the brief.' },
    { type: 'stepDone', id: 'w1', ok: true, label: 'Wrote brief.md', detail: '1 line' },
    { type: 'textDelta', id: 'text-2', text: 'Done' },
    { type: 'text', id: 'text-2', text: 'Done.' },
    { type: 'done', text: 'Done.' },
  ),
  'a stop': events(started, { type: 'text', text: 'Starting.' }, { type: 'step', id: 's1', tool: 'Bash', label: 'Build', detail: '' }, { type: 'stopped' }),
  'a failure': events(
    started,
    { type: 'step', id: 's1', tool: 'Bash', label: 'Build', detail: '' },
    { type: 'failed', error: 'The agent exited.', reason: 'agent_exit' },
  ),
}

for (const [name, list] of Object.entries(FIXTURES)) {
  test(`the server and the app fold ${name} into the same activities`, () => {
    assert.deepEqual(shape(foldEvents(RUN, list).activities), shape(serverFold(list)))
  })
}

const WORKING = events(
  started,
  { type: 'text', text: 'Reading the brief.' },
  { type: 'step', id: 's1', tool: 'Read', label: 'Read brief.md', detail: '' },
  { type: 'stepDone', id: 's1', ok: true },
  { type: 'text', text: 'Now the numbers.' },
  { type: 'step', id: 's2', tool: 'Read', label: 'Read budget.xlsx', detail: '' },
  { type: 'plan', items: [{ text: 'Read', state: 'completed' }] },
  { type: 'text', text: 'The total is 42.' },
  { type: 'stepDone', id: 's2', ok: true },
)
const FINAL = [...WORKING, { seq: WORKING.length + 1, at: at(WORKING.length + 1), type: 'done', text: 'The total is 42.' }]

const prompt = { id: 'req_1', requestId: 'req_1', runId: RUN, at: at(0), type: 'prompt', body: 'Sum the budget.' }
const storedSession = (k, state = 'running') => ({
  id: 'session_1',
  runs: [{ id: RUN, state, startedAt: at(0), agent: 'claude' }],
  activities: [prompt, ...serverFold(WORKING.slice(0, k))],
  plan: null,
})
const ids = session => session.activities.map(a => a.id)

test('every activity a person saw survives when the stored session replaces the folded one while the run works', () => {
  const n = WORKING.length
  const view = (k, j) => liveView(storedSession(k), { runId: RUN, events: WORKING.slice(0, j) })
  const settled = [prompt.id, ...serverFold(FINAL, 'done').map(a => a.id)]
  for (let k1 = 0; k1 <= n; k1++) for (let j1 = 0; j1 <= n; j1++) {
    const seen = ids(view(k1, j1))
    for (const id of seen) assert.ok(settled.includes(id), `${id} seen with stored ${k1} and pulled ${j1} is gone once the run settles`)
    for (let k2 = k1; k2 <= n; k2++) for (let j2 = j1; j2 <= n; j2++) {
      const later = ids(view(k2, j2))
      for (const id of seen) assert.ok(later.includes(id), `${id} seen with stored ${k1} and pulled ${j1} is gone with stored ${k2} and pulled ${j2}`)
    }
  }
})

test('a stored session ahead of what the thread pulled wins until the pull catches up', () => {
  const ahead = storedSession(4)
  assert.equal(liveView(ahead, { runId: RUN, events: WORKING.slice(0, 3) }), ahead)
  const caught = liveView(ahead, { runId: RUN, events: WORKING.slice(0, 6) })
  assert.deepEqual(shape(caught.activities.slice(1)), shape(serverFold(WORKING.slice(0, 6))))
})

const MARKED = 'LEGAN_QUESTION:'
const NONE = ['', ' none', ' no question', ' no questions', ' n/a', ' không', ' không có', ' không có câu hỏi']
const SPELLINGS = ['', '  ', '**', '__', '`', '*', '_', '> ', '- ', '* '].flatMap(before => {
  const after = before.trim() && !before.endsWith(' ') ? before : ''
  return [`${before}${MARKED}${after} Is that fine?`, `${before}${MARKED} Is that fine?${after}`, ...NONE.map(none => `${before}${MARKED}${none}${after}`)]
})

const FOLLOWED = { id: 'session_1', runs: [{ id: RUN, state: 'running', startedAt: at(0), agent: 'claude' }], activities: [prompt], plan: null }
const same = (list, name) => assert.deepEqual(shape(liveView(FOLLOWED, { runId: RUN, events: list }).activities.slice(1)), shape(serverFold(list)), name)

test('the server and the app show the same text for every spelling of the question line, wherever it is cut and however the run goes on', () => {
  for (const line of SPELLINGS) {
    const text = `Two parts.\n\n${line}`
    for (let cut = 1; cut <= text.length; cut++) same(events(started, { type: 'textDelta', id: 'text-1', text: text.slice(0, cut) }), `${line}, cut at ${cut}`)
    const written = [started, { type: 'text', id: 'text-1', text: `${text}\nThe end.` }]
    same(events(...written), line)
    for (const last of [{ type: 'question', text: 'Is that fine?' }, { type: 'done', text }, { type: 'failed', error: 'The agent exited.' }]) same(events(started, { type: 'text', id: 'text-1', text }, last), `${line}, then ${last.type}`)
  }
})

test('the server and the app show a question once, and no empty reply, whatever stands above it', () => {
  for (const above of ['\u2028', 'Two parts.\n\u2028', 'Two parts.\n\u2029', `${MARKED} none\n`, `${MARKED}\n\n`, `Two parts.\n${MARKED} none\n`]) {
    const list = events(started, { type: 'text', id: 'text-1', text: `${above}${MARKED} Is that fine?` }, { type: 'question', text: 'Is that fine?' })
    same(list, JSON.stringify(above))
    assert.deepEqual(serverFold(list).map(a => a.body), [...(above.startsWith('Two') ? ['Two parts.'] : []), 'Is that fine?'], JSON.stringify(above))
  }
})
