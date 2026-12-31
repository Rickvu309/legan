import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lineUp, loadOf, type Job } from './line.ts'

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
