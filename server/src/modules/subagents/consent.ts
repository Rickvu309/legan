import type { SubagentsWishKind } from '../../../../shared/index.ts'
import { HttpError, ToolRefused, type Platform, type Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { Asking } from './ask.ts'
import type { NamedFile } from './askFiles.ts'
import { once, toldBefore } from './calls.ts'
import { anotherText, fullText, NAME_IT, openedText, saidNoText, withdrawnText } from './consentText.ts'
import type { Holding } from './keys.ts'
import { NotNow, NotStarted } from './refused.ts'
import { requestAt } from './request.ts'
import { markedFiles, type WishFile } from './shownFiles.ts'
import { closed } from './tools.ts'
import { agreedChats, WishRefused, type SendWish, type Wishes } from './wishes.ts'
import type { Working } from './work.ts'

type Deps = { db: Platform['db']; runs: Pick<RunsHandle, 'chats' | 'get' | 'search'>; wishes: Pick<Wishes, 'open' | 'withdraw'>; asking: Pick<Asking, 'allowed' | 'check' | 'effective' | 'wasAsked'>; giving: Pick<Working, 'check'> }

const NOT_SENT = { reason: 'not_sent', text: 'That chat can’t take this now, so it wasn’t sent.' }

export const createSend = ({ asking, giving }: { asking: Pick<Asking, 'sendAgreed'>; giving: Pick<Working, 'sendAgreed'> }): SendWish => async (wish, inIts) => {
  try {
    await (wish.kind === 'work' ? giving : asking).sendAgreed(wish, inIts)
  } catch (error) {
    if (error instanceof NotNow) throw new WishRefused({ reason: 'not_now', text: 'That chat can’t answer now, because its computer or its AI isn’t ready. Try again in a moment.' }, { stays: true })
    if (error instanceof ToolRefused || error instanceof NotStarted || (error instanceof HttpError && error.status < 500)) throw new WishRefused(NOT_SENT)
    throw error
  }
}

export function createConsent({ db, runs, wishes, asking, giving }: Deps) {
  const { chats, search } = runs

  async function wanted(tx: Tx, held: Holding, asked: string, kind: SubagentsWishKind, message: string, review = false, files: readonly WishFile[] = []): Promise<string | null> {
    if (!held.starts) throw new ToolRefused(NAME_IT)
    const { workspace: accountId, person, session: main, runId: run } = held
    await asking.allowed(tx, held)
    const agent = (await runs.get(accountId, run, { tx }))?.agent
    if (!agent) throw closed()
    const { is } = await wishes.open(tx, { accountId, person, main, asked, kind, message, review, files, run, request: await requestAt(tx, chats, accountId, run), agent })
    const name = search.nameOf(asked)
    if (is === 'allowed') return null
    if (is === 'open') return openedText(name, kind)
    throw new ToolRefused(is === 'no' ? saidNoText(name) : is === 'full' ? fullText : anotherText(name))
  }

  async function goingWith(held: Holding, asked: string, kind: 'ask' | 'review', files: readonly NamedFile[]): Promise<WishFile[]> {
    const its = await asking.effective(held, asked, kind, files)
    return markedFiles(its.open.map(file => (files.includes(file) ? file : { ...file, kept: true as const })), its)
  }

  return {
    read: (tx: Tx, held: Holding, asked: string): Promise<string | null> => wanted(tx, held, asked, 'read', ''),

    async write(held: Holding, asked: string, wanting: 'ask' | 'review' | 'work', message: string, files: readonly NamedFile[] = []): Promise<string | null> {
      const kind = wanting === 'review' ? 'ask' : wanting
      const { workspace: accountId, session: main, runId: run } = held
      if (!held.starts) throw new ToolRefused(NAME_IT)
      if (wanting !== 'work' && await asking.wasAsked(held, asked, message, wanting, files)) return toldBefore(db, held)
      const going = wanting === 'work' ? [] : await goingWith(held, asked, wanting, files)
      if ((await agreedChats(db, chats, { accountId, main, run, kind, files: going })).has(asked)) return toldBefore(db, held)
      if (wanting !== 'work') await asking.check(held, asked, message, wanting, files)
      return db.tx(async tx => {
        await asking.allowed(tx, held)
        return once(tx, held, async () => {
          const repeated = wanting === 'work' ? await giving.check(tx, held, asked, message) : null
          return repeated ?? wanted(tx, held, asked, kind, message, wanting === 'review', going)
        })
      })
    },

    withdraw: (held: Holding, asked: string): Promise<string | null> => db.tx(async tx => {
      await asking.allowed(tx, held)
      return once(tx, held, async () => (await wishes.withdraw(tx, held.workspace, held.session, asked) ? withdrawnText(search.nameOf(asked)) : null))
    }),
  }
}

export type Consent = ReturnType<typeof createConsent>
