import type { AgentRun, WorkDelivery, WorkOrder } from '../../../../../shared/index.ts'

export const deliveryState = ({ stage, latestDelivery }: Pick<WorkOrder, 'stage' | 'latestDelivery'>): string => JSON.stringify([stage, latestDelivery])

export const ENDED_BADLY: ReadonlySet<AgentRun['state']> = new Set(['failed', 'stopped', 'lost'])

export function checkState({ order, pullRequest }: Pick<WorkDelivery, 'order' | 'pullRequest'>, runs: readonly Pick<AgentRun, 'state' | 'work'>[] = []): string {
  const ended = runs.filter(({ state, work }) => work?.action === 'deliver' && work.order === order && ENDED_BADLY.has(state))
  return JSON.stringify([pullRequest?.seenAt, ended.length])
}

export function createAskIds(newId: () => string) {
  let asked: { state: unknown; id: string } | null = null
  return {
    idFor(state: unknown): string {
      if (asked?.state !== state) asked = { state, id: newId() }
      return asked!.id
    },
    answered(): void { asked = null },
  }
}
