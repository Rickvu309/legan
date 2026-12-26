import type { Computer, Label, MachineRepository } from '../../../../../shared/index.ts'
import { byText } from '../kit/byText.ts'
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
  return labels.map(label => {
    const counts = WORDS.map(([kind, one, many]) => ({ n: records[kind].filter(record => record.project === project && !record.archivedAt && record.labels?.includes(label.id)).length, one, many })).filter(({ n }) => n > 0)
    return { label, total: counts.reduce((sum, { n }) => sum + n, 0), words: counts.map(({ n, one, many }) => counted(n, one, many)).join(', ') || 'Unused here' }
  }).toSorted((a, b) => b.total - a.total || byText(a.label.name, b.label.name))
}

type Place = { id: string; name: string }
export type RepositoryLine = { key: string; name: string; orders: number; places: Place[]; where: string; missing: boolean; problems: { computer: string; text: string }[] }
type Holder = Pick<Computer, 'id' | 'name'> & { repos?: MachineRepository[] | null | undefined }

export const checksOf = (repo: Pick<MachineRepository, 'checks'>): string => repo.checks.map(check => check.name).join(', ')

function whereText(held: readonly { name: string; repo: MachineRepository }[], reported: boolean): string {
  if (!held.length) return reported ? 'On none of your computers, so its work orders can’t build.' : 'No computer has reported it yet.'
  const first = checksOf(held[0]!.repo)
  if (held.every(({ repo }) => checksOf(repo) === first)) return `On ${held.map(({ name }) => name).join(', ')}. ${first ? `Checks: ${first}` : 'No checks yet, so a review shows none'}.`
  return held.map(({ name, repo }) => `On ${name}, ${repo.checks.length ? `checks: ${checksOf(repo)}` : 'no checks'}.`).join(' ')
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
  }).toSorted((a, b) => b.orders - a.orders || byText(a.name, b.name))
}
