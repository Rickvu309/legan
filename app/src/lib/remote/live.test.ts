import { test } from 'node:test'
import type { RunState } from '../../../../shared/index.ts'
import assert from 'node:assert/strict'
import { createLive, followedRun } from './live.ts'
import type { Live, LiveFollower, LivePage, LiveRunRecord } from './live.ts'
import type { FollowOptions, RunEvent } from './follow.ts'
import { foldEvents, foldMore, liveView, startFold } from './liveView.ts'
import type { LiveActivity, LiveSession } from './liveView.ts'

type TestPage = EventTarget & LivePage & { turn(state: DocumentVisibilityState): void }

const RUN = 'run_live'
const at = (seq: number) => new Date(Date.UTC(2026, 11, 18, 12, 0, seq)).toISOString()
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0)) }

function feed() {
  const all: RunEvent[] = []
  const asked: [string, number][] = []
  return {
    asked,
    add(...events: Record<string, unknown>[]): LiveRunRecord {
      for (const event of events) all.push({ seq: all.length + 1, at: at(all.length + 1), ...event })
      return { id: RUN, state: 'running', events: all.length }
    },
    api: { runs: { events: async (runId: string, after: number) => (asked.push([runId, after]), { events: all.filter(e => e.seq > after).slice(0, 2), lastSeq: all.length }) } },
  }
}

function tab(): TestPage {
  const page = new EventTarget() as TestPage
  page.visibilityState = 'visible'
  page.turn = state => { page.visibilityState = state; page.dispatchEvent(new Event('visibilitychange')) }
  return page
}

const prompt: LiveActivity = { id: 'req_1', requestId: 'req_1', runId: RUN, at: at(0), type: 'prompt', body: 'Sum the budget.' }
const session = (state: RunState = 'running', activities: LiveActivity[] = [prompt]): LiveSession => ({ id: 'session_1', runs: [{ id: RUN, state, startedAt: at(0), agent: 'claude' }], activities, plan: null })
const shown = (live: Live, base = session()) => liveView(base, live.snapshot(RUN)).activities.map(a => [a.id, a.type, a.action?.state ?? null])

test('a live thread shows each stored step and thought as its page lands, keeping what it already showed', async () => {
  const server = feed()
  const live = createLive({ api: server.api, page: tab() })
  live.open(RUN)
  live.observe(RUN, server.add({ type: 'started' }, { type: 'step', id: 's1', tool: 'Read', label: 'Read brief.md', detail: '' }), true)
  await flush()
  assert.deepEqual(shown(live), [['req_1', 'prompt', null], [`${RUN}:s1`, 'action', 'active']])
  const first = liveView(session(), live.snapshot(RUN)).activities

  live.observe(RUN, server.add({ type: 'stepDone', id: 's1', ok: true }, { type: 'text', text: 'Reading the brief.' }), true)
  await flush()
  const second = liveView(session(), live.snapshot(RUN)).activities
  assert.deepEqual(second.map(a => a.type), ['prompt', 'action', 'thought'])
  assert.equal(second[1]?.action?.state, 'done')
  assert.deepEqual(second.slice(0, 2).map(a => a.id), first.map(a => a.id))
  assert.equal(second[2]?.['body'], 'Reading the brief.')
})

test('a stored session whose earlier steps were folded into one line still shows the live steps of its run', async () => {
  const server = feed()
  const live = createLive({ api: server.api, page: tab() })
  live.open(RUN)
  live.observe(RUN, server.add({ type: 'step', id: 's1', tool: 'Read', label: 'Read brief.md', detail: '' }, { type: 'step', id: 's2', tool: 'Read', label: 'Read plan.md', detail: '' }), true)
  await flush()
  const line: LiveActivity = { id: `${RUN}:earlier`, runId: RUN, at: at(1), type: 'action', action: { tool: '', label: '1 earlier step', detail: '', state: 'done', folded: { tools: { Read: 1 }, failed: 0 } } }
  assert.deepEqual(shown(live, session('running', [prompt, line])).map(a => a[0]), ['req_1', `${RUN}:s1`, `${RUN}:s2`])
})

test('what is said about a result stays after the live steps and thoughts of its run', async () => {
  const server = feed()
  const live = createLive({ api: server.api, page: tab() })
  live.open(RUN)
  live.observe(RUN, server.add({ type: 'step', id: 's1', tool: 'Read', label: 'Read brief.md', detail: '' }, { type: 'text', text: 'Reading the brief.' }), true)
  await flush()
  const why: LiveActivity = { id: `${RUN}-document-draft`, runId: RUN, at: at(1), type: 'response', about: 'result', body: 'Not applied.' }
  assert.deepEqual(shown(live, session('running', [prompt, why])).map(a => a[1]), ['prompt', 'action', 'thought', 'response'])
})

test('only events the server stored are shown, and a thread with none shows the stored session as it is', async () => {
  const server = feed()
  const live = createLive({ api: server.api, page: tab() })
  const stored = session()
  live.open(RUN)
  live.observe(RUN, { id: RUN, state: 'running', events: 0 }, true)
  await flush()
  assert.deepEqual(server.asked, [])
  assert.equal(liveView(stored, live.snapshot(RUN)), stored)
})

test('a stored session that already holds more than the thread pulled wins', async () => {
  const server = feed()
  const live = createLive({ api: server.api, page: tab() })
  live.open(RUN)
  live.observe(RUN, server.add({ type: 'started' }, { type: 'step', id: 's1', tool: 'Read', label: 'Read brief.md', detail: '' }), true)
  await flush()
  const ahead = session('running', [prompt, { id: `${RUN}:s1`, runId: RUN, at: at(2), type: 'action', action: { tool: 'Read', label: 'Read brief.md', detail: '', state: 'done' } }])
  assert.equal(liveView(ahead, live.snapshot(RUN)), ahead)
})

test('a run that has ended shows the stored session, never the pulled events', async () => {
  const server = feed()
  const live = createLive({ api: server.api, page: tab() })
  live.open(RUN)
  live.observe(RUN, server.add({ type: 'started' }, { type: 'step', id: 's1', tool: 'Read', label: 'Read brief.md', detail: '' }), true)
  await flush()
  const ended = session('done', [prompt, { id: `${RUN}-end`, runId: RUN, at: at(3), type: 'response', body: 'Done.' }])
  assert.equal(liveView(ended, live.snapshot(RUN)), ended)
})

test('two views of one run share one poller, and it stops when the last one closes', async () => {
  const server = feed()
  const stopped: string[] = []
  const follow = (options: FollowOptions) => {
    const follower: LiveFollower = { hold() {}, resume() {}, update() {}, stop: () => stopped.push(options.runId) }
    return follower
  }
  const live = createLive({ api: server.api, follow, page: tab() })
  const closeThread = live.open(RUN)
  const closePanel = live.open(RUN)
  assert.equal(live.followers(), 1)
  closeThread()
  assert.deepEqual(stopped, [])
  closePanel()
  assert.deepEqual(stopped, [RUN])
  assert.equal(live.followers(), 0)
})

test('a thread in a background tab stops pulling and catches up when the tab comes back', async () => {
  const server = feed()
  const page = tab()
  const live = createLive({ api: server.api, page })
  live.open(RUN)
  live.observe(RUN, server.add({ type: 'started' }), true)
  await flush()
  const before = server.asked.length
  page.turn('hidden')
  live.observe(RUN, server.add({ type: 'text', text: 'One.' }, { type: 'text', text: 'Two.' }, { type: 'text', text: 'Three.' }), true)
  await flush()
  assert.equal(server.asked.length, before)
  assert.deepEqual(shown(live).map(([, type]) => type), ['prompt'])
  page.turn('visible')
  await flush()
  assert.deepEqual(shown(live).map(([, type]) => type), ['prompt', 'thought', 'thought', 'thought'])
})

test('while sync is paused a thread adds nothing new, and catches up when sync is back', async () => {
  const server = feed()
  const live = createLive({ api: server.api, page: tab() })
  live.open(RUN)
  live.observe(RUN, server.add({ type: 'started' }, { type: 'text', text: 'One.' }), true)
  await flush()
  const record = server.add({ type: 'text', text: 'Two.' })
  live.observe(RUN, record, false)
  await flush()
  assert.deepEqual(shown(live).map(([, type]) => type), ['prompt', 'thought'])
  live.observe(RUN, record, true)
  await flush()
  assert.deepEqual(shown(live).map(([, type]) => type), ['prompt', 'thought', 'thought'])
})

test('a closed thread stops pulling and forgets its events', async () => {
  const server = feed()
  const live = createLive({ api: server.api, page: tab() })
  const close = live.open(RUN)
  live.observe(RUN, server.add({ type: 'started' }, { type: 'text', text: 'One.' }), true)
  await flush()
  close()
  const asked = server.asked.length
  live.observe(RUN, server.add({ type: 'text', text: 'Two.' }), true)
  await flush()
  assert.equal(server.asked.length, asked)
  assert.equal(live.snapshot(RUN).events.length, 0)
})

test('polls that bring no new events keep the same snapshot and the same view', async () => {
  const server = feed()
  const page = tab()
  const live = createLive({ api: server.api, page })
  live.open(RUN)
  const record = server.add({ type: 'started' }, { type: 'text', text: 'One.' })
  live.observe(RUN, record, true)
  await flush()
  const snap = live.snapshot(RUN)
  const stored = session()
  const view = liveView(stored, snap)
  live.observe(RUN, { ...record }, true)
  page.turn('hidden')
  page.turn('visible')
  live.observe(RUN, record, false)
  live.observe(RUN, record, true)
  await flush()
  assert.equal(live.snapshot(RUN), snap)
  assert.notEqual(view, stored)
  assert.equal(liveView(stored, live.snapshot(RUN)), view)
})

test('the thread keeps what it shows from the moment the run is done until the stored session has the answer', async () => {
  const server = feed()
  const live = createLive({ api: server.api, page: tab() })
  live.open(RUN)
  const stored = session()
  const show = (base: LiveSession, record: LiveRunRecord) => liveView(base, live.snapshot(followedRun(base, [record]))).activities.map(a => a.body)
  live.observe(RUN, server.add({ type: 'started' }, { type: 'text', text: 'The total is 42.' }), true)
  await flush()
  const done: LiveRunRecord = { ...server.add({ type: 'done', text: 'The total is 42.' }), state: 'done' }
  assert.deepEqual(show(stored, done), ['Sum the budget.', 'The total is 42.'])
  live.observe(RUN, done, true)
  await flush()
  assert.deepEqual(show(stored, done), ['Sum the budget.', 'The total is 42.'])
  const settled = session('done', [prompt, { id: `${RUN}-end`, runId: RUN, at: at(3), type: 'response', body: 'The total is 42.' }])
  assert.equal(followedRun(settled, [done]), null)
  assert.deepEqual(show(settled, done), ['Sum the budget.', 'The total is 42.'])
})

test('a new event changes only the activity it is about, and every step of the way equals folding all events again', async () => {
  const server = feed()
  const live = createLive({ api: server.api, page: tab() })
  live.open(RUN)
  const folded = () => liveView(session(), live.snapshot(RUN)).activities.slice(1)
  const events = [
    { type: 'started' },
    { type: 'text', id: 't1', text: 'Reading.' },
    { type: 'step', id: 's1', tool: 'Read', label: 'Read brief.md', detail: '' },
    { type: 'stepDone', id: 's1', ok: true },
    { type: 'step', id: 'w1', tool: 'Write', label: 'Writing brief.md', detail: '' },
    { type: 'writeDelta', id: 'w1', text: '# Brief' },
    { type: 'textDelta', id: 't2', text: 'Nearly ' },
    { type: 'textDelta', id: 't2', text: 'there.' },
    { type: 'stepDone', id: 'w1', ok: true },
  ]
  let before = folded()
  for (const event of events) {
    live.observe(RUN, server.add(event), true)
    await flush()
    const now = folded()
    assert.deepEqual(now, foldEvents(RUN, live.snapshot(RUN).events).activities)
    const touched = event.id ? `${RUN}:${event.id}` : null
    for (const was of before) if (was.id !== touched) assert.equal(now.find(a => a.id === was.id), was, `${was.id} was rebuilt by ${event.type}`)
    before = now
  }
  assert.equal(before.length, 4)
})

test('catching up on a page of tool steps agrees with receiving each event separately and keeps the earlier snapshot intact', () => {
  const steps = Array.from({ length: 250 }, (_, i) => ({ type: 'step', id: 's' + i, tool: 'Read', label: 'Read file ' + i }))
  const ends = steps.map(({ id }, i) => ({ type: 'stepDone', id, ok: i % 4 !== 0, label: 'Checked ' + i, detail: '40 lines' }))
  const [early, ...rest] = ends.toReversed()
  const page = [{ type: 'started' }, early!, ...steps, ...steps.slice(0, 10), { type: 'textDelta', id: 't', text: 'Reading.' }, ...rest, early!, { type: 'done', text: 'Finished.' }]
    .map((event, i) => ({ ...event, seq: i + 1, at: at(i) }))
  const first = foldMore(startFold(RUN), RUN, page.slice(0, 500))
  const before = structuredClone(first)
  const full = foldMore(first, RUN, page.slice(500))
  const expected = page.reduce((fold, event) => foldMore(fold, RUN, [event]), startFold(RUN))
  assert.deepEqual(full, expected)
  assert.deepEqual(first, before)
  assert.equal(full.activities[100], first.activities[100])
  assert.equal(foldMore(full, RUN, page), full)
})

test('a page of repeated starts does nothing and repeated activity ids still receive every matching completion', () => {
  const starts = Array.from({ length: 40 }, (_, i) => ({ type: 'step', id: 's' + i, tool: 'Read', label: 'Reading', seq: i + 1, at: at(i) }))
  const started = foldMore(startFold(RUN), RUN, starts)
  assert.equal(foldMore(started, RUN, starts), started)
  const collision = foldMore(started, RUN, [{ seq: 41, at: at(41), type: 'text', id: 's0', text: 'Same id.' }])
  const ends = starts.map((event, i) => ({ ...event, seq: 42 + i, type: 'stepDone', ok: true }))
  const expected = ends.reduce((fold, event) => foldMore(fold, RUN, [event]), collision)
  assert.deepEqual(foldMore(collision, RUN, ends), expected)
})

const ABOVE = 'I would cut two parts:\n\n1. The history\n2. The annex'
const ASKS = `${ABOVE}\n\nLEGAN_QUESTION: Is that fine?`
const said = (...list: Record<string, unknown>[]) => {
  const events = [{ type: 'started' }, ...list].map((event, i) => ({ seq: i + 1, at: at(i + 1), ...event })) as RunEvent[]
  const kept = JSON.stringify(events)
  const activities = liveView(session(), { runId: RUN, events }).activities.slice(1).map(a => [a.type, a.body])
  assert.equal(JSON.stringify(events), kept)
  return activities
}

test('the live thread shows the text above a question once, then the question once', () => {
  assert.deepEqual(said({ type: 'text', text: ASKS }, { type: 'question', text: 'Is that fine?' }), [['response', ABOVE], ['elicitation', 'Is that fine?']])
  assert.deepEqual(said({ type: 'text', text: 'LEGAN_QUESTION: Is that fine?' }, { type: 'question', text: 'Is that fine?' }), [['elicitation', 'Is that fine?']])
})

test('the live thread never shows the marker of a question or a part of it, wherever the text is cut', () => {
  for (let cut = 1; cut <= ASKS.length; cut++) {
    const [[, body = ''] = []] = said({ type: 'textDelta', id: 't1', text: ASKS.slice(0, cut) }) as [string, string][]
    assert.doesNotMatch(body, /LEGAN|(?:^|\n)(?:L|LE|LEG|LEGA)$/, String(cut))
    assert.ok(`${ABOVE}\n\nIs that fine?`.startsWith(body.trimEnd()), body)
  }
})

test('the live thread leaves the marker word inside a line and in the person’s own message as it is', () => {
  const quoted = 'The file says “LEGAN_QUESTION: none” on line 3.'
  assert.deepEqual(said({ type: 'text', text: quoted }), [['thought', quoted]])
  const mine = { ...prompt, body: 'LEGAN_QUESTION: is my own line' }
  const events = [{ seq: 1, at: at(1), type: 'text', text: 'Reading.' }] as RunEvent[]
  assert.equal(liveView(session('running', [mine]), { runId: RUN, events }).activities[0]?.body, mine.body)
})

test('the live thread shows nothing for a line that says there is no question, wherever its text is cut', () => {
  for (const none of ['LEGAN_QUESTION: none', '**LEGAN_QUESTION: None.**', 'LEGAN_QUESTION: (không có câu hỏi)', 'LEGAN_QUESTION:']) {
    for (let cut = 1; cut <= none.length; cut++) {
      assert.deepEqual(said({ type: 'textDelta', id: 't1', text: none.slice(0, cut) }), [], none.slice(0, cut))
      assert.deepEqual(said({ type: 'textDelta', id: 't1', text: `Ready.\n\n${none.slice(0, cut)}` }).map(([type, body]) => [type, body?.trim()]), [['thought', 'Ready.']], none.slice(0, cut))
    }
  }
  assert.deepEqual(said({ type: 'text', text: 'LEGAN_QUESTION: None of them?' }), [['thought', 'None of them?']])
})

test('the live thread keeps every character of a reply once the run has ended', () => {
  for (const last of ['*', '_', '`', '-', 'L', 'LEGAN_QUESTION']) {
    const text = `Ready.\n${last}`
    assert.deepEqual(said({ type: 'text', text }), [['thought', 'Ready.\n']], last)
    for (const type of ['failed', 'stopped']) assert.deepEqual(said({ type: 'text', text }, { type })[0], ['thought', text], `${type} ${last}`)
  }
})

test('a message read during the turn stands between the steps, where it was read', () => {
  const read: LiveActivity = { id: 'later', requestId: 'req_2', runId: RUN, at: at(20), type: 'prompt', body: 'By train', inside: true }
  const step = (id: string, seq: number): RunEvent => ({ seq, at: at(seq), type: 'step', id, tool: 'Read', label: `Read ${id}`, detail: '' })
  const view = liveView(session('running', [prompt, read]), { runId: RUN, events: [step('s1', 10), step('s2', 30)] })
  assert.deepEqual(view.activities.map(({ id }) => id), ['req_1', `${RUN}:s1`, 'later', `${RUN}:s2`])
})
