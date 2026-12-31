import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createLimit, createTurns, newId } from '../../platform/index.ts'
import { fixedClock } from '../../platform/testing/index.ts'
import { createLimits, createPlaces } from './limits.ts'

test('a person has 600 calls in five minutes over all connections, and one busy connection takes only its own 300 of them', () => {
  const clock = fixedClock()
  const limit = createLimits({ clock })
  const [person, other] = [newId('acct'), newId('acct')]
  const [one, two, three] = [newId('grant'), newId('grant'), newId('grant')]
  const calls = (id: typeof one, who: typeof person, count: number) => Array.from({ length: count }, () => limit({ id, person: who })).filter(wait => wait === 0).length
  assert.equal(calls(one, person, 1000), 300)
  assert.equal(calls(two, person, 299), 299)
  clock.advance(100_500)
  assert.deepEqual([limit({ id: three, person }), limit({ id: three, person })], [0, 200])
  assert.equal(calls(newId('grant'), other, 300), 300)
  clock.advance(199_500)
  assert.equal(limit({ id: three, person }), 0)
})

test('a limit counts the first 100,000 callers of a window and lets the others through', () => {
  const limit = createLimit({ each: 1, ms: 60_000 }, () => 0)
  for (let n = 0; n < 100_000; n++) limit(String(n))
  assert.deepEqual([limit('99999'), limit('new'), limit('new')], [60, 0, 0])
})

type Ask = { id: ReturnType<typeof newId<'grant'>>; person: ReturnType<typeof newId<'acct'>>; writes: boolean }

const settled = () => new Promise(resolve => setImmediate(resolve))

test('a connection runs four calls at once and one change among them, a person eight over all connections, and the next in line starts when one ends', async () => {
  const enter = createPlaces({ connections: 100 })
  const { signal } = new AbortController()
  const [person, other] = [newId('acct'), newId('acct')]
  const [one, two, three] = [newId('grant'), newId('grant'), newId('grant')]
  const started: { ask: Ask; leave: () => void }[] = []
  const ask = (id: Ask['id'], writes: boolean, who = person, count = 10) => {
    const all = { id, person: who, writes }
    for (let n = 0; n < count; n++) {
      void enter(all, writes ? 'write' : 'read', signal).then(place => {
        if (place) started.push({ ask: all, leave: place.ended })
        return place
      })
    }
  }
  const now = (id: Ask['id'], writes: boolean) => started.filter(({ ask: said }) => said.id === id && said.writes === writes).length
  ask(one, true, person, 2)
  await settled()
  assert.equal(now(one, true), 1)
  ask(one, false, person, 4)
  await settled()
  assert.deepEqual([now(one, true), now(one, false)], [1, 3])
  ask(two, false, person, 4)
  ask(three, false, person, 1)
  ask(newId('grant'), true, other, 1)
  await settled()
  assert.deepEqual([now(two, false), now(three, false), started.length], [4, 0, 9])
  started.find(({ ask: said }) => said.id === one && said.writes)?.leave()
  await settled()
  assert.equal(now(one, true) + now(one, false) + now(three, false), 5)
  for (const { leave } of started) leave()
  await settled()
  assert.deepEqual([now(one, true), now(one, false), now(three, false)], [2, 4, 1])
})

test('a call waits three seconds for its turn and no longer, and one whose caller goes away leaves the line', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const enter = createPlaces({ connections: 100 })
  const { signal } = new AbortController()
  const asked: Omit<Ask, 'writes'> = { id: newId('grant'), person: newId('acct') }
  const first = await enter(asked, 'write', signal)
  assert.ok(first)
  const gone = new AbortController()
  const [late, left] = [enter(asked, 'write', signal), enter(asked, 'write', gone.signal)]
  let answered = false
  void late.then(leave => {
    answered = true
    return leave
  })
  gone.abort()
  assert.equal(await left, null)
  assert.equal(await enter(asked, 'write', gone.signal), null)
  t.mock.timers.tick(2999)
  await settled()
  assert.equal(answered, false)
  t.mock.timers.tick(1)
  assert.equal(await late, null)
  first.ended()
  assert.ok(await enter(asked, 'write', signal), 'nobody who gave up holds a place')
})

const entering = (enter: ReturnType<typeof createPlaces>, signal: AbortSignal) => async (person: Ask['person'], id = newId('grant')) => {
  const place = await enter({ id, person }, 'read', signal)
  assert.ok(place)
  return () => place.inDatabase(signal)
}

test('all agents together hold half of the connections to the database, and the people in line take turns', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { signal } = new AbortController()
  const enter = entering(createPlaces({ connections: 20 }), signal)
  const got: { who: string; ended: () => void }[] = []
  const ask = async (who: string, count: number) => {
    const person = newId('acct')
    for (let n = 0; n < count; n++) {
      const work = await enter(person)
      void work().then(ended => got.push({ who, ended }))
    }
  }
  const people = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth']
  for (const who of people) await ask(who, 4)
  await settled()
  const names = () => got.map(({ who }) => who)
  assert.deepEqual(names(), [...['first', 'second', 'third'].flatMap(who => [who, who, who]), 'fourth'])
  for (let n = 0; n < 6; n++) got[n]?.ended()
  await settled()
  assert.equal(names().length, 16)
  assert.deepEqual([...new Set(names())], people)
  const last = await entering(createPlaces({ connections: 1 }), signal)(newId('acct'))
  assert.ok(await last(), 'one connection still serves one call')
})

test('one app leaves its person room in the database, and work that waits three seconds for it is told so', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { signal } = new AbortController()
  const enter = entering(createPlaces({ connections: 20 }), signal)
  const [person, id] = [newId('acct'), newId('grant')]
  const work = await enter(person, id)
  const first = await work()
  await work()
  const third = work()
  const other = await enter(person)
  assert.ok(await other())
  t.mock.timers.tick(3000)
  await assert.rejects(third, /Send it again in 5 seconds/)
  first()
  assert.ok(await work())
})

test('a line is 100 long for one caller and 1,000 for all, and past it a caller is refused at once', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const enter = createTurns(3000)
  const { signal } = new AbortController()
  const leave = await enter('holder', [['all', 1]], signal)
  assert.ok(leave)
  let refused = 0
  let entered = 0
  const ask = (line: string, count: number) => {
    for (let n = 0; n < count; n++) {
      void enter(line, [['all', 1]], signal).then(next => {
        if (next) entered++
        else refused++
        return next
      })
    }
  }
  ask('one', 101)
  await settled()
  assert.equal(refused, 1)
  for (let n = 0; n < 9; n++) ask(`line ${n}`, 100)
  await settled()
  assert.equal(refused, 1)
  ask('late', 1)
  await settled()
  assert.equal(refused, 2)
  leave()
  await settled()
  assert.equal(entered, 1)
  ask('late', 1)
  await settled()
  assert.equal(refused, 2, 'one that started has left the line')
  t.mock.timers.tick(3000)
  await settled()
  assert.equal(refused, 1002)
})

test('waits are counted by themselves: four for a connection, twelve for a person, one more is refused at once, and they take nothing from other calls', async () => {
  const enter = createPlaces({ connections: 100 })
  const { signal } = new AbortController()
  const person = newId('acct')
  const [one, two, three, four] = [newId('grant'), newId('grant'), newId('grant'), newId('grant')]
  const wait = (id: typeof one) => enter({ id, person }, 'wait', signal)
  const held = []
  for (const id of [one, two, three]) for (let n = 0; n < 4; n++) held.push(await wait(id))
  assert.ok(held.every(Boolean))
  assert.deepEqual([await wait(one), await wait(four)], [null, null])
  for (let n = 0; n < 4; n++) assert.ok(await enter({ id: one, person }, 'read', signal))
  held[0]?.answered()
  held[0]?.closed()
  assert.equal(await wait(one), null, 'a wait that still works keeps its place')
  held[0]?.ended()
  assert.ok(await wait(one))
  assert.ok(await enter({ id: newId('grant'), person: newId('acct') }, 'wait', signal))
})
