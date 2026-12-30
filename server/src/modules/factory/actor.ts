import { createHash } from 'node:crypto'
import type { Tx } from '../../platform/index.ts'
import type { Reader } from '../workspace/index.ts'

type Agent = { id: string; name: string }

export type Touched = { kind: string; id: string; before: number | null; after: number | null }

export type Caller = Reader & { agent?: Agent }

export type Actor = Reader & (
  | { agent?: never; still?: never; done?: never }
  | { agent: Agent; still: (tx: Tx) => Promise<void>; done?: (tx: Tx, touched: readonly Touched[] | null) => Promise<void> }
)

export function keyOf({ workspace, person, agent }: Actor, key: string): string {
  if (!agent) return key
  const parts = ['legan.factory.request', 1, workspace, person, agent.id, key]
  return `${key}@2:${createHash('sha256').update(JSON.stringify(parts)).digest('base64url')}`
}
