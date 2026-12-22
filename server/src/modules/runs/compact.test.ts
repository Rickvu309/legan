import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compactEvents } from './compact.ts'
import { foldMore, foldRun, shownFold, startFold, type StoredEvent } from './fold.ts'

const RUN = 'run_any'
const LOST = { at: '2026-12-22T10:00:00.000Z', computer: 'Laptop' }

function randomFrom(seed: number) {
  let state = seed
  return (below: number) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
    return Math.floor((state / 2_147_483_648) * below)
  }
}

function randomRun(seed: number): StoredEvent[] {
  const pick = randomFrom(seed)
  const pieces = ['One line', ' and more', '\n', '\n\n', '  ', 'Đoạn hai\n', '\nlast', '']
  const events: Array<Record<string, unknown>> = [{ type: 'started' }]
  const count = 5 + pick(40)
  for (let i = 0; i < count; i++) {
    const text = pieces[pick(pieces.length)]
    const step = `s${pick(4)}`
    const reply = pick(12) === 0 ? step : `text-${pick(4)}`
    const choices = [
      { type: 'textDelta', id: reply, text },
      { type: 'textDelta', id: reply, text },
      { type: 'text', id: reply, text },
      { type: 'text', text },
      { type: 'step', id: step, tool: 'Write', label: 'Writing', detail: '' },
      { type: 'writeDelta', id: step, text },
      { type: 'writeDelta', id: step, text },
      { type: 'writeDelta', id: step, text },
      { type: 'stepDone', id: step, ok: true, label: 'Wrote', detail: '3 lines' },
      { type: 'stepDone', id: step, ok: pick(2) === 0 },
      { type: 'plan', items: [{ text: `item ${i}`, state: 'pending' }] },
    ]
    events.push(choices[pick(choices.length)] ?? {})
  }
  const end = [{ type: 'done', text: 'One line' }, { type: 'stopped' }, { type: 'failed', error: 'No.' }, { type: 'question', text: 'Which?' }][pick(5)]
  if (end) events.push(end)
  return events.map(({ type, ...data }, i) => ({ seq: i + 1, type: String(type), at: new Date(Date.UTC(2026, 11, 22, 9, 0, i)).toISOString(), data }))
}

function compacted(events: readonly StoredEvent[]): StoredEvent[] {
  const { drop, merge } = compactEvents(events)
  const gone = new Set(drop)
  const changed = new Map(merge.map(e => [e.seq, e]))
  return events.filter(e => !gone.has(e.seq)).map(e => changed.get(e.seq) ?? e)
}

test('a run folded piece by piece is the run folded at once, wherever it is cut', () => {
  for (let seed = 1; seed <= 1500; seed++) {
    const events = randomRun(seed)
    const cut = seed % events.length
    const fold = startFold(RUN)
    foldMore(fold, events.slice(0, cut))
    shownFold(fold, 'lost', null, LOST)
    shownFold(fold, 'stopped', null)
    foldMore(fold, events.slice(cut))
    for (const state of ['running', 'stopped', 'lost']) assert.deepEqual(shownFold(fold, state, null, LOST), foldRun(RUN, state, null, events, LOST), `seed ${seed}, ${state}`)
  }
})

function linesOf(text: string) {
  const n = text.trimEnd() ? text.trimEnd().split('\n').length : 0
  return n === 1 ? '1 line' : `${n} lines`
}

test('a file’s line count is the same whatever pieces its text came in', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const pick = randomFrom(seed)
    const fold = startFold(RUN)
    foldMore(fold, [{ seq: 1, type: 'step', at: '', data: { id: 's' } }])
    let text = ''
    for (let i = 0; i < 20; i++) {
      const piece = ['a', '\n', ' ', '\n\nb', 'c\n', '', '\r\n'][pick(7)] ?? ''
      text += piece
      foldMore(fold, [{ seq: i + 2, type: 'writeDelta', at: '', data: { id: 's', text: piece } }])
      assert.equal(fold.activities[0]?.action?.detail, linesOf(text), JSON.stringify(text))
    }
  }
})

test('a compacted run shows exactly what the whole run showed, and compacting it again changes nothing', () => {
  let dropped = 0
  for (let seed = 1; seed <= 3000; seed++) {
    const events = randomRun(seed)
    const small = compacted(events)
    dropped += events.length - small.length
    for (const state of ['done', 'stopped']) assert.deepEqual(foldRun(RUN, state, LOST.at, small), foldRun(RUN, state, LOST.at, events), `seed ${seed}, ${state}`)
    assert.deepEqual(compacted(small), small, `seed ${seed}`)
  }
  assert.ok(dropped > 1000)
})

test('a fold that stopped part way is the whole run once it reads the rest, unless the rest has a gap that says the run was compacted', () => {
  let whole = 0
  let gaps = 0
  for (let seed = 1; seed <= 3000; seed++) {
    const events = randomRun(seed)
    const small = compacted(events)
    if (small.length === events.length) continue
    for (let have = 1; have < events.length; have++) {
      const rest = small.filter(e => e.seq > have)
      if (rest.length !== events.length - have) {
        gaps++
        continue
      }
      whole++
      const fold = startFold(RUN)
      foldMore(fold, events.slice(0, have))
      foldMore(fold, rest)
      assert.deepEqual(shownFold(fold, 'done', null), foldRun(RUN, 'done', null, events), `seed ${seed}, had ${have}`)
    }
  }
  assert.ok(whole > 1000 && gaps > 1000, `${whole} whole, ${gaps} gaps`)
})

const stream = (...list: Array<Record<string, unknown>>): StoredEvent[] => list.map(({ type, ...data }, i) => ({ seq: i + 1, type: String(type), at: LOST.at, data }))

test('a reader who had half of a reply gets all of it from the events after the one it has', () => {
  const pieces = ['The ', 'total ', 'is ', '42.'].map(text => ({ type: 'textDelta', id: 't', text }))
  for (const tail of [[{ type: 'text', id: 't', text: 'The total is 42.' }, { type: 'done', text: 'Ok.' }], [{ type: 'stopped' }]]) {
    const events = stream({ type: 'started' }, ...pieces, ...tail)
    const small = compacted(events)
    for (let have = 0; have < 5; have++) {
      const read = [...events.slice(0, have), ...small.filter(e => e.seq > have)]
      assert.equal(foldRun(RUN, 'done', null, read).activities[0]?.body, 'The total is 42.', `had ${have}`)
    }
  }
})

test('the text of a finished file goes, and the text of a file cut off part way stays whole in one event', () => {
  const step = { type: 'step', id: 'w', tool: 'Write', label: 'Writing brief.md', detail: '' }
  const pieces = [{ type: 'writeDelta', id: 'w', text: '# Brief\n' }, { type: 'writeDelta', id: 'w', text: 'Half' }]
  const finished = compacted(stream(step, ...pieces, { type: 'stepDone', id: 'w', ok: true, detail: '2 lines' }, { type: 'done', text: '' }))
  assert.deepEqual(finished.map(e => e.type), ['step', 'stepDone', 'done'])
  const cut = compacted(stream(step, ...pieces, { type: 'stepDone', id: 'w', ok: false }, { type: 'stopped' }))
  assert.deepEqual(cut.map(e => [e.type, e.data['text']]), [['step', undefined], ['writeDelta', '# Brief\nHalf'], ['stepDone', undefined], ['stopped', undefined]])
})
