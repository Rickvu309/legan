import { createHash } from 'node:crypto'
import { HttpError, newId, ToolRefused, type AccountId, type Platform, type Queryable, type RunId, type Tx } from '../../platform/index.ts'
import { nameOf } from '../../platform/agents/agentList.ts'
import type { MachinesHandle } from '../machines/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { createAi } from './ai.ts'
import { endsOf, FILES_GONE, FILES_MARKED, PREPARED_ANEW, shownEnd } from './askEnds.ts'
import { checkSizes, closedFile, type AskFile, type AskFiles, type Look, type NamedFile } from './askFiles.ts'
import { answeredText, askPrompt, askRefusal, closedText, failedText, goneText, heldText, lacksFiles, notArrivedText, notesOn, stoppedText, talkStoppedText, undecidedText, unreadText, waitsText, type Before, type Reviewing } from './askText.ts'
import { keepMade, madeBy, type Made } from './calls.ts'
import { CANT_START_MS } from './decide.ts'
import type { AskEnd, Asker, AskPlan, PersonWrote } from './fromRuns.ts'
import type { Along } from './filesAlong.ts'
import type { Holding } from './keys.ts'
import { ANEW_EACH_MS, ANSWER_WAIT_MS, MESSAGES_PER_REQUEST, MOST_TRIES, NOT_TAKEN_MS } from './limits.ts'
import { NotNow, NotStarted, RefusedFor } from './refused.ts'
import { isRefused, MARK_UNSEEN, type Refusal } from './workText.ts'
import { firstRequest, whyNot, type First, type WhyNot } from './mayWrite.ts'
import { countBeforeSend } from './requestUsage.ts'
import { requestAt } from './request.ts'
import { addReview, forgetReviews, isStopped, reviewNotes, reviewNow, roundsOf } from './reviews.ts'
import { givesText, ONLY_NAMED } from './rights.ts'
import { standingOf } from './rounds.ts'
import { settingOf } from './setting.ts'
import { markedFiles, type Going } from './shownFiles.ts'
import { isThere as isChatThere } from './talkPairs.ts'
import { askId, filesOf, talkOf, type AskRow, type Stopping, type Store } from './store.ts'
import type { Agreed } from './wishes.ts'
import { closedTo } from './titles.ts'
import { tell, toldOf } from './told.ts'
import { readText } from './text.ts'
import { closed, namesIn } from './tools.ts'

type Deps = {
  platform: Platform
  store: Store
  records: Pick<WorkspaceHandle, 'get' | 'mutate'>
  machines: MachinesHandle
  runs: RunsHandle
  askFiles: AskFiles
  lookLater: (tx: Tx, accountId: AccountId, mainSession: string, at: Date) => Promise<void>
  waitMs?: number
}
type Chat = { accountId: AccountId; main: string }
type About = { chat: Chat; person: AccountId; asked: string; talk: string; by: RunId; question: string; main: Asker; requestRun: RunId; isAgreed?: boolean; review?: string | null; kept?: readonly AskFile[]; files?: readonly NamedFile[]; seen?: { ids: ReadonlySet<string>; still(tx: Tx): Promise<void> }; sentAt?: Date }
type To = { asked: string; kind: 'ask' | 'work'; run: RunId; files?: readonly Going[]; sentAt?: Date }
type Kind = 'ask' | 'review'
type Turn = { id: string; round: number }
type Written = { files: AskFile[]; carried: AskFile[] }
type History = { newest: RunId | undefined; last: RunId | null; known: ReadonlySet<RunId>; before: Before[]; rows: readonly AskRow[]; ends: ReadonlyMap<RunId, AskEnd>; carried: AskFile[]; isOutside: boolean }

const NEWLY_MARKED = { reason: FILES_MARKED, error: 'One of the files now counts as text from someone else, and the AI of that chat can’t take the question with it.' }
const NO_LONGER = { reason: FILES_GONE, error: 'A file that this talk knew from before was deleted or is private now, so the question did not go there.' }
const PLANS = 3
const BEFORE_SHOWN = 5
const SAVED_ROOM = 60_000
const OVER: ReadonlySet<string> = new Set(['done', 'failed', 'stopped'])
const TRIED_AGAIN: ReadonlySet<string> = new Set(['not_a_copy', 'conversation_gone', 'ask_lost', 'agent_outdated', 'folder_busy', ...PREPARED_ANEW])

class TakenAfterAll extends Error {}
class ChangedMeanwhile extends Error {}

const no = (text: string) => new ToolRefused(text)
const isRefusal = (error: unknown): boolean => error instanceof ToolRefused || error instanceof NotStarted || (error instanceof HttpError && error.status < 500)
const isShut = (error: unknown): boolean => error instanceof HttpError && error.code === closed().code
const missing = (name: string) => new RefusedFor('chat_deleted', `The person has no chat named ${name} that you can ask. Use find_chats to find it by its words.`)

const WHY: Record<Exclude<WhyNot, 'chat_closed'>, string> = {
  subagents_off: 'Sub-agents are turned off, so you can’t write to another chat. The person can turn them on in Settings.',
  only_named: ONLY_NAMED,
  not_agreed: 'The person has to agree first before you write to that chat. Send the message again, and Legan asks them.',
  said_no: 'The person said no to your request about that chat. Go on without it. The no counts until the person writes a new message here.',
  mark_unseen: 'A file of this message now holds text from someone else, so Legan didn’t send it. Send the same message again, and Legan asks the person again.',
}

export type Asking = {
  allowed(tx: Tx, held: Holding, to?: To): Promise<{ main: Asker; requestRun: RunId; first: First }>
  ask(held: Holding, asked: string, question: string, signal: AbortSignal, asksInCall?: number, kind?: Kind, along?: Omit<Along, 'byName'>, note?: string | null): Promise<string>
  effective(held: Holding, asked: string, kind: Kind, files: readonly NamedFile[]): Promise<Look>
  made(held: Holding): Promise<Made | null>
  wasAsked(held: Holding, asked: string, question: string, kind: Kind, files: readonly AskFile[]): Promise<boolean>
  check(held: Holding, asked: string, question: string, kind?: Kind, files?: readonly NamedFile[]): Promise<void>
  sendAgreed: Agreed
  again(chat: Chat): Promise<void>
  endNotTaken(accountId: AccountId, run: RunId): Promise<void>
  stop(accountId: AccountId, main: string, which: (row: AskRow, tx: Tx) => boolean | Promise<boolean>): Promise<void>
  stopping(tx: Tx, accountId: AccountId, main: string, which: (rows: readonly AskRow[], tx: Tx) => readonly AskRow[] | Promise<readonly AskRow[]>): Promise<Stopping>
  removed(accountId: AccountId, session: string): Promise<void>
}

const keyOf = (run: RunId, asked: string, question: string, kind: Kind, files: readonly AskFile[] = []): string =>
  createHash('sha256').update(JSON.stringify([run, asked, question, ...(kind === 'review' ? [kind] : []), ...(files.length ? [files.map(({ id }) => id).toSorted()] : [])])).digest('hex')

const isSame = (before: Turn | null, now: Turn | null): boolean => before?.round === now?.round && (before?.round === 1 || before?.id === now?.id)

const keptIn = (rows: readonly AskRow[], review: string | null | undefined): readonly AskFile[] => (review ? rows.findLast(row => row.review === review)?.files ?? [] : [])

const namesOf = (files: readonly { name: string }[]): string => JSON.stringify(files.map(({ name }) => name).toSorted())

const notStopped = (row: AskRow | undefined): boolean => !!row && !row.stoppedBy && row.tries < MOST_TRIES

const isSameHistory = (one: History, other: History): boolean => one.last === other.last && one.isOutside === other.isOutside && [...one.known].join() === [...other.known].join()

const CHAT_DELETED = 'chat_deleted' satisfies Refusal

export function createAsking({ platform, store, records, machines, runs, askFiles, lookLater, waitMs = ANSWER_WAIT_MS }: Deps): Asking {
  const { db, clock } = platform
  const { search, asks, chats } = runs
  const ai = createAi({ platform, machines, runs })

  async function mayStart(tx: Tx, { chat: { accountId, main }, person, to }: { chat: Chat; person: AccountId; to?: To | undefined }): Promise<void> {
    const why = await whyNot(tx, { records, runs, store }, { accountId, main, person, ...(to && { to }) })
    if (why) throw why === 'chat_closed' ? closed() : new RefusedFor(why, WHY[why])
  }

  async function allowed(tx: Tx, { workspace: accountId, person, runId, session }: Pick<Holding, 'workspace' | 'person' | 'runId' | 'session'>, to?: To): ReturnType<Asking['allowed']> {
    await store.hold(tx, accountId, session)
    const main = await chats.asker(tx, accountId, runId)
    if (!main?.works || main.person !== person || main.sessionId !== session || person !== accountId) throw closed()
    if (!main.byHand || await store.isSubagent(tx, accountId, session)) throw no('Only a chat that the person started in the app can write to another chat.')
    await mayStart(tx, { chat: { accountId, main: session }, person, to })
    return { main, requestRun: await requestAt(tx, chats, accountId, runId), first: await firstRequest(tx, chats, accountId, runId) }
  }

  async function historyOf(tx: Tx, { chat: { accountId }, person, asked, review = null }: About, notThis: RunId | null, all: readonly AskRow[]): Promise<History> {
    const rows = all.filter(row => row.asked === asked && row.run !== notThis)
    const used = rows.filter((row, i) => i >= rows.length - BEFORE_SHOWN || (review && row.review === review))
    const ids = used.map(({ run }) => run)
    const ends = await asks.read(tx, accountId, ids)
    const closedNow = ids.length ? await closedTo(runs, { accountId, person, documentId: null }, ids, { tx }) : new Set()
    const { closed: gone, marked } = await askFiles.look(tx, { accountId, person }, used.flatMap(filesOf))
    const open = used.filter(row => !closedNow.has(row.run) && !filesOf(row).some(file => gone.includes(file)))
    const known = open.filter(({ run }) => ends.get(run)?.state === 'done')
    const last = rows.at(-1)
    return {
      newest: last?.run, last: last && open.includes(last) ? last.run : null, known: new Set(known.map(({ run }) => run)), rows: used, ends,
      before: known.slice(-BEFORE_SHOWN).flatMap(({ run }) => {
        const { question, text } = ends.get(run)!
        return text ? [{ question, answer: text }] : []
      }),
      carried: [...new Map(known.flatMap(filesOf).map(file => [`${file.id} ${file.document ?? ''}`, file])).values()],
      isOutside: known.some(row => ends.get(row.run)!.outside || filesOf(row).some(({ id }) => marked.has(id))),
    }
  }

  async function isStill(tx: Tx, about: About, notThis: RunId | null, history: History, rows: readonly AskRow[]): Promise<boolean> {
    if (rows.findLast(row => row.asked === about.asked && row.run !== notThis)?.run !== history.newest) return false
    return !history.rows.some(row => filesOf(row).length > 0) || isSameHistory(history, await historyOf(tx, about, notThis, rows))
  }

  async function reviewing(accountId: AccountId, id: string, { rows, ends, known }: History, files: readonly AskFile[]): Promise<{ review: Reviewing; isLeftOut: boolean }> {
    const its = rows.filter(row => row.review === id)
    const { round, open, next } = standingOf(await roundsOf(db, { runs }, accountId, its))
    return { review: { round: round + 1, next, before: open && known.has(open.run) ? { points: open.points, isOutside: ends.get(open.run)!.outside } : null }, isLeftOut: lacksFiles(its, ends, files) }
  }

  const namesIt = async (q: Queryable, { accountId, person, asked, requestRun }: { accountId: AccountId; person: AccountId; asked: string; requestRun: RunId }): Promise<boolean> =>
    (await chats.ownWords(q, accountId, person, { run: requestRun })).flatMap(namesIn).includes(search.nameOf(asked))

  async function costs({ chat: { accountId }, asked, requestRun, main, person }: About, plan: AskPlan): Promise<void> {
    const usual = await settingOf(records, accountId)
    if (!usual) throw new RefusedFor('subagents_off', 'Sub-agents are turned off, so you can’t ask another chat.')
    await ai.checkAsked(db, accountId, { ...plan.chosen, model: plan.nextModel }, { main, usual, isNamed: await namesIt(db, { accountId, person, asked, requestRun }) })
  }

  const isThere = (tx: Tx, accountId: AccountId, session: string): Promise<boolean> => isChatThere({ records }, accountId, session, { tx })

  const holdWorkspace = async (tx: Tx, accountId: AccountId): Promise<void> => void await records.mutate(accountId, 'server:subagents', [], { tx })

  asks.mayArrive(async (tx, accountId, { run, of: asked, by: main, person, source, account, outside }) => {
    const row = await store.ask(tx, accountId, { run })
    if (!row) return askRefusal('chat_closed')
    if (await chats.wasStopped(tx, accountId, row.mainRun)) return 'stays'
    if (!await isThere(tx, accountId, asked)) return askRefusal(CHAT_DELETED)
    const along = filesOf(row)
    if (along.length) await holdWorkspace(tx, accountId)
    const its = await askFiles.look(tx, { accountId, person }, along)
    const why = await whyNot(tx, { records, runs, store }, { accountId, main, person, to: { asked, kind: 'ask', run: row.mainRun, files: markedFiles(row.files, its), sentAt: row.at } })
    if (why) return askRefusal(why)
    if (its.closed.some(file => row.files.includes(file) && !file.kept)) return askRefusal('files_closed')
    if (its.closed.length) return NO_LONGER
    if (its.outside && !outside) return NEWLY_MARKED
    const [by, usual] = [await chats.asker(tx, accountId, row.mainRun), await settingOf(records, accountId, { tx })]
    if (!by || !usual) return null
    const isNamed = await namesIt(tx, { accountId, person, asked, requestRun: await requestAt(tx, chats, accountId, row.mainRun) })
    return ai.checkCosts(tx, accountId, { source, account }, { main: by, usual, isNamed }).then(() => null, (error: unknown) => {
      if (error instanceof NotStarted) return askRefusal(error.answer.reason)
      throw error
    })
  })

  async function put(about: About, requestId: string, { onlySaved, replaces, notOn = null }: { onlySaved: boolean; replaces: RunId | null; notOn?: AskEnd['machine'] }, still: (tx: Tx) => Promise<readonly AskRow[] | null>, also: (tx: Tx, run: RunId, written: Written) => Promise<void>): Promise<void> {
    const { chat, person, asked, talk, by, question, requestRun, sentAt } = about
    const { accountId, main } = chat
    const reader = { workspace: accountId, person }
    for (let i = 0; i < PLANS; i++) {
      const { files, outside, texts } = await filesFor(about)
      const history = await db.tx(async tx => historyOf(tx, about, replaces, await store.asks(tx, accountId, main)))
      const hasOutside = outside || history.isOutside
      const carried = history.carried.filter(({ id, document }) => !files.some(file => file.id === id && file.document === document))
      const whole = await db.tx(tx => search.whole(tx, reader, asked))
      if (!whole) throw missing(search.nameOf(asked))
      const plan = await asks.plan(accountId, person, { of: asked, ...whole, by, before: replaces ? null : history.last, onlySaved, notOn, hasOutside })
      if ('refused' in plan) throw plan.refused.reason === 'not_ready' ? new NotNow(plan.refused.text) : plan.refused.reason === 'not_held' ? new RefusedFor('not_held', plan.refused.text) : no(plan.refused.text)
      await costs(about, plan)
      const reading = plan.way === 'saved' ? await db.tx(tx => search.read(tx, reader, asked, null, SAVED_ROOM)) : null
      const saved = reading ? readText(reading, { room: SAVED_ROOM }, nameOf, search.wordsIn).text : ''
      const request = (await chats.ownWords(db, accountId, person, { run: requestRun })).join('\n').trim()
      const { review, isLeftOut: isWithout } = about.review ? await reviewing(accountId, about.review, history, files) : { review: null, isLeftOut: false }
      const had = new Set(plan.way === 'again' ? history.rows.find(row => row.run === history.last)?.files.map(({ id }) => id) : [])
      const inIt = files.length || isWithout ? { fresh: files.filter(({ id }) => !had.has(id)).map(({ id, name }) => ({ name, text: texts.get(id)! })), same: files.filter(({ id }) => had.has(id)).map(({ name }) => name), isLeftOut: isWithout } : null
      const prompt = askPrompt({ way: plan.way, from: search.nameOf(main), question, request, before: history.before, saved, review, files: inIt, isOutside: plan.outside, between: search.between, marked: search.marked })
      const isIn = await db.tx(async tx => {
        const rows = await still(tx)
        if (!rows) return true
        if (about.isAgreed && (files.length > 0 || rows.some(row => row.asked === asked && filesOf(row).length > 0))) {
          await asks.hold(tx, accountId, talk)
          await holdWorkspace(tx, accountId)
        }
        const now = await askFiles.look(tx, { accountId, person }, files)
        await mayStart(tx, { chat, person, ...(!about.isAgreed && { to: { asked, kind: 'ask', run: by, files: markedFiles(files, now), ...(sentAt && { sentAt }) } }) })
        await about.seen?.still(tx)
        if (now.closed.length || now.outside !== outside || !await isStill(tx, about, replaces, history, rows)) throw new ChangedMeanwhile()
        const stillHidden = plan.hidden.length ? (await search.whole(tx, reader, asked))?.hidden ?? [] : []
        const run = await asks.start(tx, accountId, { ...plan, hidden: plan.hidden.filter(id => stillHidden.includes(id)) }, { talk, requestId, person, bySession: main, message: question, prompt, documents: [...files, ...carried].flatMap(({ document }) => document ?? []), hasOutside })
        if (!run) throw new ChangedMeanwhile()
        await also(tx, run, { files, carried })
        await lookLater(tx, accountId, main, new Date(clock.now().getTime() + CANT_START_MS))
        await holdWorkspace(tx, accountId)
        if (!await isThere(tx, accountId, asked)) throw missing(search.nameOf(asked))
        return true
      }).catch((error: unknown) => {
        if (error instanceof ChangedMeanwhile) return false
        throw error
      })
      if (isIn) return
    }
    throw new NotNow(`${search.nameOf(asked)} changes just now. Ask it again in a moment.`)
  }

  async function setOf({ accountId }: Chat, person: AccountId, kept: readonly AskFile[], named: readonly NamedFile[]): Promise<Look> {
    const its = await askFiles.seen({ accountId, person }, [...kept.filter(({ name }) => !named.some(file => file.name === name)), ...named])
    const gone = its.closed.filter(file => named.includes(file))
    if (gone.length) throw new RefusedFor('files_closed', `${closedFile(gone)} Nothing was sent. Go on without it.`)
    return its
  }

  async function filesFor({ chat, person, kept = [], files: named = [], seen }: About): Promise<{ files: AskFile[]; outside: boolean; texts: Awaited<ReturnType<AskFiles['texts']>> }> {
    const { open: all, outside } = await setOf(chat, person, kept, named)
    const open = all.map((file): AskFile => {
      const { said: _said, ...its } = file
      return named.includes(file) ? its : { ...its, kept: true }
    })
    if (seen && (open.some(({ id }) => !seen.ids.has(id)))) throw no('The files of this message changed after the person saw them. Nothing was sent.')
    const texts = await askFiles.texts(chat.accountId, open)
    checkSizes(open, texts)
    return { files: open, outside, texts }
  }

  const openOf = async (tx: Tx, accountId: AccountId, rows: readonly AskRow[]): Promise<AskRow[]> => {
    const ends = await endsOf(tx, { runs, clock }, accountId, rows)
    return rows.filter(row => !OVER.has(ends.get(row.run)?.state ?? 'done'))
  }

  const rowAt = (accountId: AccountId, main: string, key: string) => store.ask(db, accountId, { main, key })

  async function endsFor(tx: Tx, accountId: AccountId, { run, asked }: AskRow, error: unknown): Promise<boolean> {
    if (!notStopped(await store.ask(tx, accountId, { run }) ?? undefined)) return false
    const reason = error instanceof NotStarted ? error.answer.reason : error instanceof RefusedFor ? error.reason : isShut(error) ? 'chat_closed' : null
    const isOnlyClosed = reason === CHAT_DELETED && await isThere(tx, accountId, asked)
    await asks.endsFor(tx, accountId, run, isRefused(reason) ? askRefusal(isOnlyClosed ? 'chat_closed' : reason) : { reason: reason ?? 'not_sent', error: error instanceof ToolRefused || error instanceof NotStarted ? error.message : 'Legan couldn’t send it there.' }, error instanceof NotStarted ? error.answer.until ?? null : null)
    return true
  }

  async function retry(chat: Chat, row: AskRow, end: AskEnd | undefined): Promise<void> {
    const waits = end?.state === 'failed' && shownEnd(row, end, clock.now()).state === 'queued'
    if (PREPARED_ANEW.has(end?.reason ?? '') && !waits) return
    if (end?.state !== 'failed' || (end.way === 'saved' && !PREPARED_ANEW.has(end.reason ?? '')) || row.stoppedBy || row.tries >= MOST_TRIES || !TRIED_AGAIN.has(end.reason ?? '')) return
    await anew(chat, row, end.question, { onlySaved: !PREPARED_ANEW.has(end.reason ?? '') && (end.way === 'fork' || end.reason !== 'not_a_copy') }).catch(async (error: unknown) => {
      if (!isRefusal(error)) throw error
      const next = new Date((Math.floor(clock.now().getTime() / ANEW_EACH_MS) + 1) * ANEW_EACH_MS)
      await db.tx(async tx => {
        if (waits && error instanceof NotNow) return lookLater(tx, chat.accountId, chat.main, next)
        await store.hold(tx, chat.accountId, chat.main)
        if (waits && !await endsFor(tx, chat.accountId, row, error)) return
        await store.askedAgain(tx, chat.accountId, row.run, null)
      })
    })
  }

  const untilSilent = ({ given }: AskEnd): number => (given ? Math.max(0, given.getTime() + NOT_TAKEN_MS - clock.now().getTime()) : NOT_TAKEN_MS)

  async function elsewhere(chat: Chat, row: AskRow, end: AskEnd): Promise<void> {
    if (!end.machine || end.state === 'stopping' || row.stoppedBy || row.tries >= MOST_TRIES) return
    await anew(chat, row, end.question, { onlySaved: true, notOn: end.machine }, async tx => {
      if (!await asks.takeBack(tx, chat.accountId, row.run, NOT_TAKEN_MS)) throw new TakenAfterAll()
    }).catch((error: unknown) => {
      if (!(error instanceof TakenAfterAll) && !isRefusal(error)) throw error
    })
  }

  const endNotTaken = (accountId: AccountId, run: RunId): Promise<void> => db.tx(tx => asks.endNotTaken(tx, accountId, run, NOT_TAKEN_MS))

  async function notTaken(chat: Chat, row: AskRow, end: AskEnd, mayMove = true): Promise<void> {
    if (mayMove) await elsewhere(chat, row, end)
    await endNotTaken(chat.accountId, row.run)
  }

  async function anew(chat: Chat, row: AskRow, question: string, how: { onlySaved: boolean; notOn?: AskEnd['machine'] }, before: (tx: Tx) => Promise<void> = async () => {}): Promise<void> {
    const { accountId, main } = chat
    const by = await chats.asker(db, accountId, row.mainRun)
    if (!by) return
    const about: About = { chat, person: row.startedBy, asked: row.asked, talk: row.talk, by: row.mainRun, question, main: by, requestRun: await requestAt(db, chats, chat.accountId, row.mainRun), review: row.review, kept: row.files.filter(({ kept }) => kept), files: row.files.filter(({ kept }) => !kept), sentAt: row.at }
    const still = async (tx: Tx) => {
      await store.hold(tx, accountId, main)
      if (await isStopped(tx, { accountId, main, asked: row.asked, request: row.requestRun })) return null
      const rows = await store.asks(tx, accountId, main, row.key)
      if (!notStopped(rows.find(one => one.run === row.run))) return null
      await asks.hold(tx, accountId, row.talk)
      await before(tx)
      return rows
    }
    await put(about, askId(main, row.run, row.tries + 1), { ...how, replaces: row.run }, still, (tx, run, written) => store.askedAgain(tx, accountId, row.run, run, written))
  }

  async function answered({ workspace: accountId, person, session: main, runId, outside, web }: Holding, row: AskRow, asksInCall: number, note: string | null, wrote: PersonWrote | null): Promise<string> {
    const name = search.nameOf(row.asked)
    return db.tx(async tx => {
      await store.hold(tx, accountId, main)
      if ((await chats.asker(tx, accountId, runId))?.person !== person) throw closed()
      const end = (await endsOf(tx, { runs, clock }, accountId, [row])).get(row.run)
      const withNote = (text: string) => [text, end?.wasTaken && note].filter(Boolean).join('\n\n')
      if (!end || !OVER.has(end.state)) {
        if (wrote) await lookLater(tx, accountId, main, new Date(clock.now().getTime() + NOT_TAKEN_MS))
        return withNote(waitsText(name, wrote))
      }
      const isClosed = (await closedTo(runs, { accountId, person, documentId: null }, [row.run], { tx })).size > 0
      const words = end.state === 'done' ? end.text : end.state === 'failed' && !isRefused(end.reason) ? end.error : null
      const isOutside = end.outside || (filesOf(row).length > 0 && (await chats.outsideNow(accountId, [row.run], { tx })).has(row.run))
      const isHeld = !givesText({ outside, web }, { outside: isOutside })
      if (end.state === 'done' && !isClosed && isHeld) return withNote(heldText(name))
      const isGiven = !isClosed && (end.state === 'done' || (end.state === 'failed' && !isHeld))
      if (!(await search.saw(tx, accountId, runId, { shown: isGiven, texts: isGiven ? [row.run] : [], chats: isGiven ? [row.asked] : [] }))) throw closed()
      await tell(tx, accountId, main, runId, [{ run: row.run, what: end.state, hasWords: isGiven && !!words?.trim() }], clock.now())
      if (end.state === 'stopped') return stoppedText(name, row.stoppedBy === 'person')
      if (end.reason === 'source_closed') return goneText(name)
      if (end.state === 'failed') return isRefused(end.reason) ? notArrivedText(name, end.reason) : withNote(failedText(name, isGiven ? words : null))
      if (isClosed) return withNote(closedText(name))
      const rows = (await store.asks(tx, accountId, main, row.key)).filter(({ talk }) => talk === row.talk)
      const notes = notesOn(rows, await asks.read(tx, accountId, rows.map(({ run }) => run)))
      const rounds = await reviewNotes(tx, { db, records, runs, store }, accountId, main, rows, tx)
      return withNote(answeredText(name, end.text ?? '', search.marked, { outside: isOutside, note: [notes.get(row.run), rounds.get(row.run)].filter(Boolean).join(' '), asksInCall, isReview: !!row.review }))
    })
  }

  const fits = (question: string): void => {
    if (question.length > chats.messageLimit) throw no(`The question is longer than ${chats.messageLimit.toLocaleString('en-US')} characters. Shorten it.`)
  }

  async function unsentIn(q: Queryable, accountId: AccountId, rows: readonly AskRow[], { request, asked, question, kind, files }: { request: RunId; asked: string; question: string; kind: Kind; files: readonly NamedFile[] }): Promise<AskRow | undefined> {
    const its = rows.filter(row => row.files.length > 0 && row.asked === asked && row.requestRun === request && !!row.review === (kind === 'review') && !row.stoppedBy && namesOf(row.files.filter(({ kept }) => !kept)) === namesOf(files))
    const ends = await asks.read(q, accountId, its.map(({ run }) => run))
    return its.findLast(({ run }) => ends.get(run)?.reason === MARK_UNSEEN && ends.get(run)?.question === question)
  }

  async function mayAskMore(tx: Tx, { accountId, main }: Chat, request: RunId, rows: readonly AskRow[], asked: string, kind: Kind, unsent: AskRow | undefined): Promise<Turn | null> {
    const [name, pair] = [search.nameOf(asked), { accountId, main, asked, request }]
    if (await isStopped(tx, pair)) throw no(talkStoppedText(name))
    if (await countBeforeSend(tx, runs.line, accountId, request) - Number(!!unsent) >= MESSAGES_PER_REQUEST) throw no(`This request of the person already sent ${MESSAGES_PER_REQUEST} messages to other chats, and that is the most for one request. Finish with what you have, or ask the person to go on with a new message.`)
    if ((await openOf(tx, accountId, rows.filter(row => row.asked === asked))).length) throw no(`Your last question to ${name} has no answer yet. Ask the next one after it.`)
    const now = await reviewNow(tx, { runs }, pair, rows, tx)
    if (now?.standing.is === 'undecided') throw no(undecidedText(name))
    if (kind !== 'review') return null
    if (!now || now.standing.is === 'agreed') return { id: newId('review', clock.now().getTime()), round: 1 }
    const { last, round } = now.standing
    if (last && !(await toldOf(tx, accountId, main)).some(({ run, what }) => run === last && what === 'done')) throw no(unreadText(name))
    return { id: now.id, round: round + 1 }
  }

  async function first(held: Holding, asked: string, made: Made, question: string, kind: Kind, files: readonly NamedFile[]): Promise<Made> {
    const { workspace: accountId, person, session: main, runId } = held
    const { key } = made
    const mayAsk = async (tx: Tx) => {
      const now = await allowed(tx, held)
      const before = files.length ? await madeBy(tx, held) : null
      if (before) return { before }
      const rows = await store.asks(tx, accountId, main, key)
      const unsent = await unsentIn(tx, accountId, rows, { request: now.first.run, asked, question, kind, files })
      if (rows.some(row => row.key === key && row !== unsent)) {
        if (files.length) await keepMade(tx, held, made)
        return { before: made }
      }
      return { ...now, rows, unsent, turn: await mayAskMore(tx, { accountId, main }, now.first.run, rows, asked, kind, unsent) }
    }
    const now = await db.tx(mayAsk)
    if (now.before) return now.before
    let written = made
    const about: About = { chat: { accountId, main }, person, asked, talk: talkOf(main, asked), by: runId, question, main: now.main, requestRun: now.requestRun, review: now.turn?.id ?? null, kept: keptIn(now.rows, now.turn?.id), files }
    await put(about, askId(main, now.unsent?.run ?? key, 1), { onlySaved: false, replaces: null }, async tx => {
      const again = await mayAsk(tx)
      if (again.before) {
        written = again.before
        return null
      }
      if (!isSame(now.turn, again.turn) || now.unsent?.run !== again.unsent?.run) throw new NotNow(`${search.nameOf(asked)} changes just now. Send this round again in a moment.`)
      return again.rows
    }, async (tx, run, all) => {
      await keep(tx, about, { key, request: now.first.run, run, unsent: now.unsent, ...all })
      if (files.length) await keepMade(tx, held, made)
    })
    return written
  }

  async function keep(tx: Tx, { chat: { accountId, main }, person, asked, talk, by, review = null }: About, { key, request, run, unsent, files, carried }: { key: string; request: RunId; run: RunId; unsent: AskRow | undefined } & Written): Promise<void> {
    const at = clock.now()
    if (unsent) await store.dropAsk(tx, accountId, unsent.run)
    if (review) await addReview(tx, { id: review, accountId, person, main, asked, request, at })
    await store.addAsk(tx, accountId, { mainSession: main, key, startedBy: person, mainRun: by, requestRun: request, asked, talk, run, at, review, files, carried })
  }

  return {
    allowed,

    async ask(held, asked, question, signal, asksInCall = 1, kind = 'ask', { files, made } = { files: [] }, note = null) {
      const { workspace: accountId, session: main, runId } = held
      const name = search.nameOf(asked)
      fits(question)
      const since = clock.now()
      const isOver = new AbortController()
      const hears = new AbortController()
      const ends = AbortSignal.any([signal, platform.shutdown, AbortSignal.timeout(waitMs)])
      const until = AbortSignal.any([ends, hears.signal])
      let wrote: PersonWrote | null = null
      const hear = async () => {
        try {
          wrote = await asks.personWrites(accountId, runId, since, AbortSignal.any([ends, isOver.signal]))
          if (wrote) hears.abort()
        } catch (error) {
          platform.log.warn('subagents.person_not_heard', { error: error instanceof Error ? error.message : String(error) })
        }
      }
      try {
        const { key, note: itsNote } = made ?? await first(held, asked, { key: keyOf(runId, asked, question, kind, files), note }, question, kind, files)
        void hear()
        let lookIn: number | null = NOT_TAKEN_MS
        let isFirstLook = true
        for (;;) {
          const row = await rowAt(accountId, main, key)
          if (!row) throw closed()
          const late: AbortSignal | null = lookIn === null ? null : AbortSignal.timeout(lookIn)
          await asks.wait(accountId, row.run, late ? AbortSignal.any([until, late]) : until)
          if (signal.aborted) return waitsText(name)
          if (late?.aborted && !until.aborted) {
            const end = (await asks.read(db, accountId, [row.run])).get(row.run)
            const isQueued = end?.state === 'queued'
            const left = end && (end.given || isQueued) ? untilSilent(end) : null
            if (end && (left === 0 || isQueued)) await notTaken({ accountId, main }, row, end, left === 0 || isFirstLook)
            isFirstLook = false
            lookIn = left === 0 ? NOT_TAKEN_MS : left
            continue
          }
          await retry({ accountId, main }, row, (await asks.read(db, accountId, [row.run])).get(row.run))
          if (!until.aborted && (await rowAt(accountId, main, key))?.run !== row.run) {
            lookIn = NOT_TAKEN_MS
            continue
          }
          return await answered(held, (await rowAt(accountId, main, key)) ?? row, asksInCall, itsNote, wrote)
        }
      } catch (error) {
        if (error instanceof NotStarted) throw no(error.answer.text)
        throw error
      } finally {
        isOver.abort()
      }
    },

    made: held => madeBy(db, held),

    async effective(held, asked, kind, files) {
      const { workspace: accountId, person, session: main } = held
      const kept = await db.tx(async tx => {
        const { first: { run: request } } = await allowed(tx, held)
        if (kind !== 'review') return []
        const rows = await store.asks(tx, accountId, main)
        const now = await reviewNow(tx, { runs }, { accountId, main, asked, request }, rows, tx)
        return keptIn(rows, now?.standing.is === 'agreed' ? null : now?.id)
      })
      return setOf({ accountId, main }, person, kept, files)
    },

    async wasAsked({ workspace, session, runId }, asked, question, kind, files) {
      const row = await rowAt(workspace, session, keyOf(runId, asked, question, kind, files))
      return !!row && (await asks.read(db, workspace, [row.run])).get(row.run)?.reason !== MARK_UNSEEN
    },

    async check(held, asked, question, kind = 'ask', files = []) {
      const { workspace: accountId, person, session: main, runId } = held
      fits(question)
      const whole = await db.tx(tx => search.whole(tx, { workspace: accountId, person }, asked))
      if (!whole) throw missing(search.nameOf(asked))
      const now = await db.tx(async tx => {
        const found = await allowed(tx, held)
        const rows = await store.asks(tx, accountId, main)
        await mayAskMore(tx, { accountId, main }, found.first.run, rows, asked, kind, await unsentIn(tx, accountId, rows, { request: found.first.run, asked, question, kind, files }))
        return found
      })
      const plan = await asks.plan(accountId, person, { of: asked, ...whole, by: runId, before: null, onlySaved: false })
      if ('refused' in plan) throw no(plan.refused.text)
      await costs({ chat: { accountId, main }, person, asked, talk: talkOf(main, asked), by: runId, question, main: now.main, requestRun: now.requestRun }, plan).catch((error: unknown) => {
        throw error instanceof NotStarted ? no(error.answer.text) : error
      })
    },

    async sendAgreed({ accountId, person, main, asked, message, run, review: isReview, files }, { still, filesStill, also }) {
      const kind = isReview ? 'review' : 'ask'
      const named = files.flatMap(({ outside: _outside, kept, ...file }) => (kept ? [] : [file]))
      const by = await chats.asker(db, accountId, run)
      if (!by) throw closed()
      const key = keyOf(run, asked, message, kind, named)
      const mayAsk = async (tx: Tx) => {
        const { run: request } = await firstRequest(tx, chats, accountId, run)
        const rows = await store.asks(tx, accountId, main)
        const unsent = await unsentIn(tx, accountId, rows, { request, asked, question: message, kind, files: named })
        return { request, rows, unsent, turn: await mayAskMore(tx, { accountId, main }, request, rows, asked, kind, unsent) }
      }
      const now = await db.tx(mayAsk)
      const about: About = { chat: { accountId, main }, person, asked, talk: talkOf(main, asked), by: run, question: message, main: by, requestRun: await requestAt(db, chats, accountId, run), isAgreed: true, review: now.turn?.id ?? null, kept: keptIn(now.rows, now.turn?.id), files: named, seen: { ids: new Set(files.map(({ id }) => id)), still: filesStill } }
      await put(about, askId(main, now.unsent?.run ?? key, 1), { onlySaved: false, replaces: null }, async tx => {
        await still(tx)
        const again = await mayAsk(tx)
        if (!isSame(now.turn, again.turn) || now.unsent?.run !== again.unsent?.run) throw new NotNow(`${search.nameOf(asked)} changes just now. Send this round again in a moment.`)
        return again.rows
      }, async (tx, copy, all) => {
        await keep(tx, about, { key, request: now.request, run: copy, unsent: now.unsent, ...all })
        await also(tx)
        await lookLater(tx, accountId, main, new Date(clock.now().getTime() + NOT_TAKEN_MS))
      })
    },

    async again(chat) {
      const rows = await store.asks(db, chat.accountId, chat.main)
      const ends = await asks.read(db, chat.accountId, rows.map(row => row.run))
      const now = clock.now().getTime()
      for (const row of rows) {
        const end = ends.get(row.run)
        const isNotTaken = end?.given ? untilSilent(end) === 0 : end?.state === 'queued' && row.tries === 1 && now - row.at.getTime() >= NOT_TAKEN_MS
        await (end && isNotTaken ? notTaken(chat, row, end) : retry(chat, row, end))
      }
    },

    endNotTaken,

    async stop(accountId, main, which) {
      await db.tx(async tx => {
        await store.hold(tx, accountId, main)
        const { end } = await this.stopping(tx, accountId, main, async rows => {
          const goes: AskRow[] = []
          for (const row of rows) if (await which(row, tx)) goes.push(row)
          return goes
        })
        await end()
      })
    },

    async stopping(tx, accountId, main, which) {
      const goes = (await which(await openOf(tx, accountId, await store.asks(tx, accountId, main)), tx)).map(({ run }) => run)
      return { chats: [], questions: goes, async end() {
        if (!goes.length) return
        await store.stopped(tx, accountId, goes, 'with_main')
        await asks.stop(tx, accountId, goes, NOT_TAKEN_MS)
      } }
    },

    async removed(accountId, session) {
      await this.stop(accountId, session, async (_row, tx) => !await isThere(tx, accountId, session))
      await db.tx(async tx => {
        await store.hold(tx, accountId, session)
        if (await isThere(tx, accountId, session)) return
        const talks = await store.talksOf(tx, accountId, session)
        if (talks.length) await asks.forget(tx, accountId, talks)
        await forgetReviews(tx, accountId, session)
      })
      const askers = new Set((await store.askersOf(db, accountId, session)).map(({ main }) => main))
      for (const main of askers) await db.tx(async tx => {
        await store.hold(tx, accountId, main)
        if (await isThere(tx, accountId, session)) return
        const its = (await store.asks(tx, accountId, main)).filter(row => row.asked === session)
        await asks.drop(tx, accountId, its.map(({ run }) => run), askRefusal(CHAT_DELETED))
      })
    },
  }
}
