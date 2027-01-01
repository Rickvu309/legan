import assert from 'node:assert/strict'
import { test } from 'node:test'
import { changesOf, createHoldRules, type Build, type Hold, type Times } from './holdRules.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const OPUS = 'seven_day_opus'
const ACCOUNT = 'five_hour'
const MODELS = ['opus', 'sonnet', null] as const
const rules = createHoldRules((window, model) => window !== OPUS || model === 'opus')

type Job = Build & { state: 'queued' | 'running' | 'over' }

function random(seed: number) {
  let at = seed
  const next = () => {
    at = (at + 0x6d2b79f5) | 0
    let t = Math.imul(at ^ (at >>> 15), 1 | at)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
  return { below: (n: number) => Math.floor(next() * n), one: <T>(of: readonly T[]): T | undefined => of[Math.floor(next() * of.length)] }
}

const isFor = (hold: Hold, { model }: Build) => hold.window_name === null || model !== 'sonnet'

function simulate(seed: number) {
  const { below, one } = random(seed)
  const jobs: Job[] = Array.from({ length: 3 + below(4) }, (_, i) => ({ run: `run-${i}`, model: one(MODELS)!, state: 'queued' }))
  const said: string[] = [jobs.map(({ model }) => model).join(' ')]
  let holds: Hold[] = []
  const untold = new Map<string, 'room' | 'over'>()
  let now = 0
  let made = 0
  const at = () => new Date(now)
  const inState = (state: Job['state']) => jobs.filter(job => job.state === state)
  const world = () => ({ holds, queued: inState('queued').map(({ run, model }) => ({ run, model })), now: at() })
  const isDue = (hold: Hold) => !hold.freed && !!hold.start_at && hold.start_at <= at()
  const keepers = (build: Build) => holds.filter(hold => isFor(hold, build) && hold.freed !== build.run)
  const shown = (build: Build) => rules.keeperOf(holds, build, at())
  const why = () => `seed ${seed}: ${said.join(', ')}\n${JSON.stringify({ holds, jobs, now: at() }, null, 1)}`

  const to = (after: Hold[]) => {
    for (const hold of holds) {
      const next = after.find(({ id }) => id === hold.id)
      if (next && hold.freed && next.freed !== hold.freed) assert.notEqual(jobs.find(({ run }) => run === hold.freed)?.state, 'running', `a hold has one trial at a time, ${why()}`)
    }
    holds = after
    assert.equal(new Set(holds.map(hold => hold.window_name)).size, holds.length, `one hold for each window, ${why()}`)
    for (const build of inState('queued')) {
      const hold = shown(build)
      const keeping = keepers(build)
      assert.equal(!!hold, keeping.length > 0, why())
      if (!hold) continue
      assert.ok(keeping.includes(hold), `the hold that is shown keeps the build, ${why()}`)
      assert.ok(!isDue(hold), `the hold that is shown doesn’t wait for a time that is over, ${why()}`)
    }
    for (const { freed } of holds) {
      const trying = inState('queued').find(({ run }) => run === freed)
      assert.ok(!trying || keepers(trying).every(isDue), `the build that tries can start, ${why()}`)
    }
    const { opened, changed, ended } = changesOf(holds, rules.look(world()))
    assert.deepEqual([opened, changed, ended], [[], [], []], `a second look changes nothing, ${why()}`)
  }
  const start = (job: Job | undefined) => {
    if (!job || keepers(job).length) return
    for (const hold of holds) assert.ok(!isFor(hold, job) || hold.freed === job.run, why())
    job.state = 'running'
    said.push(`${job.run} starts`)
  }
  const ends = (job: Job | undefined, how: 'room' | 'over') => {
    if (!job) return
    job.state = 'over'
    said.push(`${job.run} ${how}`)
    to(rules[how](world(), job.run))
  }
  const endsUntold = (job: Job | undefined) => {
    if (!job) return
    job.state = 'over'
    untold.set(job.run, one(['room', 'over'] as const)!)
    said.push(`${job.run} ${untold.get(job.run)} untold`)
  }
  const limit = (window: string) => {
    const job = one(inState('running').filter(({ model }) => window === ACCOUNT || model !== 'sonnet'))
    if (!job) return
    job.state = 'over'
    const resets = one([HOUR, 3 * HOUR, 20 * HOUR, null])!
    const times: Times = resets === null ? { resets_at: null, start_at: null } : { resets_at: new Date(now + resets), start_at: resets > 6 * HOUR ? null : new Date(now + resets + 2 * MINUTE) }
    said.push(`${job.run} ${window} ${resets}`)
    to(rules.limit(world(), { run: job.run, window: rules.windowOf(window), times, newId: `hold-${++made}` }))
  }
  const pass = (ms: number) => {
    now += ms
    said.push(`+${ms / MINUTE}m`)
    for (const freed of new Set(holds.map(hold => hold.freed))) if (freed && untold.has(freed)) to(rules[untold.get(freed)!](world(), freed))
    to(rules.look(world()))
    assert.ok(holds.every(({ freed }) => !freed || jobs.find(({ run }) => run === freed)?.state !== 'over'), `no hold keeps a build that is gone as its trial, ${why()}`)
  }
  const goOn = () => {
    const hold = inState('queued').map(shown).find(found => found && !found.freed && !found.start_at)
    if (!hold) return
    said.push(`go on ${hold.id}`)
    to(rules.goOn(world(), hold.id))
  }
  const events = [
    () => start(one(inState('queued'))),
    () => start(one(inState('queued'))),
    () => limit(ACCOUNT),
    () => limit(OPUS),
    () => ends(one(inState('running')), 'room'),
    () => ends(one(inState('running')), 'over'),
    () => ends(one(inState('queued')), 'over'),
    () => pass(one([30 * MINUTE, HOUR, 4 * HOUR])!),
    () => endsUntold(one(jobs.filter(job => job.state !== 'over'))),
    goOn,
  ]
  for (let i = 0; i < 25; i++) one(events)!()
  const how = one(['room', 'over'] as const)!
  for (let round = 0; round < 4 * jobs.length && jobs.some(({ state }) => state !== 'over'); round++) {
    pass(7 * HOUR)
    goOn()
    inState('queued').forEach(start)
    for (const job of inState('running')) ends(job, how)
  }
  assert.ok(jobs.every(({ state }) => state === 'over'), `no build waits for ever, ${why()}`)
  return made
}

test('in any order of limits, ends, time and Go on, each hold tries one build at a time, says what really keeps a build, and no build waits for ever', () => {
  let both = 0
  for (let seed = 1; seed <= 3000; seed++) if (simulate(seed) > 1) both++
  assert.ok(both > 300, `enough of them have more than one hold: ${both}`)
})

const hold = (id: string, more: Partial<Hold>): Hold => ({ id, window_name: null, resets_at: null, start_at: null, freed: null, ...more })
const now = new Date(10 * HOUR)
const past = { resets_at: new Date(HOUR), start_at: new Date(HOUR + 2 * MINUTE) }
const [a, b, c] = ['a', 'b', 'c'].map(run => ({ run, model: 'opus' })) as [Build, Build, Build]

test('a hold of the account whose time is over, while every build waits for Go on at the limit of its model, changes nothing and is not shown', () => {
  const holds = [hold('account', past), hold('opus', { window_name: OPUS, resets_at: new Date(90 * HOUR) })]
  const after = rules.look({ holds, queued: [a, b], now })
  assert.deepEqual(changesOf(holds, after), { opened: [], changed: [], ended: [] })
  assert.equal(rules.keeperOf(after, a, now)?.id, 'opus')
  const joined = rules.look({ holds, queued: [a, b, { run: 'sonnet', model: 'sonnet' }], now })
  assert.equal(joined[0]?.freed, 'sonnet', 'a build on another model that joins tries for the account')
  assert.deepEqual(rules.goOn({ holds, queued: [a, b], now }, 'opus').map(({ id, freed }) => [id, freed]), [['account', 'a']])
})

test('a build that tries for two holds and ends without an answer leaves both, and the same next one tries for both', () => {
  const holds = [hold('account', { ...past, freed: 'a' }), hold('opus', { ...past, window_name: OPUS, freed: 'a' })]
  assert.deepEqual(rules.over({ holds, queued: [b, c], now }, 'a').map(({ id, freed }) => [id, freed]), [['account', 'b'], ['opus', 'b']])
})

const tries = (queued: Build[], window: string | null) => rules.look({ holds: [hold('one', { ...past, window_name: window })], queued, now })[0]?.freed

test('a limit of one model tries a build on that model first, and one without a model only when there is no other', () => {
  const nameless: Build = { run: 'nameless', model: null }
  assert.deepEqual([tries([nameless, a], OPUS), tries([nameless], OPUS), tries([nameless, a], null)], ['a', 'nameless', 'nameless'])
})
