import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PARTIAL_IDLE_MS } from './partials.ts'
import { dailyCount } from './unrecorded.ts'

const line = (usedPercent: number) => ['files.volume_used', { usedPercent }]

test('the hourly file check warns once a day and again at 85 percent', async () => {
  const warnings: unknown[] = []
  let now = 0
  let used = 0
  let reads = 0
  const read = async () => {
    reads++
    if (used < 0) throw new Error('no reading')
    return { blocks: 1000, bfree: 1000 - used }
  }
  const platform = {
    config: { filesDir: '/dev/null/files' },
    clock: { now: () => new Date(now) },
    shutdown: new AbortController().signal,
    log: { info() {}, warn: (...args: unknown[]) => warnings.push(args) },
  } as unknown as Parameters<typeof dailyCount>[0]
  const tick = dailyCount(platform, read)
  const check = async (tenths: number) => {
    used = tenths
    now += PARTIAL_IDLE_MS
    await tick()
  }
  await check(699)
  await check(700)
  await check(-1)
  await check(849)
  await check(850)
  await check(840)
  await check(860)
  for (let i = 0; i < 18; i++) await check(900)
  assert.deepEqual(warnings, [line(70), line(85)])
  for (let i = 0; i < 3; i++) await check(900)
  assert.deepEqual(warnings, [line(70), line(85)])
  await check(910)
  await check(600)
  await check(710)
  assert.deepEqual(warnings, [line(70), line(85), line(91), line(71)])
  assert.equal(reads, 31)
  await dailyCount({ ...platform, config: { ...platform.config, s3: {} as NonNullable<typeof platform.config.s3> } }, read)()
  assert.equal(reads, 31)
})
