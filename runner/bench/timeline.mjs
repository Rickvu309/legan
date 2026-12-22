import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const FIXTURE_CWD = '/home/user/.legan/tasks/task-fixture'
export const TIMELINES = join(import.meta.dirname, 'timelines')

export const timelinePath = (name, dir = TIMELINES) => join(dir, `${name}.timeline`)

export function writeTimeline(file, header, lines) {
  writeFileSync(file, [JSON.stringify(header), ...lines.map(l => `${l.t}\t${l.line}`)].join('\n') + '\n')
}

export function readTimeline(file) {
  const [head, ...rest] = readFileSync(file, 'utf8').split('\n').filter(Boolean)
  const lines = rest.map(row => {
    const tab = row.indexOf('\t')
    return { t: Number(row.slice(0, tab)), line: row.slice(tab + 1) }
  })
  return { ...JSON.parse(head), lines }
}

export const inCwd = (line, cwd) => line.split(FIXTURE_CWD).join(JSON.stringify(cwd).slice(1, -1))
