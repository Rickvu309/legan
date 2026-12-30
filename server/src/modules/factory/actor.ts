import { createHash } from 'node:crypto'
import type { Tx } from '../../platform/index.ts'
import type { Reader } from '../workspace/index.ts'

export type Actor = Reader & ({ agent?: never; still?: never } | { agent: { id: string; name: string }; still: (tx: Tx) => Promise<void> })

export function keyOf({ workspace, person, agent }: Actor, key: string): string {
  if (!agent) return key
  const parts = ['legan.factory.request', 1, workspace, person, agent.id, key]
  return `${key}@2:${createHash('sha256').update(JSON.stringify(parts)).digest('base64url')}`
}
