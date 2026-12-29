import { z } from 'zod'
import { HttpError, type AccountId, type FileId, type Platform } from '../../../platform/index.ts'
import type { BotHandle } from '../../bot/index.ts'
import type { FilesHandle } from '../../files/index.ts'
import type { Reader } from '../../workspace/index.ts'
import { storeInbound, type Stored } from '../store.ts'
import { appHeard, appOrigin, type AppPayload } from './adapter.ts'

const MOST_CHARS = 20_000
const MOST_FILES = 10

export const messageBody = z.object({
  id: z.string().regex(/^[\w-]{8,64}$/),
  text: z.string().max(MOST_CHARS),
  files: z.array(z.string().max(64)).max(MOST_FILES).default([]),
  seen: z.string().max(64).nullable().default(null),
  answer: z.object({ to: z.string().max(64), is: z.enum(['yes', 'no']) }).nullable().default(null),
}).refine(({ text, files }) => text.trim() || files.length, 'Write a message or attach a file.')

export async function receiveApp(platform: Platform, conversation: BotHandle, stored: Pick<FilesHandle, 'meta' | 'openIn'>, accountId: AccountId, said: z.infer<typeof messageBody>, readerOf: () => Promise<Reader>): Promise<Stored> {
  if (!conversation.isOn(accountId)) throw new HttpError(403, 'conversation_off', 'You can’t write to Legan here yet.')
  const text = said.text.trim()
  const files: AppPayload['files'] = []
  if (said.files.length) {
    const reader = await readerOf()
    const ids = said.files as FileId[]
    const open = await platform.db.tx(tx => stored.openIn(tx, reader, ids))
    const gone = new HttpError(404, 'file_not_found', 'One of the files is gone. Attach it again.')
    if (ids.some(id => !open.has(id))) throw gone
    for (const id of ids) {
      const meta = await stored.meta(reader.workspace, id)
      if (!meta) throw gone
      files.push({ fileId: meta.id, name: meta.name })
    }
  }
  const route = files.length ? 'work' : said.answer ? 'turn' : await conversation.route(accountId, text)
  const writtenAt = said.seen && (await conversation.shownAt(accountId, said.seen))
  const chat = route === 'command' || route === 'turn'
  const payload: AppPayload = { id: said.id, text, files }
  return platform.db.tx(async tx => {
    await conversation.lock(tx, accountId)
    const result = await storeInbound(
      tx, conversation,
      { channel: 'app', sourceId: `${accountId}:${said.id}`, rawFileKey: null, payload, receivedAt: platform.clock.now() },
      { status: chat ? 'processed' : 'accepted', reason: null, accountId, kind: files.length ? 'document' : route === 'command' ? 'command' : 'text', continuesItemId: null },
      { ...appHeard(payload), origin: appOrigin(payload) },
    )
    if (result.stored) await conversation.hear(tx, accountId, result.id, route, writtenAt || null, said.answer)
    return result
  })
}
