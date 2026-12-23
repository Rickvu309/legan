import type { Computer, Label, MachineRepository } from '../../../../../shared/index.ts'
import { repositoryName } from '../kit/repository.ts'

type Labeled = { labels?: readonly string[] | undefined; project: string; archivedAt?: string | null }
export type LabeledRecords = { orders: readonly Labeled[]; tests: readonly Labeled[]; feedback: readonly Labeled[]; themes: readonly Labeled[] }
export type LabelUse = { label: Label; total: number; words: string }

const counted = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

const WORDS: [keyof LabeledRecords, string, string][] = [
  ['orders', 'work order', 'work orders'],
  ['tests', 'test case', 'test cases'],
  ['feedback', 'feedback item', 'feedback items'],
  ['themes', 'theme', 'themes'],
]

export function labelUses(labels: readonly Label[], records: LabeledRecords, project: string): LabelUse[] {
  return labels.flatMap(label => {
    const counts = WORDS.map(([kind, one, many]) => ({ n: records[kind].filter(record => record.project === project && !record.archivedAt && record.labels?.includes(label.id)).length, one, many })).filter(({ n }) => n > 0)
    if (!counts.length) return []
    return [{ label, total: counts.reduce((sum, { n }) => sum + n, 0), words: counts.map(({ n, one, many }) => counted(n, one, many)).join(', ') }]
  }).toSorted((a, b) => b.total - a.total || a.label.name.localeCompare(b.label.name))
}

type Place = { id: string; name: string }
export type RepositoryLine = { key: string; name: string; orders: number; places: Place[]; where: string; missing: boolean; problems: { computer: string; text: string }[] }
type Holder = Pick<Computer, 'id' | 'name'> & { repos?: MachineRepository[] | null | undefined }

const namesOf = (repo: MachineRepository): string => repo.checks.map(check => check.name).join(', ')

function whereText(held: readonly { name: string; repo: MachineRepository }[], reported: boolean): string {
  if (!held.length) return reported ? 'On none of your computers, so its work orders can’t build.' : 'No computer has reported it yet.'
  const first = namesOf(held[0]!.repo)
  if (held.every(({ repo }) => namesOf(repo) === first)) return `On ${held.map(({ name }) => name).join(', ')}. ${first ? `Checks: ${first}` : 'No checks yet, so a review shows none'}.`
  return held.map(({ name, repo }) => `On ${name}, ${repo.checks.length ? `checks: ${namesOf(repo)}` : 'no checks'}.`).join(' ')
}

export function repositoryLines(computers: readonly Holder[], orders: readonly { repository: string | null; project: string; archivedAt?: string | null }[], project: string): RepositoryLine[] {
  const here = orders.filter(order => order.project === project && !order.archivedAt)
  const keys = new Set([...here.flatMap(order => order.repository ?? []), ...computers.flatMap(one => (one.repos ?? []).map(repo => repo.key))])
  const reported = !computers.length || computers.some(one => one.repos)
  return [...keys].map(key => {
    const held = computers.flatMap(({ id, name, repos }) => (repos ?? []).filter(repo => repo.key === key).map(repo => ({ id, name, repo })))
    return {
      key,
      name: repositoryName(key),
      orders: here.filter(order => order.repository === key).length,
      places: held.map(({ id, name }) => ({ id, name })),
      where: whereText(held, reported),
      missing: reported && !held.length,
      problems: held.flatMap(({ name, repo }) => repo.problem ? [{ computer: name, text: repo.problem }] : []),
    }
  }).toSorted((a, b) => b.orders - a.orders || a.name.localeCompare(b.name))
}

export type ComputerState = { tone: 'review' | 'pending' | 'neutral'; label: string; note: string }

export function computerState(computer: Pick<Computer, 'status'> & Partial<Pick<Computer, 'pausedAt' | 'repos' | 'commands' | 'lastSeenAt'>> & { os: string | null }): ComputerState {
  const os = computer.os ?? ''
  const say = (text: string): string => os ? `${os}. ${text}` : text
  if (computer.status !== 'online') return { tone: 'neutral', label: 'Offline', note: say('Builds again once it’s online.') }
  if (computer.pausedAt) return { tone: 'neutral', label: 'Paused', note: say('Takes no new work.') }
  if (/^windows/i.test(os)) return { tone: 'neutral', label: 'Can’t build', note: say('Work orders can’t build on Windows yet.') }
  if (computer.repos === null) return { tone: 'pending', label: 'Needs an update', note: say('Update Legan there before it can build.') }
  if (computer.commands === false) return { tone: 'pending', label: 'Can’t run commands', note: say('Checks are reported as not run.') }
  return { tone: 'review', label: 'Online', note: os }
}
