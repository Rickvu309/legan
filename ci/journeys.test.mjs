import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GROUPS, LANE, runLane } from './journeys.mjs'
import { journeysOf, runnable } from './journeys-lane.mjs'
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

const SECONDS = {
  'acceptance-report': 42, 'acceptance-deck': 38, 'acceptance-stop': 60, 'acceptance-lost': 65,
  'factory-deliver': 57, 'factory-account': 80, 'factory-lost': 75, 'factory-plan': 92,
  'display-options': 74, 'documents': 54, 'pages-draw': 54,
  'factory-build': 72, 'hidden-pages': 43, 'move-keeps-work': 42, 'inbox': 37, 'factory-around': 50, 'move-open-tab': 24,
  'move-two-accounts': 29, 'move-split': 66, 'move-factory-text': 26, 'move-logout-asks': 66, 'unsent-files': 40, 'project-update': 22, 'move-and-back': 27, 'move-ready-and-back': 20, 'live-thread': 29, 'move-mail-and-links': 20,
  'fresh-workspace': 30, 'move-one-sign-in': 51, 'move-another-person': 20, 'acceptance-channels': 18, 'composer-files': 13, 'due-date': 10, 'view-filters': 6, 'sign-in': 12, 'move-office-opens': 43, 'move-office-old-tab': 15, 'move-office-and-back': 16, 'move-office-text-left': 14, 'move-office-old-text': 29, 'move-office-older-tab': 26,
  'bot-conversation': 14, 'bot-panel': 13,
}

test('the lane is 7 to 20 groups that hold each journey once, and no group takes longer than the longest journey alone', () => {
  const groups = Object.entries(GROUPS)
  const longest = Math.max(...Object.values(SECONDS))
  assert.ok(groups.length >= 7 && groups.length <= 20, `${groups.length} groups`)
  assert.equal(new Set(LANE).size, LANE.length)
  assert.deepEqual(Object.keys(SECONDS).sort(), [...LANE].sort(), 'give each journey in the lane its median CI time in SECONDS here')
  for (const [group, names] of groups) {
    assert.ok(!journeyNames().includes(group), `${group} is a journey name`)
    const total = names.reduce((sum, name) => sum + SECONDS[name], 0)
    assert.ok(total <= longest, `${group} takes ${total} s, longer than the longest journey alone`)
  }
  assert.deepEqual(journeysOf(['group-7', 'inbox']), [...GROUPS['group-7'], 'inbox'])
  assert.ok(runnable('group-1') && runnable('inbox') && !runnable('nope') && !runnable('constructor'))
})

test('a group runs its journeys on one stack and writes each journey name into its drive folder', async () => {
  const evidence = mkdtempSync(join(tmpdir(), 'legan-journeys-test-'))
  try {
    const { lines, io } = capture()
    const ran = []
    const code = await runLane({
      io,
      journeys: ['group-7'],
      up: async () => ({ run: 'v-fake01', evidence }),
      down: async () => {},
      driveSteps: async ([, , name], sink) => {
        ran.push(name)
        mkdirSync(join(evidence, `0${ran.length}-drive`))
        sink.out(name === 'project-update' ? 'FAIL saved\n     nothing saved' : 'ok   sign-in')
        return name === 'project-update' ? 1 : 0
      },
    })
    assert.equal(code, 1)
    assert.deepEqual(ran, GROUPS['group-7'])
    assert.deepEqual(ran.map((_, i) => readFileSync(join(evidence, `0${i + 1}-drive`, 'journey.txt'), 'utf8')), ran.map(name => `${name} ${name === 'project-update' ? 'failed' : 'passed'}\n`))
    assert.match(lines.join('\n'), /FAIL project-update in \d+ s[\s\S]*1 of 2 journeys failed: project-update/)
  } finally {
    rmSync(evidence, { recursive: true, force: true })
  }
})
