import type { StageGroup } from '../kit/stages.ts'

export type Step = { key: string; words: string }

type Order = { key: string; group: StageGroup }

type Spec = { key: string; title: string; state: 'draft' | 'approved' | 'edited'; createdAt: string }

const OVER: ReadonlySet<StageGroup> = new Set(['Delivered', 'Canceled'])

const RANK: Record<Spec['state'], number> = { edited: 0, draft: 1, approved: 2 }

const waits = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function orderStep(orders: readonly Order[]): { open: string | null; words: string | null } {
  if (!orders.length) return { open: null, words: null }
  const count = (group: StageGroup) => orders.filter(order => order.group === group).length
  const [needs, working] = [count('Needs you'), count('Working')]
  const alone = orders.length === 1
  const state = needs ? alone ? 'needs you' : waits(needs, 'needs you', 'need you')
    : working ? alone ? 'under way' : waits(working, 'is under way', 'are under way')
      : count('Delivered') === orders.length ? alone ? 'delivered' : 'all delivered' : null
  return {
    open: orders.find(order => !OVER.has(order.group))?.key ?? null,
    words: [waits(orders.length, 'work order', 'work orders'), state].filter(Boolean).join(', '),
  }
}

export const leftStep = (left: readonly unknown[] | null): string | null => (left?.length ? `${waits(left.length, 'criterion is', 'criteria are')} in no work order` : null)

export function blueprintStep(blueprints: readonly Spec[]): Step | null {
  const [first] = blueprints.toSorted((a, b) => RANK[a.state] - RANK[b.state] || b.createdAt.localeCompare(a.createdAt))
  if (!first) return null
  const open = blueprints.filter(one => one.state !== 'approved').length
  if (blueprints.length > 1) return { key: first.key, words: `${blueprints.length} blueprints, ${open ? `${open} to approve` : 'all approved'}` }
  return { key: first.key, words: `${first.title || 'Its blueprint'}, ${{ draft: 'not approved yet', edited: 'edited since you approved it', approved: 'approved' }[first.state]}` }
}
