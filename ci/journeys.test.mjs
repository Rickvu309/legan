import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { LANE, runLane } from './journeys.mjs'
import { journeyNames, journeysDir, readSteps } from './verify/core/steps.mjs'

const capture = () => {
  const lines = []
  return { lines, io: { out: l => lines.push(l), err: l => lines.push(l) } }
}

test('every journey runs in the lane, or is the start of one that does', () => {
  const steps = name => readSteps(join(journeysDir, `${name}.steps`))
  for (const name of journeyNames()) {
    const mine = steps(name)
    const covered = LANE.some(lane => steps(lane).slice(0, mine.length).join('\n') === mine.join('\n'))
    assert.ok(covered, `${name} is not in LANE in ci/journeys.mjs and no lane journey starts with its steps`)
  }
  assert.ok(LANE.includes('pages-draw'))
})

test('the lane gives each journey that moves its own stack, stops every stack even when a journey fails, and exits 1', async () => {
  const { lines, io } = capture()
  const downs = []
  const ups = []
  const ran = {}
  const moves = LANE.filter(name => name.startsWith('move-')).map(name => [name])
  assert.ok(moves.length)
  const code = await runLane({
    io,
    up: async ({ build, twoAddresses }) => {
      ups.push([build, twoAddresses])
      return { run: `v-fake0${ups.length}`, evidence: `/e/v-fake0${ups.length}` }
    },
    down: async run => downs.push(run),
    driveSteps: async ([run, , name], sink) => {
      (ran[run] ??= []).push(name)
      sink.out('ok   sign-in')
      if (name === 'pages-draw') sink.out('FAIL drawn\n     the main region is blank')
      return name === 'pages-draw' ? 1 : 0
    },
  })
  assert.equal(code, 1)
  assert.deepEqual(ups, [[true, false], ...moves.map(() => [false, true])])
  assert.deepEqual(downs, Object.keys(ran))
  assert.deepEqual(Object.values(ran).slice(1), moves)
  assert.match(lines.join('\n'), new RegExp(`the main region is blank\\n\\s*FAIL pages-draw in \\d+ s[\\s\\S]*1 of ${LANE.length} journeys failed: pages-draw`))
})

test('a stack that does not come up is a setup problem, and an unknown journey is refused', async () => {
  assert.equal(await runLane({ io: capture().io, up: async () => { throw new Error('no build') } }), 2)
  assert.equal(await runLane({ io: capture().io, journeys: ['nope'] }), 2)
})
