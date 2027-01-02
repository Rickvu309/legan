import { can } from '../../platform/agents/agentList.ts'
import { gapAt, type Holds } from '../../platform/holders/holders.ts'

export type Unseen = 'agent' | 'runner' | 'elsewhere'

type Reported = { id: string; version: string | null; takesPictures?: boolean | undefined }

type At = { agents: readonly Reported[]; os: string | null; runnerVersion: string | null | undefined }

export function cannotSee(holds: Holds, agent: string, { agents, os, runnerVersion }: At, elsewhere: boolean): Unseen | null {
  if (elsewhere) return 'elsewhere'
  if (!can(agent, 'pictures') || !holds(agent)) return 'agent'
  const found = agents.find(one => one.id === agent)
  const gap = gapAt(agent, { os, runnerVersion: runnerVersion ?? null, version: found?.version ?? null })
  if (gap) return gap.needs === 'legan' ? 'runner' : 'agent'
  return found?.takesPictures ? null : 'runner'
}
