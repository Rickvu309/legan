import { createHash } from 'node:crypto'
import type { RunId, Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { Reader } from '../workspace/index.ts'

type Agent = { id: string; name: string }

export type Touched = { kind: string; id: string; before: number | null; after: number | null }

type Still = NonNullable<NonNullable<Parameters<RunsHandle['stop']>[2]>['still']>

export type About = NonNullable<Parameters<Still>[1]>

export type Caller = Reader & { agent: Agent }

export type Actor = Reader & (
  | { agent?: never; still?: never; done?: never }
  | { agent: Agent; still: Still; done?: (tx: Tx, touched: readonly Touched[] | null) => Promise<void> }
)

type AgentActor = Extract<Actor, { agent: Agent }>

export type BuildPlace = { order: string | null; project: string | null; repository: string }

type MayBuild = (tx: Tx, build: BuildPlace) => Promise<void>

export type AgentBuilder = AgentActor & { mayBuild: MayBuild }

export type Builder = (AgentBuilder | (Exclude<Actor, AgentActor> & { mayBuild?: MayBuild })) & { askedBy?: RunId }

export type ActAs = <T>(who: Caller, order: string, work: (by: AgentBuilder | null) => Promise<T>) => Promise<T>

export function keyOf({ workspace, person, agent }: Actor, key: string): string {
  if (!agent) return key
  const parts = ['legan.factory.request', 1, workspace, person, agent.id, key]
  return `${key}@2:${createHash('sha256').update(JSON.stringify(parts)).digest('base64url')}`
}
