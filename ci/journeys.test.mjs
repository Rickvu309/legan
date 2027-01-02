import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GROUPS, LANE, runLane } from './journeys.mjs'
import { groupsFor, journeysOf, runnable } from './journeys-lane.mjs'
import { changes } from './changes.mjs'
import { createDriver } from './verify/core/driver.mjs'
import { LOCAL_ONLY, parseStep, journeyNames, journeysDir, readSteps } from './verify/core/steps.mjs'

const capture = () => {
  const lines = []
  return { lines, io: { out: l => lines.push(l), err: l => lines.push(l) } }
}

test('the local server can start with Grok Build open or closed on the same stack', () => {
  const starts = readSteps(join(journeysDir, 'stored-copy.steps')).filter(line => line.startsWith('server-up')).map(parseStep)
  assert.deepEqual(starts.map(step => step.grokBuild), ['on', 'off', 'on', 'off', 'on'])
  assert.ok(starts.every(step => LOCAL_ONLY.includes(step.verb)))
  assert.ok(LOCAL_ONLY.includes(parseStep('connect-grok-computer').verb))
  assert.throws(() => parseStep('server-up grok other'), /grok on or grok off/)
})

test('the stored copy keeps the same workspace number across starts', async () => {
  let seq = 7
  const page = { peek: async (site, expression, use) => use(async () => JSON.stringify(['legan-sync', 'snapshots', [{ seq: 7 }, { seq, records: [] }]])) }
  const driver = createDriver({ page })
  const steps = readSteps(join(journeysDir, 'stored-copy.steps')).filter(line => line.startsWith('copy-number')).map(parseStep)
  assert.deepEqual(steps.map(step => step.action), ['keep', 'same', 'same', 'same', 'same'])
  await assert.rejects(driver.run(steps[1]), /copy-number keep/)
  for (const step of steps) assert.equal((await driver.run(step)).seq, 7)
  seq++
  await assert.rejects(driver.run(steps[3]), /from 7 to 8/)
  seq = null
  await assert.rejects(driver.run(steps[1]), /positive number/)
})

test('an unchanged start needs a single 304 answer for the workspace snapshot', async () => {
  const log = { snapshots: [304] }
  const driver = createDriver({ page: { log } })
  const step = parseStep('snapshot-unchanged')
  assert.ok(LOCAL_ONLY.includes(step.verb))
  assert.ok(await driver.run(step))
  for (const statuses of [[200], [304, 200], [200, 304]]) {
    log.snapshots = statuses
    await assert.rejects(driver.run(step), /expected one snapshot response with status 304/)
  }
})

test('every journey runs in the lane, or is the start of one that does', () => {
  const steps = name => readSteps(join(journeysDir, `${name}.steps`))
  for (const name of journeyNames()) {
    const mine = steps(name)
    const covered = LANE.some(lane => steps(lane).slice(0, mine.length).join('\n') === mine.join('\n'))
    assert.ok(covered, `${name} is not in LANE in ci/journeys.mjs and no lane journey starts with its steps`)
  }
  assert.ok(LANE.includes('pages-draw'))
})

test('the lane isolates pull requests, moves, invitations and sub-agents, and stops every stack even on failure', async () => {
  const { lines, io } = capture()
  const downs = []
  const ups = []
  const ran = {}
  const pulls = ['factory-deliver', 'factory-build']
  const chats = ['subagents', 'chats-ask-each-other', 'chats-review', 'subagents-meanwhile']
  const isolated = LANE.filter(name => name.startsWith('move-') || name.startsWith('outside-') || ['stored-copy', 'invitations', 'factory-member', 'share-a-computer', 'messages-now', 'office-closed', ...pulls, ...chats].includes(name)).map(name => [name])
  assert.ok(LANE.includes('stored-copy') && LANE.includes('invitations') && LANE.includes('subagents'))
  const code = await runLane({
    io,
    up: async ({ build, twoAddresses, invitations, switches = [] }) => {
      ups.push([build, twoAddresses, invitations, ...switches])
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
  assert.deepEqual(ups, [[true, false, false], ...isolated.map(([name]) => {
    if (name.startsWith('outside-')) return [false, false, false, 'mcp']
    if (name === 'messages-now' || name === 'office-closed') return [false, false, false, name]
    if (pulls.includes(name)) return [false, false, false]
    if (chats.includes(name)) return [false, false, false, 'subagents', ...(name === 'subagents-meanwhile' ? [] : ['grok']), 'messages-now']
    if (name === 'factory-member') return [false, false, true]
    if (name === 'share-a-computer') return [false, false, true, 'addresses']
    return [false, true, name === 'invitations']
  })])
  assert.deepEqual(downs, Object.keys(ran))
  assert.deepEqual(Object.values(ran).slice(1), isolated)
  assert.match(lines.join('\n'), new RegExp(`the main region is blank\\n\\s*FAIL pages-draw in \\d+ s[\\s\\S]*1 of ${LANE.length} journeys failed: pages-draw`))
})

test('a journey runs without one switch of its stack, and keeps its other steps', async () => {
  const { io } = capture()
  const [ups, driven] = [[], []]
  const code = await runLane({
    io, journeys: ['chats-review'], without: 'messages-now',
    up: async ({ switches }) => {
      ups.push(switches)
      return { run: 'v-fake01', evidence: '/e/v-fake01' }
    },
    down: async () => {},
    driveSteps: async args => {
      driven.push(args)
      return 0
    },
  })
  assert.equal(code, 0)
  assert.deepEqual(ups, [['subagents', 'grok']])
  assert.deepEqual(driven, [['v-fake01', ...readSteps(join(journeysDir, 'chats-review.steps')).filter(line => line !== 'messages-now-on')]])
})

test('a stack that does not come up is a setup problem, and an unknown journey is refused', async () => {
  const { lines, io } = capture()
  assert.equal(await runLane({ io, journeys: ['move-split'], up: async () => { throw new Error('no build') } }), 2)
  assert.match(lines.join('\n'), /^no stack for move-split after \d+ s: no build$/)
  assert.equal(await runLane({ io: capture().io, journeys: ['nope'] }), 2)
})

const SECONDS = {
  'outside-agent': 20, 'outside-failed': 14, 'outside-race': 11, 'outside-level': 11, 'outside-scope': 13, 'outside-repeat': 22,
  'outside-project': 8, 'outside-repository': 7, 'outside-restart': 12, 'outside-line': 70, 'outside-offline': 72,
  'acceptance': 148, 'factory-deliver': 140, 'factory-plan': 80, 'display-options': 69, 'documents': 56, 'pages-draw': 51,
  'factory-build': 63, 'hidden-pages': 41, 'move-keeps-work': 39, 'inbox': 38, 'factory-around': 37, 'move-open-tab': 32,
  'move-two-accounts': 27, 'move-split': 77, 'move-factory-text': 30, 'move-logout-asks': 43, 'unsent-files': 40, 'project-update': 25, 'move-and-back': 25, 'move-ready-and-back': 30, 'live-thread': 27, 'move-mail-and-links': 22,
  'fresh-workspace': 20, 'move-one-sign-in': 47, 'move-another-person': 16, 'acceptance-channels': 20, 'composer-files': 18, 'due-date': 14, 'view-filters': 11, 'sign-in': 6, 'move-office-opens': 44, 'move-office-old-tab': 17, 'move-office-and-back': 25, 'move-office-text-left': 27, 'move-office-old-text': 30, 'move-office-older-tab': 21,
  'stored-copy': 90, 'bot-conversation': 16, 'bot-panel': 9, 'invitations': 65, 'build-on-another-computer': 75, 'subagents': 90, 'chats-ask-each-other': 77, 'messages-wait': 17, 'messages-now': 25, 'chats-review': 61, 'subagents-meanwhile': 65, 'factory-member': 62, 'share-a-computer': 80, 'office-closed': 17,
}

test('the lane is 7 to 19 groups that hold each journey once, and no group takes longer than the acceptance journey alone', () => {
  const groups = Object.entries(GROUPS)
  assert.ok(groups.length >= 7 && groups.length <= 19, `${groups.length} groups`)
  assert.equal(new Set(LANE).size, LANE.length)
  assert.deepEqual(Object.keys(SECONDS).sort(), [...LANE].sort(), 'give each journey in the lane its median CI time in SECONDS here')
  for (const [group, names] of groups) {
    assert.ok(!journeyNames().includes(group), `${group} is a journey name`)
    const total = names.reduce((sum, name) => sum + SECONDS[name], 0)
    assert.ok(total <= SECONDS.acceptance, `${group} takes ${total} s, longer than acceptance alone`)
  }
  assert.deepEqual(journeysOf(['group-2', 'inbox']), [...GROUPS['group-2'], 'inbox'])
  assert.ok(runnable('group-1') && runnable('inbox') && !runnable('nope') && !runnable('constructor'))
})

test('a steps file runs only the groups whose journeys start with those steps', () => {
  const reaches = path => changes([path]).lanes.includes('journeys')
  const groups = paths => groupsFor(paths, reaches)
  const all = Object.keys(GROUPS)
  assert.deepEqual(groups(['ci/verify/journeys/inbox.steps']), ['group-6'])
  assert.deepEqual(groups(['ci/verify/journeys/sign-in.steps']), ['group-2'])
  assert.deepEqual(groups(['ci/verify/journeys/acceptance.steps']), ['group-1'])
  assert.deepEqual(groups(['ci/verify/journeys/connect-computer.steps']), ['group-4'])
  assert.deepEqual(groups(['ci/verify/journeys/start-work.steps']), ['group-4'])
  assert.deepEqual(groups(['ci/verify/journeys/inbox.steps', 'ci/verify/journeys/sign-in.steps']), ['group-2', 'group-6'])
  assert.deepEqual(groups(['ci/verify/journeys/inbox.steps', 'docs/README.md']), ['group-6'])
  assert.deepEqual(groups(['ci/verify/journeys/inbox.steps', 'app/src/pages/org/Views.tsx']), all)
  assert.deepEqual(groups(['ci/verify/journeys/inbox.steps', 'server/src/main.ts']), all)
  assert.deepEqual(groups(['ci/verify/journeys/inbox.steps', 'ci/verify/core/steps.mjs']), all)
  assert.deepEqual(groups(['ci/journeys-lane.mjs']), all)
  assert.deepEqual(groups(['server/src/main.ts']), all)
  assert.deepEqual(groups(null), all)
  assert.deepEqual(groups(['ci/verify/journeys/no-such.steps']), all)
  for (const name of LANE) assert.deepEqual(groups([`ci/verify/journeys/${name}.steps`]), [Object.keys(GROUPS).find(group => GROUPS[group].includes(name))], name)
})

test('a group runs its journeys on one stack and writes each journey name into its drive folder', async () => {
  const evidence = mkdtempSync(join(tmpdir(), 'legan-journeys-test-'))
  try {
    const { lines, io } = capture()
    const ran = []
    const code = await runLane({
      io,
      journeys: ['group-3'],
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
    assert.deepEqual(ran, GROUPS['group-3'])
    assert.deepEqual(ran.map((_, i) => readFileSync(join(evidence, `0${i + 1}-drive`, 'journey.txt'), 'utf8')), ran.map(name => `${name} ${name === 'project-update' ? 'failed' : 'passed'}\n`))
    assert.match(lines.join('\n'), /FAIL project-update in \d+ s[\s\S]*1 of 3 journeys failed: project-update/)
  } finally {
    rmSync(evidence, { recursive: true, force: true })
  }
})
