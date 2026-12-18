import assert from 'node:assert/strict'

const WORK_FACTOR = 8
const WORK_LIMIT = WORK_FACTOR ** 1.5
const BATCH_MICROS = 20_000
const ROUNDS = 5

function cpuMicros(run: () => unknown, times: number, enough = Infinity): number {
  const before = process.threadCpuUsage()
  let spent = 0
  for (let i = 0; i < times && spent <= enough; i++) {
    run()
    const used = process.threadCpuUsage(before)
    spent = used.user + used.system
  }
  return spent
}

export function assertLinearWork(label: string, prepare: (size: number) => () => unknown, size: number): void {
  const small = prepare(size)
  const large = prepare(size * WORK_FACTOR)
  let times = 1
  while (cpuMicros(small, times) < BATCH_MICROS) times *= 2
  const least = { small: Infinity, large: Infinity }
  for (let round = 0; round < ROUNDS; round++) {
    least.small = Math.min(least.small, cpuMicros(small, times))
    least.large = Math.min(least.large, cpuMicros(large, times, WORK_FACTOR * WORK_LIMIT * least.small))
    if (least.large < WORK_LIMIT * least.small) return
    if (least.large > WORK_FACTOR * WORK_LIMIT * least.small) break
  }
  assert.fail(`${label}: ${WORK_FACTOR}x the input took ${least.large > WORK_FACTOR * WORK_LIMIT * least.small ? 'over ' : ''}${(least.large / least.small).toFixed(1)}x the CPU time, past the ${WORK_LIMIT.toFixed(1)}x that work growing in step with the input stays under`)
}
