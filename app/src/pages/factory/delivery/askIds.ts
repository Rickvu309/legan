import type { WorkOrder } from '../../../../../shared/index.ts'

export const deliveryState = ({ stage, latestDelivery }: Pick<WorkOrder, 'stage' | 'latestDelivery'>): string => JSON.stringify([stage, latestDelivery])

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
