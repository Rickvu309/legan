import type { OrderFacts, OrderGroup } from './arrange.ts'
import { typeLabel } from './row.ts'

const RUNS_AS_FORMULA = /^\s*[=+\-@\t\r]/

const cell = (value: string): string => `"${(RUNS_AS_FORMULA.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`

const PRIORITY = { none: 'No priority', urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low' } as const

const HEAD = ['Number', 'Name', 'Stage', 'Priority', 'Assignee', 'Phase', 'Type', 'Blueprint', 'Labels', 'Pull request', 'Updated']

export function csvOf(groups: readonly OrderGroup[], { people, phases, labels }: OrderFacts): string {
  const lines = groups.flatMap(group => group.rows).map(row => [
    row.key, row.name, row.words, PRIORITY[row.priority],
    people.find(one => one.id === row.assignee)?.name ?? '', phases.find(one => one.id === row.phase)?.name ?? '', typeLabel(row.type),
    row.blueprint ? `${row.blueprint.key} ${row.blueprint.name}` : '', labels.filter(one => row.labels.includes(one.id)).map(one => one.name).join(', '), row.pull?.url ?? '', row.updated.slice(0, 10),
  ])
  return `\uFEFF${[HEAD, ...lines].map(line => line.map(cell).join(',')).join('\r\n')}\r\n`
}

export function saveCsv(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
