import type { Block, Blueprint, Criterion, TestCase, TestResult, TestRun, WorkDelivery, WorkOrder } from '../../../../shared/index.ts'

type Facts = {
  result: Pick<TestResult, 'note' | 'step' | 'files' | 'tested'>
  testCase: Pick<TestCase, 'key' | 'criterion'>
  run: Pick<TestRun, 'key' | 'title'>
  criteria: readonly Criterion[]
}

export type Fix = { title: string; body: Block[]; criteria: Criterion[] }

const MAX_TITLE = 300
const MAX_CRITERION = 2000

const cut = (text: string, max: number): string => {
  const letters = Array.from(text.trim())
  return letters.length > max ? `${letters.slice(0, max - 1).join('')}…` : letters.join('')
}

const lines = (text: string): string[] => text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)

export const comesToNothing = ({ stage, archivedAt }: Pick<WorkOrder, 'stage' | 'archivedAt'>): boolean => stage === 'canceled' || stage === 'closed' || (!!archivedAt && stage !== 'delivered')

export const blueprintsFor = <B extends Pick<Blueprint, 'approved' | 'archivedAt'>>(requirement: string, blueprints: readonly B[]): B[] =>
  blueprints.filter(one => !one.archivedAt && !!one.approved?.requirements.some(pin => pin.id === requirement))

type Built = Pick<WorkOrder, 'id' | 'stage' | 'latestDelivery' | 'pins'>

export function unmergedFor(requirement: string, orders: readonly Built[], deliveries: readonly Pick<WorkDelivery, 'id' | 'pullRequest'>[]): string[] {
  const open = new Set(deliveries.filter(one => one.pullRequest?.state === 'open').map(one => one.id))
  return orders
    .filter(one => one.stage === 'delivered' && !!one.latestDelivery && open.has(one.latestDelivery) && !!one.pins?.requirements.some(pin => pin.id === requirement))
    .map(one => one.id)
}

export function fixOf({ result, testCase, run, criteria }: Facts): Fix {
  const { note, step, files, tested } = result
  const failedAt = tested.steps.findIndex(one => one.id === step)
  const failed = tested.steps[failedAt]
  const said = lines(note)
  const words: (Omit<Extract<Block, { type: 'p' | 'h' | 'li' | 'ol' }>, 'id' | 'text'> & { text: string })[] = [
    { type: 'p', text: `${testCase.key} failed in ${run.key} ${run.title.trim()}${failed ? ` at step ${failedAt + 1}` : ''}.` },
    ...said.map(text => ({ type: 'p' as const, text })),
    ...(tested.preconditions.trim() ? [{ type: 'h' as const, text: 'Before you start' }, ...lines(tested.preconditions).map(text => ({ type: 'p' as const, text }))] : []),
    ...(tested.steps.length ? [{ type: 'h' as const, text: 'Steps' }] : []),
    ...tested.steps.map((one, i) => ({ type: 'ol' as const, text: [cut(one.action, MAX_CRITERION), one.expected.trim() && `Expected: ${one.expected.trim()}`, i === failedAt && 'It failed here.'].filter(Boolean).join(' ') })),
    ...(files.length ? [{ type: 'h' as const, text: 'Evidence' }, ...files.map(file => ({ type: 'li' as const, text: file.name }))] : []),
  ]
  const criterion = criteria.find(one => one.id === testCase.criterion)?.text
  const expected = (failed ?? tested.steps.findLast(one => one.expected.trim()))?.expected
  const met = [criterion, tested.also, expected].map(text => cut(text ?? '', MAX_CRITERION)).filter(Boolean)
  return {
    title: cut(`Fix: ${tested.title}`, MAX_TITLE),
    body: words.map((one, i) => ({ ...one, id: `b${i + 1}` })),
    criteria: [...new Set(met.length ? met : [cut(tested.title, MAX_CRITERION)])].map((text, i) => ({ id: `c${i + 1}`, text })),
  }
}
