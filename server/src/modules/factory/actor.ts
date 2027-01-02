import { createHash } from 'node:crypto'
import { HttpError, ToolRefused, type RunId, type Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { Reader } from '../workspace/index.ts'

type Agent = { id: string; name: string }

export type Touched = { kind: string; id: string; before: number | null; after: number | null }

type Still = NonNullable<NonNullable<Parameters<RunsHandle['stop']>[2]>['still']>

export type About = NonNullable<Parameters<Still>[1]>

export type Caller = Reader & { agent: Agent }

type Done = (tx: Tx, touched: readonly Touched[] | null, isNew: boolean) => Promise<void>

export type Actor = Reader & (
  | { agent?: never; still?: Still; done?: Done }
  | { agent: Agent; still: Still; done?: Done }
)

export type AgentActor = Extract<Actor, { agent: Agent }>

export type BuildPlace = { order: string | null; project: string | null; repository: string; press?: string }

type MayBuild = (tx: Tx, build: BuildPlace) => Promise<void>

export type AgentBuilder = AgentActor & { mayBuild: MayBuild }

export type Builder = (AgentBuilder | (Exclude<Actor, AgentActor> & { mayBuild?: MayBuild })) & { askedBy?: RunId }

export type ActAs = <T>(who: Caller, order: string, work: (by: AgentBuilder | 'switched_off' | null) => Promise<T>) => Promise<T>

export const isRefusal = (error: unknown): boolean => error instanceof ToolRefused || (error instanceof HttpError && error.status < 500)

export async function allowedOf<T>({ mayBuild }: Pick<Builder, 'mayBuild'>, tx: Tx, all: readonly T[], placeOf: (one: T) => { order: string; project: string; repository: string | null | undefined }): Promise<T[]> {
  if (!mayBuild) return [...all]
  const allowed: T[] = []
  for (const one of all) {
    const { repository, ...place } = placeOf(one)
    try {
      if (repository) await mayBuild(tx, { ...place, repository })
      allowed.push(one)
    } catch (error) {
      if (!isRefusal(error)) throw error
    }
  }
  return allowed
}

export function keyOf({ workspace, person, agent }: Actor, key: string): string {
  if (!agent) return key
  const parts = ['legan.factory.request', 1, workspace, person, agent.id, key]
  return `${key}@2:${createHash('sha256').update(JSON.stringify(parts)).digest('base64url')}`
}
