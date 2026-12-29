import { createHash } from 'node:crypto'
import { whole } from '../../platform/index.ts'
import { checkBatch } from './grammar.ts'
import type { Origin, Reader } from './index.ts'

export const PERSON_KEYS = '@1:'

type Target = { collection: string; id: string }

export function replayKey(writer: Reader | Exclude<Origin, 'browser'>, mutationId: string): { mutationId: string; key: string } {
  checkBatch('browser', [{ mutationId, collection: '', id: '', op: 'delete' }], new Map(), null)
  if (typeof writer === 'string' || writer.person === writer.workspace) return { mutationId, key: mutationId }
  const parts = ['legan.workspace.mutation', 1, writer.workspace, writer.person, mutationId]
  return { mutationId, key: `${PERSON_KEYS}${createHash('sha256').update(JSON.stringify(parts)).digest('base64url')}` }
}

const keptAs = (text: string, most: number): string => whole(whole(text).slice(0, most))

export function repeatOf(kept: Target & { changed: Target | null }, sent: Target): 'same target' | 'another target' {
  const isSame = kept.changed
    ? kept.changed.collection === sent.collection && kept.changed.id === sent.id
    : kept.collection === keptAs(sent.collection, 64) && kept.id === keptAs(sent.id, 128)
  return isSame ? 'same target' : 'another target'
}
