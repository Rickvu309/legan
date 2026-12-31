import type { RunId, Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { Builder } from './actor.ts'
import { notFound } from './store.ts'

export type AskedChat = { run: RunId; session: string }

export async function chatOf({ chats }: Pick<RunsHandle, 'chats'>, tx: Tx, by: Builder | undefined): Promise<AskedChat | null> {
  if (!by?.askedBy) return null
  const asker = await chats.asker(tx, by.workspace, by.askedBy)
  if (!asker) return null
  if (asker.person !== by.person) throw notFound()
  return { run: by.askedBy, session: by.askedBy }
}
