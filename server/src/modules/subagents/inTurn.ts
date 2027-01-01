import type { Platform, Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import { WROTE } from './askText.ts'
import { keepTold, partOf as callPart, toldBefore } from './calls.ts'
import type { Ready, What } from './decide.ts'
import type { PersonWrote } from './fromRuns.ts'
import { goOnNow } from './goesOn.ts'
import type { Holding } from './keys.ts'
import { ANSWER_WAIT_MS } from './limits.ts'
import { SESSION, type Store } from './store.ts'
import { closed } from './tools.ts'
import { partOf, rowsFor, workingOf, type Seen, type WakeUp } from './wake.ts'
import { bringsAny, partsOf } from './words.ts'

type Deps = { platform: Pick<Platform, 'db' | 'clock' | 'log' | 'shutdown'>; store: Pick<Store, 'hold'>; runs: Pick<RunsHandle, 'asks' | 'search'>; wakeUp: Pick<WakeUp, 'read' | 'readable' | 'brings'>; waitMs?: number }
export type Stayed = { text: string; hasResult: boolean }
export type Stay = { sessions: readonly string[]; each: boolean; since: Date }
export type InTurn = {
  before(held: Holding): Promise<string | null>
  stay(held: Holding, asked: Stay, sent: (stayed: Stayed) => string, signal: AbortSignal): Promise<string>
}

const GIVEN: ReadonlySet<What> = new Set(['done', 'failed', 'stopped', 'asks'])
const EARLY: ReadonlySet<What> = new Set(['failed', 'asks'])
const NEXT = 'End your turn when you have nothing else to do.'
const STILL = `This call waited for up to ${ANSWER_WAIT_MS / 1000} seconds, and the work still goes on.`

type Look = { isOver: boolean; why: string | null }

const nameIn = ({ names }: Seen, session: string): string => names.get(session)?.name ?? 'A sub-agent'
const newestOf = ({ subs }: Seen, session: string) => subs.findLast(sub => sub.session === session && sub.isNewest)

function readyIn(seen: Seen, now: Date): Ready[] {
  const goesOn = new Set(goOnNow(seen, now))
  return seen.decision.ready.filter(({ run, session, what }) => session.startsWith(SESSION) && GIVEN.has(what) && !goesOn.has(run))
}

function lookAt(seen: Seen, { sessions, each }: Pick<Stay, 'sessions' | 'each'>, now: Date): Look {
  const goesOn = new Set(goOnNow(seen, now))
  const ready = readyIn(seen, now)
  const all = sessions.map(session => {
    const sub = newestOf(seen, session)
    const isStuck = sub?.state === 'lost' || (sub?.state === 'queued' && sub.cause !== null)
    const isGoing = isStuck || sub?.state === 'queued' || (!!sub && (goesOn.has(sub.run) || seen.decision.working.includes(session)))
    return { session, sub, isStuck, isGoing, news: ready.filter(one => one.session === session && one.run === sub?.run) }
  })
  const isOver = all.every(({ isGoing }) => !isGoing) || all.some(({ news }) => news.some(({ what }) => each || EARLY.has(what)))
  const stuck = all.find(({ isStuck }) => isStuck)
  const why = isOver || !stuck ? null : stuck.sub!.state === 'lost'
    ? `${nameIn(seen, stuck.session)} has lost contact with its computer, so this call didn’t wait for it.`
    : `${nameIn(seen, stuck.session)} can’t start right now, so this call didn’t wait for it.`
  return { isOver, why }
}

const keptAt = (held: Holding): Holding => callPart(held, 'stayed')

function restSays(seen: Seen, session: string, one: { isPersons: boolean; hasFiles: boolean; hears: string } | undefined): string {
  const name = nameIn(seen, session)
  if (!one) {
    const sub = newestOf(seen, session)
    if (!sub) return `${name} isn’t there any more.`
    if (sub.state === 'stopped' && sub.stoppedBy === 'main_agent') return `${name} was stopped.`
    return `Legan gave you the result of ${name} before. If you don’t have it, read it with read_chat and the name ${name}.`
  }
  if (one.isPersons) return `${name} asks something that only the person can answer, and they see the question. Don’t answer for them. ${NEXT}`
  if (one.hasFiles) return `${name} has ended and made files. Its answer and files come with your next turn. ${NEXT}`
  if (one.hears === 'later') return `${name} has ended, but its words hold text from someone else, and this turn may use the web. They come with your next turn, which can’t use the web. ${NEXT}`
  return `${name} has ended, but its words can’t be given in this turn. You get news of it with your next turn. ${NEXT}`
}

export function createInTurn({ platform: { db, clock, log, shutdown }, store, runs: { asks, search }, wakeUp, waitMs = ANSWER_WAIT_MS }: Deps): InTurn {
  async function take(tx: Tx, held: Holding, asked: Stay): Promise<Stayed | null> {
    const { workspace: accountId, person, session: main, runId, outside } = held
    const found = await wakeUp.read(tx, { accountId, main }, { tx })
    const now = clock.now()
    if (!found) throw closed()
    if (!lookAt(found, asked, now).isOver) return null
    const ready = readyIn(found, now)
    const documentId = found.turns.find(turn => turn.runId === runId)?.documentId ?? null
    const { seen, hears } = await wakeUp.readable(found, ready.map(({ run }) => run), { accountId, person, documentId }, tx)
    const all = ready.map(({ run, session, what }) => {
      const part = partOf(seen, run, what, hears(run, what, outside ? 'all' : 'keep_the_web'))
      return { run, session, what, part, hears: part.hears, isPersons: what === 'asks' && part.asksPerson, hasFiles: what !== 'asks' && part.run.files.length > 0 }
    })
    const given = all.filter(one => one.hears === 'words' && !one.isPersons && !one.hasFiles)
    const brought = new Set(given.flatMap(({ run, part }) => (bringsAny(part) ? [run] : [])))
    if (given.length) {
      if (!(await search.saw(tx, accountId, runId, { shown: false, texts: [...brought], chats: [] }))) throw closed()
      await wakeUp.brings.told(tx, { accountId, sessionId: main, person, documentId, repeats: null }, runId, rowsFor(seen, given, brought))
    }
    const isGiven = new Set(given.map(({ session }) => session))
    const going = new Set(seen.decision.working)
    const rest = asked.sessions.filter(session => !isGiven.has(session) && !going.has(session)).map(session => restSays(seen, session, all.find(one => one.session === session)))
    return { text: [given.length > 0 && search.brought([...partsOf(given.map(({ part }) => part)), ...workingOf(seen)]), ...rest].filter(Boolean).join('\n\n'), hasResult: given.length > 0 }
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
        return lookAt(seen, asked, clock.now())
      }
      const until = AbortSignal.any([ends, hears.signal])
      void hear()
      try {
        for (;;) {
          const found = await asks.until(asked.sessions, until, async () => {
            const now = await look()
            return now.isOver || now.why ? now : null
          })
          if (shutdown.aborted) return sent({ text: STILL, hasResult: false })
          const now = found ?? await look()
          if (!now.isOver) return sent({ text: now.why ?? (wrote ? WROTE[wrote] : STILL), hasResult: false })
          const told = await db.tx(async tx => {
            await store.hold(tx, accountId, main)
            const before = await toldBefore(tx, keptAt(held))
            if (before !== null) return before
            if (signal.aborted) return sent({ text: '', hasResult: false })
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
