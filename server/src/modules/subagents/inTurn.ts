import type { Platform, RunId, Tx } from '../../platform/index.ts'
import type { RunsHandle, RunState } from '../runs/index.ts'
import { WROTE } from './askText.ts'
import { keepTold, partOf as callPart, toldBefore } from './calls.ts'
import type { Ready, What } from './decide.ts'
import { isDeleted } from './deleted.ts'
import type { PersonWrote } from './fromRuns.ts'
import { goOnNow } from './goesOn.ts'
import type { Holding } from './keys.ts'
import { ANSWER_WAIT_MS } from './limits.ts'
import { SESSION, type Store } from './store.ts'
import { closed } from './tools.ts'
import { askedLast, isInLine, partOf, rowsFor, workingOf, type Seen, type WakeUp } from './wake.ts'
import { isEnd } from './workEnds.ts'
import { bringsAny, partsOf, type Part } from './words.ts'

type Deps = { platform: Pick<Platform, 'db' | 'clock' | 'log' | 'shutdown'>; store: Pick<Store, 'hold'>; runs: Pick<RunsHandle, 'asks' | 'outsideFor' | 'search'>; wakeUp: Pick<WakeUp, 'read' | 'readable' | 'brings'>; waitMs?: number }
export type After = { state: RunState; goes: boolean; isInLine: boolean }
export type Stayed = { text: string; after: ReadonlyMap<string, After> }
export type Stay = { sessions: readonly string[]; each: boolean; since: Date }
export type InTurn = {
  before(held: Holding): Promise<string | null>
  stay(held: Holding, asked: Stay, sent: (stayed: Stayed) => string, signal: AbortSignal): Promise<string>
}

const GIVEN: ReadonlySet<What> = new Set(['done', 'failed', 'stopped', 'asks'])
const EARLY: ReadonlySet<What> = new Set(['failed', 'asks'])
const NEXT = 'End your turn when you have nothing else to do.'
const STILL = `This call waited for up to ${ANSWER_WAIT_MS / 1000} seconds, and the work still goes on.`
const CLOSED = 'This chat can’t use sub-agents any more, so this call ended, and what they find comes with the person’s next message.'

type Look = { isOver: boolean; why: string | null; after: ReadonlyMap<string, After> }

const nameIn = ({ names }: Seen, session: string): string => names.get(session)?.name ?? 'A sub-agent'

function readyIn(seen: Seen, now: Date): Ready[] {
  const goesOn = new Set(goOnNow(seen, now))
  return seen.decision.ready.filter(({ run, session, what }) => session.startsWith(SESSION) && GIVEN.has(what) && !goesOn.has(run))
}

function lookAt(seen: Seen, { sessions, each }: Pick<Stay, 'sessions' | 'each'>, now: Date): Look {
  const goesOn = new Set(goOnNow(seen, now))
  const news = new Map(readyIn(seen, now).map(({ run, what }) => [run, what]))
  const { isOpen } = seen.main
  const all = sessions.map(session => {
    const sub = askedLast(seen, session)
    const isAgain = !!sub && goesOn.has(sub.run)
    const isGoing = isAgain || (!!sub && !isEnd(sub.state) && sub.state !== 'waiting_input')
    return { session, sub, isGoing, isStuck: sub?.state === 'lost' || (sub?.state === 'queued' && sub.cause !== null), what: sub && news.get(sub.run), state: isAgain ? 'running' as const : sub?.state ?? 'stopped' as const }
  })
  const after = new Map(all.map(({ session, sub, isGoing, state }) => [session, { state, goes: isOpen && isGoing, isInLine: isOpen && sub?.state === 'queued' && isInLine(sub.run) }]))
  if (!isOpen) return { isOver: false, why: CLOSED, after }
  const isOver = all.every(({ isGoing }) => !isGoing) || all.some(({ what }) => !!what && (each || EARLY.has(what)))
  const stuck = all.find(({ isStuck }) => isStuck)
  const why = isOver || !stuck ? null : stuck.state === 'lost'
    ? `${nameIn(seen, stuck.session)} has lost contact with its computer, so this call didn’t wait for it.`
    : `${nameIn(seen, stuck.session)} can’t start right now, so this call didn’t wait for it.`
  return { isOver, why, after }
}

const keptAt = (held: Holding): Holding => callPart(held, 'stayed')

type One = { run: RunId; session: string; what: What; hears: Part['hears']; part: Part; isPersons: boolean; hasFiles: boolean }

const asksPerson = (name: string, now: string): string => `${name} ${now}asks something that only the person can answer, and they see the question. Don’t answer for them. ${NEXT}`

function earlierSays(name: string, count: number, isLast: boolean): string {
  const [turns, its] = count > 1 ? [`${count} earlier turns`, 'them'] : ['An earlier turn', 'it']
  return `${turns} of ${name} also ended. What came of ${its} can’t be given in this turn. You get news of ${its} with your next turn.${isLast ? ` ${NEXT}` : ''}`
}

function restSays(seen: Seen, session: string, one: One | undefined, hasEarlier: boolean): string {
  const name = nameIn(seen, session)
  const now = hasEarlier ? 'now ' : ''
  const ended = `${name} has ended${hasEarlier ? ' its newest turn' : ''}`
  if (!one) {
    const sub = askedLast(seen, session)
    if (!sub || isDeleted(sub.run)) return `${name} isn’t there any more.`
    if (sub.state === 'waiting_input') return sub.question === 'person' ? asksPerson(name, '') : `${name} still waits for the answer to its question. Legan told you about it before.`
    if (sub.state === 'stopped' && sub.stoppedBy !== null) return `${name} was stopped.`
    return `Legan gave you the ${hasEarlier ? 'newest ' : ''}result of ${name} before. If you don’t have it, read it with read_chat and the name ${name}.`
  }
  if (one.isPersons) return asksPerson(name, now)
  if (one.what === 'asks') return one.hears === 'later'
    ? `${name} ${now}asks something, but its question holds text from someone else, and this turn may use the web. You get the question with your next turn, which can’t use the web. ${NEXT}`
    : `${name} ${now}asks something, but its question can’t be given in this turn. You get news of it with your next turn. ${NEXT}`
  if (one.hears !== 'words' && one.hears !== 'later') return `${ended}, but its words can’t be given in this turn. You get news of it with your next turn. ${NEXT}`
  if (one.hasFiles) return `${ended} and made files. Its answer and files come with your next turn. ${NEXT}`
  return `${ended}, but its words hold text from someone else, and this turn may use the web. They come with your next turn, which can’t use the web. ${NEXT}`
}

export function createInTurn({ platform: { db, clock, log, shutdown }, store, runs: { asks, outsideFor, search }, wakeUp, waitMs = ANSWER_WAIT_MS }: Deps): InTurn {
  async function take(tx: Tx, held: Holding, asked: Stay): Promise<Stayed | null> {
    const { workspace: accountId, person, session: main, runId, outside, agent } = held
    const found = await wakeUp.read(tx, { accountId, main }, { tx })
    const now = clock.now()
    if (!found) throw closed()
    const { isOver, after } = lookAt(found, asked, now)
    if (!isOver) return null
    const ready = readyIn(found, now)
    const documentId = found.turns.find(turn => turn.runId === runId)?.documentId ?? null
    const { seen, hears } = await wakeUp.readable(found, ready.map(({ run }) => run), { accountId, person, documentId }, tx)
    const inNext = agent && outsideFor(accountId).holds(agent) ? 'all' as const : 'what_it_may_read' as const
    const all = ready.map(({ run, session, what }): One => {
      const here = hears(run, what, outside ? inNext : 'keep_the_web')
      const its = here === 'later' && hears(run, what, inNext) === 'never' ? 'never' : here
      const part = partOf(seen, run, what, its)
      return { run, session, what, part, hears: its, isPersons: what === 'asks' && part.asksPerson, hasFiles: what !== 'asks' && part.run.files.length > 0 }
    })
    const given = all.filter(one => !one.isPersons && (one.hears === 'never' || (one.hears === 'words' && !one.hasFiles)))
    const brought = new Set(given.flatMap(({ run, hears: its, part }) => (its === 'words' && bringsAny(part) ? [run] : [])))
    if (given.length) {
      if (!(await search.saw(tx, accountId, runId, { shown: false, texts: [...brought], chats: [] }))) throw closed()
      await wakeUp.brings.told(tx, { accountId, sessionId: main, person, documentId, repeats: null }, runId, rowsFor(seen, given, brought))
    }
    const rest = [...new Set([...asked.sessions, ...given.map(({ session }) => session)])].flatMap(session => {
      const last = askedLast(seen, session)?.run
      const its = given.filter(one => one.session === session)
      const newest = all.find(({ run }) => run === last)
      const isSaid = !asked.sessions.includes(session) || after.get(session)?.goes || its.some(({ run, part }) => run === last || (!newest && part.isUnread))
      const earlier = all.filter(one => one.session === session && one.part.isEarlier && !given.includes(one)).length
      return [...(earlier ? [earlierSays(nameIn(seen, session), earlier, !!isSaid)] : []), ...(isSaid ? [] : [restSays(seen, session, newest, its.length > 0)])]
    })
    return { text: [given.length > 0 && search.brought([...partsOf(given.map(({ part }) => part)), ...workingOf(seen)]), ...rest].filter(Boolean).join('\n\n'), after }
  }

  return {
    before: held => toldBefore(db, keptAt(held)),

    async stay(held, asked, sent, signal) {
      const { workspace: accountId, session: main, runId } = held
      const left = Math.max(0, waitMs - (clock.now().getTime() - asked.since.getTime()))
      const ends = AbortSignal.any([signal, shutdown, AbortSignal.timeout(left)])
      const isDone = new AbortController()
      const hears = new AbortController()
      let wrote: PersonWrote | null = null
      let last: Look | null = null
      const without = (text: string): string => sent({ text, after: last?.after ?? new Map() })
      const hear = async () => {
        try {
          wrote = await asks.personWrites(accountId, runId, asked.since, AbortSignal.any([ends, isDone.signal]))
          if (wrote) hears.abort()
        } catch (error) {
          log.warn('subagents.person_not_heard', { error: error instanceof Error ? error.message : String(error) })
        }
      }
      const look = async (): Promise<Look> => {
        const seen = await wakeUp.read(db, { accountId, main })
        if (!seen) throw closed()
        last = lookAt(seen, asked, clock.now())
        return last
      }
      const until = AbortSignal.any([ends, hears.signal])
      void hear()
      try {
        for (;;) {
          const found = await asks.until(asked.sessions, until, async () => {
            const now = await look()
            return now.isOver || now.why ? now : null
          })
          if (shutdown.aborted) return without(STILL)
          const now = found ?? await look()
          if (!now.isOver) return without(now.why ?? (wrote ? WROTE[wrote] : STILL))
          const told = await db.tx(async tx => {
            await store.hold(tx, accountId, main)
            const before = await toldBefore(tx, keptAt(held))
            if (before !== null) return before
            if (signal.aborted) return without('')
            const taken = await take(tx, held, asked)
            if (!taken) return null
            const text = sent(taken)
            await keepTold(tx, keptAt(held), text)
            return text
          })
          if (told !== null) return told
        }
      } finally {
        isDone.abort()
      }
    },
  }
}
