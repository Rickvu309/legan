import { createHash } from 'node:crypto'

export const REPEAT_CAP = 50
export const REPEAT_RULE = `--repeat takes a whole number from 1 to ${REPEAT_CAP}: ${REPEAT_CAP} copies side by side is the cap. For more, run it again and add the tallies.`

export function repeatOf(text) {
  if (text === undefined) return 1
  if (!/^\d{1,3}$/.test(String(text))) return null
  const n = Number(text)
  return n >= 1 && n <= REPEAT_CAP ? n : null
}

export const copiesInput = n => JSON.stringify(Array.from({ length: n }, (_, at) => at + 1))

export function copiesOf(text) {
  let list
  try {
    list = JSON.parse(String(text ?? '').trim() || '[1]')
  } catch {
    return null
  }
  if (!Array.isArray(list) || !list.length || list.length > REPEAT_CAP) return null
  return list.every((copy, at) => copy === at + 1) ? list.length : null
}

export function repeatTask(task, label) {
  return `repeat-${task}-${createHash('sha256').update(label).digest('hex').slice(0, 6)}`
}

export const copyOf = name => Number(String(name).match(/\bcopy (\d+)$/)?.[1]) || null

const PASSED = ['success']
const FAILED = ['failure', 'timed_out']
const secondsOf = job => {
  const took = (Date.parse(job.completed_at) - Date.parse(job.started_at)) / 1000
  return Number.isFinite(took) && took >= 0 ? Math.round(took) : null
}

export function tallyOf(jobs, copies) {
  const byCopy = new Map((jobs ?? []).filter(job => copyOf(job.name)).map(job => [copyOf(job.name), job]))
  const tally = { copies, passed: [], failed: [], stopped: [], missing: [], seconds: [] }
  for (let copy = 1; copy <= copies; copy++) {
    const job = byCopy.get(copy)
    if (!job) tally.missing.push(copy)
    else if (PASSED.includes(job.conclusion)) tally.passed.push(copy)
    else if (FAILED.includes(job.conclusion)) tally.failed.push(copy)
    else tally.stopped.push(copy)
    const took = job && secondsOf(job)
    if (took !== null && took !== undefined) tally.seconds.push(took)
  }
  return tally
}

const listed = numbers => numbers.length === 1 ? `copy ${numbers[0]}` : `copies ${numbers.slice(0, -1).join(', ')} and ${numbers.at(-1)}`
const spoken = seconds => seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, '0')}s`

export function tallyLine(tally) {
  const parts = [`${tally.passed.length} of ${tally.copies} passed`]
  if (tally.failed.length) parts.push(`${listed(tally.failed)} failed`)
  if (tally.stopped.length) parts.push(`${listed(tally.stopped)} ${tally.stopped.length === 1 ? 'was' : 'were'} stopped before the end`)
  if (tally.missing.length) parts.push(`${listed(tally.missing)} never started`)
  const fast = Math.min(...tally.seconds)
  const slow = Math.max(...tally.seconds)
  const took = !tally.seconds.length ? '' : fast === slow ? `. Each copy took ${spoken(fast)}` : `. One copy took ${spoken(fast)} to ${spoken(slow)}`
  return `${parts.join('; ')}${took}.`
}

export function groupFailures(failures) {
  const groups = []
  for (const failure of failures) {
    const lines = failure.lines.filter(line => !line.startsWith('Whole log:'))
    const logs = failure.lines.filter(line => line.startsWith('Whole log:'))
    const key = lines.map(line => line.replace(/\s*\(\d+(\.\d+)?m?s\)/g, '')).join('\n')
    const group = groups.find(g => g.key === key)
    if (group) {
      group.names.push(failure.name)
      group.logs.push(...logs)
    } else groups.push({ key, names: [failure.name], lines, logs })
  }
  return groups.map(({ names, lines, logs }) => ({ name: names.join(', '), lines: [...lines, ...logs] }))
}
