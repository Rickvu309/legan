import { HttpError, type AccountId, type Module, type Queryable } from '../../platform/index.ts'
import { identity } from '../identity/index.ts'
import { answer, byRef, card, holdBack, join, place, readPage, record, sent, type Answered, type EntryFile, type NewCard, type NewEntry } from './entries.ts'

export type { Answered, EntryFile, NewCard, NewEntry }

export type BotHandle = {
  record(tx: Queryable, accountId: AccountId, entry: NewEntry): Promise<string>
  join(tx: Queryable, accountId: AccountId, key: string, more: { text: string | null; files: EntryFile[]; refs: string[]; origin: 'own' | 'outside'; at: Date }): Promise<void>
  card(tx: Queryable, accountId: AccountId, card: NewCard): Promise<{ id: string; version: number }>
  place(tx: Queryable, accountId: AccountId, keys: readonly string[], itemId: string): Promise<void>
  sent(tx: Queryable, accountId: AccountId, key: string, ref: string): Promise<void>
  holdBack(tx: Queryable, accountId: AccountId, key: string, why: string): Promise<void>
  answer(tx: Queryable, accountId: AccountId, question: string, given: string, at: Date): Promise<Answered>
  byRef(tx: Queryable, accountId: AccountId, refs: readonly string[]): Promise<{ id: string; itemId: string | null } | null>
}

export const bot: Module<BotHandle> = {
  name: 'bot',
  migrations: new URL('./migrations/', import.meta.url),
  start(platform, use) {
    const signedIn = use(identity)
    return {
      record,
      join,
      card,
      place,
      sent,
      holdBack,
      answer,
      byRef,
      routes(app) {
        app.get('/bot/history', async ctx => {
          const page = await readPage(platform.db, await signedIn.requireAccount(ctx), ctx.req.query('before') ?? null)
          if (!page) throw new HttpError(400, 'invalid_cursor', 'That place in the conversation is not known.')
          return ctx.json(page)
        })
      },
    }
  },
}
