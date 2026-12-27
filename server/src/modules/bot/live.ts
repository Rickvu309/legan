import type { Context } from 'hono'
import { streamSSE } from 'hono/streaming'
import type { BotAnswering, BotChange, BotNews } from '../../../../shared/index.ts'
import type { AccountId, Env, Platform } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Shown } from './documentIds.ts'
import { readEntries, shownEntries } from './entries.ts'

const CHANNEL = 'bot_entries'
const PING_MS = 15_000

type Hear = (what: string[] | 'all' | 'turn') => void

export function createLive({ db, log, shutdown }: Pick<Platform, 'db' | 'log' | 'shutdown'>, { requireAccount, connection }: Pick<IdentityHandle, 'requireAccount' | 'connection'>, answering: (accountId: AccountId) => Promise<BotAnswering | null>, shown: Shown) {
  const pages = new Map<string, Set<Hear>>()
  let listening: Promise<unknown> | null = null

  function heard(payload: string | null): void {
    if (payload === null) {
      for (const page of pages.values()) for (const hear of page) hear('all')
      return
    }
    const [accountId = '', ids = '*'] = payload.split(' ')
    for (const hear of pages.get(accountId) ?? []) hear(ids === '*' ? 'all' : ids === 'turn' ? 'turn' : ids.split(','))
  }

  async function follow(accountId: AccountId, hear: Hear): Promise<() => void> {
    listening ??= db.listen(CHANNEL, heard).catch((error: unknown) => {
      listening = null
      throw error
    })
    await listening
    const page = pages.get(accountId) ?? new Set()
    pages.set(accountId, page.add(hear))
    return () => {
      page.delete(hear)
      if (!page.size && pages.get(accountId) === page) pages.delete(accountId)
    }
  }

  async function stream(c: Context<Env>): Promise<Response> {
    const accountId = await requireAccount(c)
    const { ended, close } = await connection(c)
    const over = AbortSignal.any([shutdown, ended, c.req.raw.signal])
    const changed = new Set<string>()
    let all = true
    let turn = true
    let wake: (() => void) | null = null
    const stir = () => wake?.()
    const off = await follow(accountId, ids => {
      if (ids === 'all') all = turn = true
      else if (ids === 'turn') turn = true
      else for (const id of ids) changed.add(id)
      stir()
    }).catch((error: unknown) => {
      close()
      throw error
    })
    c.header('x-accel-buffering', 'no')
    const answer = streamSSE(c, async out => {
      over.addEventListener('abort', stir)
      out.onAbort(stir)
      try {
        while (!over.aborted && !out.aborted) {
          if (all) {
            all = false
            changed.clear()
            await out.writeSSE({ event: 'read', data: '{}' })
          } else if (changed.size || turn) {
            const ids = [...changed]
            const moved = turn
            changed.clear()
            turn = false
            const found = new Map((ids.length ? await shownEntries(shown, accountId, await readEntries(db, accountId, ids)) : []).map(entry => [entry.id, entry]))
            const news: BotNews = { changes: ids.map((id): BotChange => ({ id, entry: found.get(id) ?? null })), ...(moved && { answering: await answering(accountId) }) }
            await out.writeSSE({ event: 'news', data: JSON.stringify(news) })
          } else {
            const { promise, resolve } = Promise.withResolvers<boolean>()
            wake = () => resolve(false)
            const timer = setTimeout(() => resolve(true), PING_MS)
            const quiet = await promise
            clearTimeout(timer)
            if (quiet) await out.writeSSE({ event: 'ping', data: '{}' })
          }
        }
      } catch (error) {
        log.warn('bot.stream_failed', { accountId, error })
      } finally {
        over.removeEventListener('abort', stir)
        off()
        close()
      }
    })
    answer.headers.set('cache-control', 'no-cache, no-transform')
    return answer
  }

  return { stream, pages: () => [...pages.values()].reduce((sum, page) => sum + page.size, 0) }
}
