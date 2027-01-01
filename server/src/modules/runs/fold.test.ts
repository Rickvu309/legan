import assert from 'node:assert/strict'
import { test } from 'node:test'
import { foldRun, withRunActivities, type Activity, type StoredEvent } from './fold.ts'

const RUN = 'run_live'
const stored = (...list: Record<string, unknown>[]): StoredEvent[] =>
  list.map(({ type, ...data }, i) => ({ seq: i + 1, type: String(type), at: new Date(Date.UTC(2026, 11, 22, 9, 0, i)).toISOString(), data }))
const view = (events: StoredEvent[], state = 'running') => foldRun(RUN, state, null, events).activities.map(a => [a.id, a.type, a.body ?? a.action?.detail, a.action?.state])

const reply = [
  { type: 'started', sessionId: 's', model: 'sonnet' },
  { type: 'textDelta', id: 'text-1', text: 'The total ' },
  { type: 'textDelta', id: 'text-1', text: 'is 4' },
  { type: 'textDelta', id: 'text-1', text: '2.' },
  { type: 'text', id: 'text-1', text: 'The total is 42.' },
  { type: 'done', text: 'The total is 42.' },
]

test('a reply shows the text streamed so far after a reload, and settles into one response with the same id', () => {
  assert.deepEqual(view(stored(...reply.slice(0, 3))), [[`${RUN}:text-1`, 'thought', 'The total is 4', undefined]])
  assert.deepEqual(view(stored(...reply.slice(0, 5))), [[`${RUN}:text-1`, 'thought', 'The total is 42.', undefined]])
  assert.deepEqual(view(stored(...reply), 'done'), [[`${RUN}:text-1`, 'response', 'The total is 42.', undefined]])
})

test('the final text replaces what streamed, so a cleaned path or a lost piece never stays on screen', () => {
  const events = stored({ type: 'started' }, { type: 'textDelta', id: 'text-1', text: 'Saved to brie' }, { type: 'text', id: 'text-1', text: 'Saved to brief.md.' }, { type: 'text', text: 'An older runner' })
  assert.deepEqual(view(events).map(a => a[2]), ['Saved to brief.md.', 'An older runner'])
})

test('a file being written shows its line count growing, and the finished step keeps its own count', () => {
  const writing = [
    { type: 'started' },
    { type: 'step', id: 'toolu_1', tool: 'Write', label: 'Writing brief.md', detail: '' },
    { type: 'writeDelta', id: 'toolu_1', text: '# Brief\n\nOne' },
    { type: 'writeDelta', id: 'toolu_1', text: '\nTwo\n' },
  ]
  assert.deepEqual(view(stored(...writing.slice(0, 3))), [[`${RUN}:toolu_1`, 'action', '3 lines', 'active']])
  assert.deepEqual(view(stored(...writing)), [[`${RUN}:toolu_1`, 'action', '4 lines', 'active']])
  const done = stored(...writing, { type: 'stepDone', id: 'toolu_1', ok: true, label: 'Wrote brief.md', detail: '4 lines' }, { type: 'writeDelta', id: 'toolu_1', text: 'late' })
  assert.deepEqual(view(done), [[`${RUN}:toolu_1`, 'action', '4 lines', 'done']])
  assert.ok(!JSON.stringify(foldRun(RUN, 'running', null, done)).includes('Two'), 'the written text is not copied into the session')
})

test('a step that is told again shows its newest detail while it goes on, and stays as it ended after that', () => {
  const step = { type: 'step', id: 'legan-code', tool: 'Legan', label: 'Getting the code of attempt 1' }
  const going = [{ type: 'started' }, { ...step, detail: '' }, { ...step, detail: '3.0 MB so far' }, { ...step, detail: '9.0 MB so far' }]
  assert.deepEqual(view(stored(...going)), [[`${RUN}:legan-code`, 'action', '9.0 MB so far', 'active']])
  assert.deepEqual(view(stored(...going, { ...step, type: 'stepDone', ok: true, detail: '' }, { ...step, detail: 'late' })), [[`${RUN}:legan-code`, 'action', '9.0 MB so far', 'done']])
})

test('written text with no step, and a step cut off before its result, end honestly', () => {
  const events = stored({ type: 'started' }, { type: 'writeDelta', id: 'toolu_9', text: 'orphan' }, { type: 'step', id: 'toolu_2', tool: 'Write', label: 'Writing half.md', detail: '' }, { type: 'stepDone', id: 'toolu_2', ok: false }, { type: 'done', text: 'Done.' })
  assert.deepEqual(view(events, 'done'), [[`${RUN}:toolu_2`, 'action', '', 'failed'], [`${RUN}-end`, 'response', 'Done.', undefined]])
})

const ASKS = 'I would cut two parts:\n\n1. The history\n2. The annex\n\nLEGAN_QUESTION: Is that fine?'
const ABOVE = 'I would cut two parts:\n\n1. The history\n2. The annex'
const words = (events: StoredEvent[], state = 'running') => foldRun(RUN, state, null, events).activities.map(a => [a.type, a.body])

test('the text above a question is shown once as Legan’s words, then the question once', () => {
  for (const id of [{}, { id: 'text-1' }]) {
    const events = stored({ type: 'started' }, { type: 'text', text: 'Reading.' }, { type: 'text', ...id, text: ASKS }, { type: 'question', text: 'Is that fine?' })
    assert.deepEqual(words(events, 'waiting_input'), [['thought', 'Reading.'], ['response', ABOVE], ['elicitation', 'Is that fine?']])
  }
  const alone = stored({ type: 'started' }, { type: 'text', text: 'Reading.' }, { type: 'text', text: 'LEGAN_QUESTION: Is that fine?' }, { type: 'question', text: 'Is that fine?' })
  assert.deepEqual(words(alone, 'waiting_input'), [['thought', 'Reading.'], ['elicitation', 'Is that fine?']])
  const twice = stored({ type: 'started' }, { type: 'text', text: ASKS.replace('LEGAN', 'Is that fine?\n\nLEGAN') }, { type: 'question', text: 'Is that fine?' })
  assert.deepEqual(words(twice, 'waiting_input'), [['response', ABOVE], ['elicitation', 'Is that fine?']])
  const choices = stored({ type: 'started' }, { type: 'text', text: `${ASKS} || Yes || No` }, { type: 'question', text: 'Is that fine?', choices: ['Yes', 'No'] })
  assert.deepEqual(words(choices, 'waiting_input'), [['response', ABOVE], ['elicitation', 'Is that fine?']])
})

test('a run that ends without its question shows the words it wrote and never the marker', () => {
  assert.deepEqual(words(stored({ type: 'started' }, { type: 'text', text: ASKS }, { type: 'stopped' }), 'stopped')[0], ['thought', `${ABOVE}\n\nIs that fine?`])
})

test('the marker never shows while its line streams in, wherever the text is cut', () => {
  for (let at = 1; at <= ASKS.length; at++) {
    const [[, body = ''] = []] = words(stored({ type: 'started' }, { type: 'textDelta', id: 'text-1', text: ASKS.slice(0, at) }))
    assert.doesNotMatch(body, /LEGAN|(?:^|\n)(?:L|LE|LEG|LEGA)$/, String(at))
    assert.ok(`${ABOVE}\n\nIs that fine?`.startsWith(body.trimEnd()), body)
  }
})

test('the marker word inside a line, or in what the person wrote, stays as it is', () => {
  const quoted = 'The file says “LEGAN_QUESTION: none” on line 3.'
  assert.deepEqual(words(stored({ type: 'started' }, { type: 'text', text: quoted })), [['thought', quoted]])
})

test('a line that says there is no question shows nothing, wherever its text is cut', () => {
  for (const none of ['LEGAN_QUESTION: none', '**LEGAN_QUESTION: None.**', 'LEGAN_QUESTION: (không có câu hỏi)', 'LEGAN_QUESTION:']) {
    for (let at = 1; at <= none.length; at++) {
      assert.deepEqual(words(stored({ type: 'started' }, { type: 'textDelta', id: 't1', text: none.slice(0, at) })), [], none.slice(0, at))
      assert.deepEqual(words(stored({ type: 'started' }, { type: 'textDelta', id: 't1', text: `Ready.\n\n${none.slice(0, at)}` })).map(([type, body]) => [type, body?.trim()]), [['thought', 'Ready.']], none.slice(0, at))
    }
    assert.deepEqual(words(stored({ type: 'started' }, { type: 'text', text: none }, { type: 'done', text: 'Ready.' }), 'done'), [['response', 'Ready.']])
  }
  assert.deepEqual(words(stored({ type: 'started' }, { type: 'text', text: 'LEGAN_QUESTION: None of them?' })), [['thought', 'None of them?']])
})

test('a run stopped while its question waited keeps the text above the question among its steps', () => {
  const events = stored({ type: 'started' }, { type: 'text', text: ASKS }, { type: 'question', text: 'Is that fine?' })
  assert.deepEqual(words(events, 'stopped'), [['thought', ABOVE], ['elicitation', 'Is that fine?']])
})

test('a run that is over keeps every character it wrote, also one that could begin a question', () => {
  for (const last of ['*', '_', '`', '**', '-', 'L', 'LEGAN', 'LEGAN_QUESTION']) {
    const text = `Ready.\n${last}`
    const written = [{ type: 'started' }, { type: 'text', text }]
    for (const [end, state] of [['failed', 'failed'], ['stopped', 'stopped'], [null, 'stopped'], [null, 'lost']] as const) {
      assert.deepEqual(words(stored(...written, ...(end ? [{ type: end }] : [])), state)[0], ['thought', text], `${state} ${last}`)
    }
    assert.deepEqual(words(stored(...written)), [['thought', 'Ready.\n']], last)
    assert.deepEqual(words(stored({ type: 'started' }, { type: 'done', text }), 'done'), [['response', text]], last)
  }
})

test('what is said about a run’s result stays after its answer each time the run’s activities are built again', () => {
  const at = '2026-12-26T03:00:00.000Z'
  const ask: Activity = { id: 'r1-ask', runId: 'r1', at, type: 'prompt', body: 'Change it' }
  const why: Activity = { id: 'r1-document', runId: 'r1', at, type: 'response', about: 'result', body: 'Not applied.', attach: [{ fileId: 'file_1', name: 'deck.json' }] }
  const other: Activity = { id: 'r0-end', runId: 'r0', at, type: 'response', body: 'Earlier.' }
  const answer: Activity = { id: 'r1-end', runId: 'r1', at, type: 'response', body: 'Done.' }
  const once = withRunActivities([other, ask, why], 'r1', [answer])
  assert.deepEqual(once, [other, ask, answer, why])
  assert.deepEqual(withRunActivities(once, 'r1', [answer]), once)
})

const at = (second: number) => `2026-12-26T03:00:0${second}.000Z`

test('messages from inside a run stand before the first step after them, each time the run’s activities are built again', () => {
  const ask: Activity = { id: 'r1-ask', runId: 'r1', at: at(0), type: 'prompt', body: 'Change it' }
  const step = (second: number): Activity => ({ id: `r1-${second}`, runId: 'r1', at: at(second), type: 'thought', body: 'Working' })
  const inside = (id: string, second: number): Activity => ({ id, runId: 'r1', at: at(second), type: 'prompt', body: 'And this', inside: true })
  const [early, one, two, late] = [inside('a', 1), inside('b', 3), inside('c', 3), inside('d', 6)]
  const built = [ask, early, step(2), step(3), one, two, step(5), late]
  const once = withRunActivities([ask], 'r1', [step(2), step(3), step(5)], [early, one, two, late])
  assert.deepEqual(once, built)
  assert.deepEqual(withRunActivities(once, 'r1', [step(2), step(3), step(5)], [early, one, two, late]), built)
})
