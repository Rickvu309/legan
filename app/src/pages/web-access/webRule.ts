import type { WebAnswer } from '../../../../shared/index.ts'

export type Carried = { id: string; outside?: unknown; agentWords?: unknown }

export const webStands = (web: WebAnswer | null | undefined, carried: readonly Carried[]): boolean =>
  !!web && carried.every(({ id, outside, agentWords }) => (typeof agentWords !== 'string' || agentWords < web.at) && (!outside || !web.covers || web.covers.includes(id)))
