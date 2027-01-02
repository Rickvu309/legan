import type { AgentId, SubagentsWish, SubagentsWishAnswer, SubagentsWishKind, SubagentsWishState } from '../../../../shared/index.ts'
import { newId, type AccountId, type Platform, type Queryable, type RunId, type Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { Reader, WorkspaceHandle } from '../workspace/index.ts'
import type { AskFiles } from './askFiles.ts'
import { MOST_OPEN } from './limits.ts'
import { requestAt } from './request.ts'
import { reachIn } from './rights.ts'
import { settingOf } from './setting.ts'
import { coversFiles, markedFiles, shownFiles, valueOf, type Going, type WishFile } from './shownFiles.ts'
import { chatsWaitingOn } from './workConsent.ts'
import type { Store } from './store.ts'
import { isThere } from './talkPairs.ts'
import { closedTo } from './titles.ts'

type Refusal = { reason: string; text: string }
export type NewWish = { accountId: AccountId; person: AccountId; main: string; asked: string; kind: SubagentsWishKind; message: string; review?: boolean; files?: readonly WishFile[]; run: RunId; request: RunId; agent: AgentId }
export type Wish = Omit<NewWish, 'files'> & { files: WishFile[]; id: string; state: SubagentsWishState; reason: string | null; at: Date; endedAt: Date | null }
export type Opened = { is: 'open'; id: string } | { is: 'allowed' | 'no' | 'another_open' | 'full' }
export type Agreed = (wish: Pick<Wish, 'accountId' | 'person' | 'main' | 'asked' | 'message' | 'run' | 'review' | 'files'>, inIts: Parameters<SendWish>[1]) => Promise<void>
export type SendWish = (wish: Wish, inIts: { still(tx: Tx): Promise<void>; filesStill(tx: Tx): Promise<void>; also(tx: Tx): Promise<void> }) => Promise<void>

type Deps = {
  platform: Pick<Platform, 'db' | 'clock'>
  store: Pick<Store, 'on' | 'hold'>
  records: Pick<WorkspaceHandle, 'get'>
  runs: Pick<RunsHandle, 'chats' | 'closedRuns' | 'search'>
  askFiles: Pick<AskFiles, 'look'>
  send: SendWish
  changed: (tx: Tx, accountId: AccountId, main: string) => Promise<void>
  lookLater: (tx: Tx, accountId: AccountId, mainSession: string, at: Date) => Promise<void>
}

const COVERS: Record<SubagentsWishKind, number> = { read: 0, ask: 1, work: 2 }
const FIELDS = 'id, account_id as "accountId", person_id as person, main_session as main, asked_session as asked, kind, message, review, files, main_run as run, request_run as request, agent, state, reason, created_at as at, ended_at as "endedAt"'

const GONE = {
  off: { reason: 'off', text: 'Agents can’t use your other chats now, so this wasn’t sent.' },
  chat_gone: { reason: 'chat_gone', text: 'That chat is no longer there, so this wasn’t sent.' },
  stopped: { reason: 'stopped', text: 'You stopped this.' },
  only_named: { reason: 'only_named', text: 'Your settings now let agents use only chats that you name. Name the chat with @ in a message.' },
  withdrawn: { reason: 'withdrawn', text: 'Legan took this back, so it wasn’t sent.' },
  file_closed: { reason: 'file_closed', text: 'A file of this message was deleted or is private now, so it wasn’t sent.' },
  closed: { reason: 'closed', text: 'Something in this request was deleted or is private now, so this wasn’t sent.' },
} as const satisfies Record<string, Refusal>

const CHANGED: Refusal = { reason: 'changed', text: 'This changed. Look at it again, then send it.' }

const ALREADY: Record<'sent' | 'no' | 'gone', Refusal> = {
  sent: { reason: 'already_sent', text: 'You already sent this.' },
  no: { reason: 'already_no', text: 'You already said no to this.' },
  gone: { reason: 'gone', text: 'This is no longer open.' },
}

export class WishRefused extends Error {
  readonly refusal: Refusal
  readonly stays: boolean
  constructor(refusal: Refusal, { stays = false }: { stays?: boolean } = {}) {
    super(refusal.text)
    this.refusal = refusal
    this.stays = stays
  }
}

class Settled extends Error {}

const QUIET: ReadonlySet<string> = new Set(['stopped', 'withdrawn', 'off'])
export const isNews = ({ state, kind, reason }: Pick<Wish, 'state' | 'kind' | 'reason'>): boolean => state === 'no' || (state === 'sent' && kind === 'read') || (state === 'gone' && !QUIET.has(reason ?? ''))

const whyGone = (reason: string | null): Refusal | undefined => Object.values(GONE).find(one => one.reason === reason)

const settled = ({ state, reason }: Pick<Wish, 'state' | 'reason'>, wanted: 'sent' | 'no'): SubagentsWishAnswer => (state === wanted || state === 'open' ? { state } : { state, refused: (state === 'gone' && whyGone(reason)) || ALREADY[state] })

export const wishesOf = async (q: Queryable, accountId: AccountId, main: string): Promise<Wish[]> =>
  (await q.query<Wish>(`select ${FIELDS} from subagents_wishes where account_id = $1 and main_session = $2 order by n`, [accountId, main])).rows

const byId = async (q: Queryable, accountId: AccountId, id: string): Promise<Wish | null> =>
  (await q.query<Wish>(`select ${FIELDS} from subagents_wishes where account_id = $1 and id = $2`, [accountId, id])).rows[0] ?? null

const openRows = async (q: Queryable, accountId: AccountId, main: string): Promise<Wish[]> => (await wishesOf(q, accountId, main)).filter(row => row.state === 'open')

const idsOf = (files: readonly WishFile[]): string => files.map(({ id }) => id).toSorted().join(' ')
const filesAgreed = (rows: readonly Wish[], asked: string): WishFile[] => rows.filter(row => row.asked === asked).flatMap(({ files }) => files)

type Use = { accountId: AccountId; main: string; run: RunId; kind: SubagentsWishKind; files?: readonly Going[]; sentAt?: Date }
export type Agreement = 'agreed' | 'said_no' | 'mark_unseen'

const current = (row: Wish, read: Date | null): boolean => !read || !!row.endedAt && row.endedAt >= read

export async function agreements(q: Queryable, chats: Pick<RunsHandle['chats'], 'asker' | 'lastRead'>, { accountId, main, run, kind, files = [], sentAt }: Use): Promise<ReadonlyMap<string, Agreement>> {
  const all = (await wishesOf(q, accountId, main)).filter(({ state }) => state === 'sent' || state === 'no')
  if (!all.length) return new Map()
  const request = await requestAt(q, chats, accountId, run)
  const read = await chats.lastRead(q, accountId, main, sentAt)
  const its = all.filter(row => (row.run === run || row.request === request) && current(row, read))
  const agreed = its.filter(row => row.state === 'sent' && COVERS[row.kind] >= COVERS[kind])
  const refused = new Set(its.flatMap(({ state, asked, endedAt }) => (state === 'no' && !(sentAt && endedAt && endedAt >= sentAt) ? [asked] : [])))
  return new Map([...new Set(its.map(({ asked }) => asked))].flatMap((asked): [string, Agreement][] => {
    if (refused.has(asked)) return [[asked, 'said_no']]
    const shown = filesAgreed(agreed, asked)
    if (!agreed.some(row => row.asked === asked) || !coversFiles(shown, files.map(({ name }) => ({ name, outside: false })))) return []
    return [[asked, coversFiles(shown, files) ? 'agreed' : 'mark_unseen']]
  }))
}

export async function agreedChats(...asked: Parameters<typeof agreements>): Promise<ReadonlySet<string>> {
  return new Set([...await agreements(...asked)].flatMap(([chat, is]) => (is === 'agreed' ? [chat] : [])))
}

export const saidNo = async (q: Queryable, chats: Pick<RunsHandle['chats'], 'asker' | 'lastRead'>, { accountId, main, run, asked }: Pick<Use, 'accountId' | 'main' | 'run'> & { asked: string }): Promise<boolean> =>
  (await agreements(q, chats, { accountId, main, run, kind: 'read' })).get(asked) === 'said_no'

export function createWishes({ platform: { db, clock }, store, records, runs, askFiles, send, changed, lookLater }: Deps) {
  const turnsOf = (q: Queryable, { accountId, main }: Pick<Wish, 'accountId' | 'main'>) => runs.chats.progress(q, accountId, [main])

  async function sign(tx: Tx, { accountId, main }: Pick<Wish, 'accountId' | 'main'>, key: string): Promise<void> {
    await runs.chats.showWishes(tx, accountId, main, (await openRows(tx, accountId, main)).map(({ id }) => id), key)
    for (const session of await chatsWaitingOn(tx, accountId, main)) await changed(tx, accountId, session)
  }

  async function settle(tx: Tx, wish: Wish, state: Exclude<SubagentsWishState, 'open'>, reason: string | null = null, files: readonly WishFile[] = []): Promise<void> {
    const last = (await turnsOf(tx, wish)).at(-1)
    const { rowCount } = await tx.query(
      `update subagents_wishes set state = $3, reason = $4, message = '', request_run = $5, ended_at = $6, files = $7 where account_id = $1 and id = $2 and state = 'open'`,
      [wish.accountId, wish.id, state, reason, last ? await requestAt(tx, runs.chats, wish.accountId, last.runId) : wish.request, clock.now(), JSON.stringify(files)],
    )
    if (!rowCount) return
    await sign(tx, wish, `${wish.id}:${state}`)
    if (isNews({ ...wish, state, reason })) await lookLater(tx, wish.accountId, wish.main, clock.now())
  }

  async function why(tx: Tx, wish: Wish): Promise<Refusal | null> {
    const { accountId, person, main, asked, run } = wish
    if (!store.on(accountId) || person !== accountId || !await settingOf(records, accountId, { tx })) return GONE.off
    const turns = await turnsOf(tx, wish)
    if (turns.slice(Math.max(0, turns.findIndex(turn => turn.runId === run))).some(turn => !turn.isMoved && (turn.stopAsked || turn.state === 'stopped'))) return GONE.stopped
    if (!(await records.get(accountId, 'agentSessions', main, { tx }))?.data || !(await runs.search.glance(tx, { workspace: accountId, person }, [{ sessionId: asked }])).length) return GONE.chat_gone
    if ((await closedTo(runs, { accountId, person, documentId: null }, [run], { tx })).size) return GONE.closed
    return reachIn((await records.get(accountId, 'settings', 'computer', { tx }))?.data) === 'named' ? GONE.only_named : null
  }

  async function held(tx: Tx, wish: Wish): Promise<Wish> {
    await store.hold(tx, wish.accountId, wish.main)
    const now = await byId(tx, wish.accountId, wish.id)
    if (now?.state !== 'open') throw new Settled()
    return now
  }

  const lookAt = (tx: Tx, { accountId, person, files }: Wish) => askFiles.look(tx, { accountId, person }, files)

  function inIts(wish: Wish, shows: string | null): Parameters<SendWish>[1] {
    let agreed: WishFile[] = []
    return {
      async still(tx) {
        const refusal = await why(tx, await held(tx, wish))
        if (refusal) throw new WishRefused(refusal)
      },
      async filesStill(tx) {
        if (!wish.files.length) return
        const its = await lookAt(tx, wish)
        if (its.closed.length) throw new WishRefused(GONE.file_closed)
        if (valueOf(shownFiles(wish.files, its)) !== shows) throw new WishRefused(CHANGED, { stays: true })
        agreed = markedFiles(wish.files, its)
      },
      also: tx => settle(tx, wish, 'sent', null, agreed),
    }
  }

  async function sendWith(wish: Wish, own: Parameters<SendWish>[1]): Promise<void> {
    if (!wish.files.length) return send(wish, own)
    try {
      await send(wish, own)
    } catch (error) {
      if (!(error instanceof Settled)) await db.tx(async tx => {
        await own.still(tx)
        await own.filesStill(tx)
      })
      throw error
    }
  }

  const mine = async ({ workspace, person }: Reader, main: string, id: string): Promise<Wish | null> => {
    const wish = await byId(db, workspace, id)
    return wish?.person === person && wish.main === main ? wish : null
  }

  async function afterRace(wish: Wish, wanted: 'sent' | 'no'): Promise<SubagentsWishAnswer | null> {
    const now = await byId(db, wish.accountId, wish.id)
    return now && now.state !== 'open' ? settled(now, wanted) : null
  }

  async function yes(reader: Reader, main: string, id: string, shows: string | null = null): Promise<SubagentsWishAnswer | null> {
    const wish = await mine(reader, main, id)
    if (!wish) return null
    if (wish.state !== 'open') return settled(wish, 'sent')
    const own = inIts(wish, shows)
    try {
      if (wish.kind === 'read') await db.tx(async tx => {
        await own.still(tx)
        await own.also(tx)
      })
      else await sendWith(wish, own)
      return { state: 'sent' }
    } catch (error) {
      if (error instanceof Settled) return afterRace(wish, 'sent')
      if (!(error instanceof WishRefused)) throw error
      if (error.stays) return { state: 'open', refused: error.refusal }
      try {
        await db.tx(async tx => settle(tx, await held(tx, wish), 'gone', error.refusal.reason))
      } catch (late) {
        if (late instanceof Settled) return afterRace(wish, 'sent')
        throw late
      }
      return { state: 'gone', refused: error.refusal }
    }
  }

  async function no(reader: Reader, main: string, id: string): Promise<SubagentsWishAnswer | null> {
    const wish = await mine(reader, main, id)
    if (!wish) return null
    try {
      await db.tx(async tx => settle(tx, await held(tx, wish), 'no'))
      return { state: 'no' }
    } catch (error) {
      if (error instanceof Settled) return afterRace(wish, 'no')
      throw error
    }
  }

  async function close(accountId: AccountId, main: string, reason: keyof typeof GONE, which: (rows: readonly Wish[], tx: Tx) => readonly Wish[] | Promise<readonly Wish[]>): Promise<void> {
    await db.tx(async tx => {
      await store.hold(tx, accountId, main)
      for (const wish of await which(await openRows(tx, accountId, main), tx)) await settle(tx, wish, 'gone', reason)
    })
  }

  return {
    yes,
    no,

    async open(tx: Tx, wish: NewWish): Promise<Opened> {
      const { accountId, person, main, asked, kind, message, review = false, files = [], run, request, agent } = wish
      await store.hold(tx, accountId, main)
      const rows = await wishesOf(tx, accountId, main)
      const same = rows.filter(row => row.asked === asked)
      const read = same.length ? await runs.chats.lastRead(tx, accountId, main) : null
      const now = same.filter(row => current(row, read))
      if (now.some(row => row.state === 'no' && (row.run === run || row.request === request))) return { is: 'no' }
      const sent = now.filter(row => row.request === request && row.state === 'sent' && COVERS[row.kind] >= COVERS[kind])
      if (sent.length && coversFiles(filesAgreed(sent, asked), files)) return { is: 'allowed' }
      const open = same.find(({ state }) => state === 'open')
      if (open) return open.kind === kind && open.review === review && open.message === message && idsOf(open.files) === idsOf(files) ? { is: 'open', id: open.id } : { is: 'another_open' }
      if (rows.filter(({ state }) => state === 'open').length >= MOST_OPEN) return { is: 'full' }
      const id = newId('wish', clock.now().getTime())
      await tx.query(
        'insert into subagents_wishes (id, account_id, person_id, main_session, asked_session, kind, message, main_run, request_run, agent, created_at, review, files) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)',
        [id, accountId, person, main, asked, kind, message, run, request, agent, clock.now(), review, JSON.stringify(files)],
      )
      await sign(tx, wish, `${id}:open`)
      return { is: 'open', id }
    },

    async withdraw(tx: Tx, accountId: AccountId, main: string, asked: string): Promise<boolean> {
      await store.hold(tx, accountId, main)
      const wish = (await openRows(tx, accountId, main)).find(row => row.asked === asked)
      if (wish) await settle(tx, wish, 'gone', 'withdrawn')
      return !!wish
    },

    async shown({ workspace, person }: Reader, main: string): Promise<SubagentsWish[]> {
      const rows = (await openRows(db, workspace, main)).filter(row => row.person === person)
      if (!rows.length) return []
      const from = [...new Set(rows.map(({ run }) => run))]
      const looks = new Map(await Promise.all(rows.filter(({ files }) => files.length).map(async row => [row.id, shownFiles(row.files, await db.tx(tx => lookAt(tx, row)))] as const)))
      const [closed, outside, chat] = await Promise.all([closedTo(runs, { accountId: workspace, person, documentId: null }, from), runs.chats.outsideNow(workspace, from), runs.chats.holdOutside(db, workspace, [main])])
      return rows.map(({ id, asked, kind, message, review, run, agent, at }) => {
        const files = closed.has(run) ? undefined : looks.get(id)
        return { id, chat: asked, kind, ...(review && { review: true as const }), text: closed.has(run) ? null : message, ...(files && { files, shows: valueOf(files) }), outside: outside.has(run) || chat.has(main) || !!files?.some(file => 'outside' in file && file.outside), agent, at: at.toISOString() }
      })
    },

    stopped: (accountId: AccountId, main: string, upTo?: RunId): Promise<void> =>
      close(accountId, main, 'stopped', async (rows, tx) => {
        if (!upTo || !rows.length) return rows
        const until = await runs.chats.notAfter(tx, accountId, upTo, rows.map(({ run }) => run))
        return rows.filter(({ run }) => until.has(run))
      }),

    async removed(accountId: AccountId, session: string): Promise<void> {
      await db.tx(async tx => {
        await store.hold(tx, accountId, session)
        if (await isThere({ records }, accountId, session, { tx })) return sign(tx, { accountId, main: session }, newId('req'))
        await tx.query('delete from subagents_wishes where account_id = $1 and main_session = $2', [accountId, session])
      })
      const { rows } = await db.query<{ main: string }>(`select distinct main_session as main from subagents_wishes where account_id = $1 and asked_session = $2 and state = 'open' order by 1`, [accountId, session])
      for (const { main } of rows) await close(accountId, main, 'chat_gone', async (open, tx) => await isThere({ records }, accountId, session, { tx }) ? [] : open.filter(({ asked }) => asked === session))
    },
  }
}

export type Wishes = ReturnType<typeof createWishes>
