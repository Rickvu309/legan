import assert from 'node:assert/strict'
import { test } from 'node:test'
import { firstFor, lineUp, loadOf, UNTAKEN_MS, type Job } from './line.ts'

const job = (id: string, more: Partial<Job> = {}): Job => ({ id, machine: 'laptop', lender: null, counts: true, turn: null, ...more })
const two = () => 2
const shown = (queued: Job[], started: Job[] = [], limit: (machine: string) => number = two) => [...lineUp(queued, started, limit).waits].map(([id, { machine, ahead }]) => `${id} ${machine} ${ahead}`)

test('with a limit of 2, five jobs give two that start and three in line, oldest first', () => {
  const five = ['a', 'b', 'c', 'd', 'e'].map(id => job(id))
  assert.deepEqual(shown(five), ['c laptop 0', 'd laptop 1', 'e laptop 2'])
  assert.deepEqual(shown(five.slice(1), [job('a')]), ['c laptop 0', 'd laptop 1', 'e laptop 2'])
})

test('a full computer never holds back a job on another one, and a lower limit ends nothing that runs', () => {
  const started = [job('a'), job('b'), job('c')]
  assert.deepEqual(shown([job('d'), job('e', { machine: 'desk' })], started, () => 1), ['d laptop 0'])
})

test('a build that uses another computer’s account counts on both, and waits for the one that is full', () => {
  const lent = (id: string, machine: string) => job(id, { machine, lender: 'desk' })
  assert.deepEqual(shown([lent('c', 'studio'), job('d', { machine: 'studio' }), job('e', { machine: 'desk' })], [lent('a', 'laptop'), lent('b', 'studio')]), ['c desk 0', 'e desk 1'])
  assert.deepEqual(shown([job('c', { lender: 'laptop' }), job('d')]), [])
})

test('a turn of the conversation takes no place and starts on a full computer, and only one at a time for each person', () => {
  const turn = (id: string, person = 'me') => job(id, { counts: false, turn: person })
  assert.deepEqual(shown([turn('t'), turn('u'), job('c')], [job('a'), job('b')]), ['u null 0', 'c laptop 0'])
  assert.deepEqual(shown([turn('u')], [turn('t')]), ['u null 0'])
  assert.deepEqual(shown([turn('u', 'you'), turn('v', 'you')], [turn('t')]), ['v null 0'])
})

test('a job that is placed nowhere takes no place in a line', () => {
  assert.deepEqual(shown([job('a', { machine: null }), job('b'), job('c'), job('d')]), ['d laptop 0'])
})

const any = (id: string, first: string | null = null, all: readonly string[] = ['laptop', 'desk']): Job => job(id, { anyOf: { first, all } })
const sizes = (at: string) => ({ laptop: 1, desk: 2, studio: 4 })[at] ?? 0
const goesTo = (queued: Job[], started: Job[] = [], limit: (machine: string) => number = two) => Object.fromEntries(lineUp(queued, started, limit).goes)

test('a job that any computer may take goes to the first while that has room, and then to the one with the most room', () => {
  const all = ['laptop', 'desk', 'studio']
  assert.deepEqual(goesTo(['a', 'b', 'c', 'd', 'e'].map(id => any(id, 'laptop', all)), [], sizes), { a: 'laptop', b: 'studio', c: 'studio', d: 'desk', e: 'studio' })
  assert.deepEqual(goesTo([any('a', null, all)], [], sizes), { a: 'studio' })
  assert.deepEqual(goesTo([job('a'), any('b', 'laptop')], [], () => 1), { b: 'desk' })
})

test('a job that any computer may take waits only when all are full, and counts the jobs that wait for one of them', () => {
  const full = [job('x'), job('y', { machine: 'desk' })]
  assert.deepEqual(shown([job('a'), any('b'), job('c', { machine: 'desk' }), any('d')], full, () => 1), ['a laptop 0', 'b null 1', 'c desk 1', 'd null 3'])
  assert.deepEqual(goesTo([any('b')], full, () => 1), {})
  const load = loadOf([any('b'), any('c')], [job('x')], () => 1)
  assert.deepEqual([load('laptop'), load('desk')], [{ taken: 1, waiting: 0 }, { taken: 1, waiting: 0 }])
})

const one = () => 1
const roomy = (at: string) => (at === 'desk' ? 2 : 1)
const build = (id: string, machine = 'desk', lender = 'laptop') => job(id, { machine, lender })

test('a job that any computer may take leaves the places that an earlier build on two computers waits for', () => {
  assert.deepEqual(goesTo([build('b'), any('s', 'laptop')], [job('x')], one), {})
  assert.deepEqual(goesTo([build('b'), any('s', 'laptop')], [job('x', { machine: 'desk' })], one), {})
  assert.deepEqual(goesTo([any('s', 'laptop'), build('b')], [job('x')], one), { s: 'desk' })
  assert.deepEqual(goesTo([build('b'), any('s', 'laptop'), any('t')], [job('x')], roomy), { s: 'desk' })
  assert.deepEqual(goesTo([build('b'), any('s', 'laptop', ['laptop', 'desk', 'studio'])], [job('x')], one), { s: 'studio' })
})

test('only a job that any computer may take leaves such a place, and a chat that waits for its own computer keeps none', () => {
  assert.deepEqual(shown([build('b'), job('c', { machine: 'desk' })], [job('x')], one), ['b laptop 0'])
  assert.deepEqual(shown([build('b'), job('c', { machine: 'desk' }), job('d', { machine: 'desk' })], [job('x')], one), ['b laptop 0', 'd desk 0'])
  assert.deepEqual(goesTo([job('c'), any('s')], [job('x')], one), { s: 'desk' })
})

test('a kept place is told: the job behind counts the build as ahead, and the load names the place', () => {
  const queued = [build('b', 'desk', 'studio'), any('s')]
  const started = [job('x', { machine: 'studio' }), job('y')]
  assert.deepEqual(lineUp(queued, started, one).waits.get('s'), { machine: null, any: true, kept: true, ahead: 1 })
  assert.deepEqual(['laptop', 'desk', 'studio'].map(loadOf(queued, started, one)), [{ taken: 1, waiting: 0 }, { taken: 0, waiting: 0, kept: 1 }, { taken: 1, waiting: 1 }])
  assert.equal(lineUp([any('s')], [job('x'), job('y', { machine: 'desk' })], one).waits.get('s')?.kept, undefined)
})

test('after 5 seconds a computer that asks comes first, but only one that may take the job', () => {
  const given = { first: 'laptop', all: ['laptop', 'desk'] }
  assert.deepEqual([firstFor(given, 'desk', UNTAKEN_MS - 1).first, firstFor(given, 'desk', UNTAKEN_MS).first, firstFor(given, 'studio', UNTAKEN_MS).first], ['laptop', 'desk', 'laptop'])
})
