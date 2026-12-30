import { z } from 'zod'
import { HttpError, type AccountId, type Platform, type Queryable, type RunId, type Tx } from '../../platform/index.ts'
import type { MachinesHandle } from '../machines/index.ts'
import type { RunFile, RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { decide, whatOf, type Decision, type GoesOn, type MainRun, type SubRun, type Told, type What } from './decide.ts'
import type { BringHow, Brings, BroughtPart, Progress } from './fromRuns.ts'
import { createLater, LATER_TOPIC, type Later } from './later.ts'
import { hears, QUESTION_RULES } from './questions.ts'
import { requestOf, wakeId, type EveryStart, type StoppedBy, type Store } from './store.ts'
import { tell, toldOf, type ToldRow } from './told.ts'
import { beforeOf, hasWords, MOST_FILES, partsOf, wakeMessage, type Part } from './words.ts'

type Deps = { platform: Pick<Platform, 'db' | 'clock' | 'outbox' | 'log'>; store: Store; records: Pick<WorkspaceHandle, 'get'>; machines: Pick<MachinesHandle, 'fullUntil'>; runs: Pick<RunsHandle, 'start' | 'chats' | 'askPerson' | 'reportEnd'> }
type Chat = { accountId: AccountId; main: string }
type Named = { name: string; title: string; isOwnTitle: boolean }
type Seen = { person: AccountId; turns: Progress[]; subs: SubRun[]; at: ReadonlyMap<RunId, Progress>; names: ReadonlyMap<string, Named>; told: (ToldRow & { isRead: boolean })[]; decision: Decision }

const settingSchema = z.object({ subagents: z.object({ on: z.literal(true) }) })

export type Waiting = { name: string; title: string; session: string; state: 'works' | 'waits_for_place' | 'cant_start' | 'asks_main' | 'asks_you' | 'lost' | 'ended'; why?: string; until?: string; stoppedBy?: StoppedBy }
export type Waits = { subagents: Waiting[]; ready: number; goesOn: GoesOn | null; until: string | null }

const stateOf = ({ state, cause, question, askedPerson }: SubRun, what: What | null): Waiting['state'] => {
  if (what === 'asks') return question === 'person' || askedPerson ? 'asks_you' : 'asks_main'
  if (state === 'lost') return 'lost'
  if (state === 'queued') return cause === 'computer_full' ? 'waits_for_place' : cause ? 'cant_start' : 'works'
  return what ? 'ended' : 'works'
}

const shown = ({ name, title }: Named) => ({ name, title })

class NotNow extends Error {}

function countsOf(end: { state: string; reason: string | null; goesOn: boolean } | undefined): Told['counts'] {
  if (!end || end.goesOn || end.state === 'done' || end.state === 'waiting_input') return 'yes'
  return end.reason === 'withdrawn' || end.reason === 'plan_limit' ? 'no' : 'unread'
}

function askedBy(starts: readonly EveryStart[], runs: readonly Progress[]): Map<RunId, EveryStart> {
  const byRun = new Map(starts.map(start => [start.run, start]))
  const asked = new Map<RunId, EveryStart>()
  for (const [i, run] of runs.entries()) {
    const before = runs[i - 1]
    const from = byRun.get(run.runId) ?? (run.repeats ? asked.get(run.repeats as RunId) : undefined) ?? (before?.sessionId === run.sessionId && before.state === 'waiting_input' ? asked.get(before.runId) : undefined)
    if (from) asked.set(run.runId, from)
  }
  return asked
}

const partOf = ({ at, names, subs }: Seen, run: RunId, what: What, hearsWords: Part['hears']): Part => {
  const its = at.get(run)!
  const sub = subs.find(one => one.run === run)
  return { ...names.get(its.sessionId)!, what, run: its, stoppedBy: sub?.stoppedBy ?? null, asksPerson: sub?.question === 'person', hears: hearsWords }
}

function filesOf(parts: readonly Part[]): RunFile[] {
  return parts.flatMap(({ name, run, hears: how }) => {
    if (how !== 'words') return []
    const taken = new Set<string>()
    return run.files.slice(0, MOST_FILES).flatMap(({ fileId, path }) => {
      const to = `${name}/${path.split('/').at(-1)}`
      if (taken.has(to)) return []
      taken.add(to)
      return [{ fileId, path: to }]
    })
  }).slice(0, MOST_FILES)
}

function hadBefore({ told, names, subs }: Seen, run: RunId | null): BroughtPart[] {
  const had = new Set(told.filter(({ what, hasWords: words, toldIn, isRead }) => isRead && words && toldIn !== run && (what === 'done' || what === 'failed')).map(one => one.run))
  const sessions = new Set(subs.filter(sub => had.has(sub.run)).map(sub => sub.session))
  return beforeOf([...names].filter(([session]) => sessions.has(session)).map(([, named]) => named))
}

export function createWakeUp({ platform, store, records, machines, runs }: Deps) {
  const { db, clock, outbox, log } = platform
  const later = createLater(platform)

  async function isOpen(q: Queryable, { accountId, main }: Chat, tx?: Tx): Promise<boolean> {
    if (!store.on(accountId)) return false
    const options = tx ? { tx } : {}
    const setting = await records.get(accountId, 'settings', 'computer', options)
    return settingSchema.safeParse(setting?.data).success && !!(await records.get(accountId, 'agentSessions', main, options))?.data
  }

  async function mainRun(q: Queryable, chat: Chat, turns: readonly Progress[], told: readonly ToldRow[], tx?: Tx): Promise<MainRun> {
    const last = turns.at(-1)
    const now = clock.now()
    const isAtLimit = last?.state === 'failed' && last.reason === 'plan_limit'
    const known = last?.source ? [await machines.fullUntil(q, chat.accountId, { source: last.source, model: last.model }, now), (await runs.chats.limit(q, chat.accountId, last.source, now))?.resetsAt] : []
    const until = [...known, isAtLimit ? last.resetsAt : null].flatMap(at => (at ? [new Date(at)] : [])).toSorted((a, b) => b.getTime() - a.getTime())[0] ?? null
    return { isOpen: await isOpen(q, chat, tx), state: last?.state ?? 'stopped', goesOn: !!last?.goesOn && last.state !== 'waiting_input', stopAsked: !!last?.stopAsked, isWake: last?.writtenBy?.by === 'legan', waits: last?.state === 'queued' && last.cause !== null, isAtLimit, until, endedAt: last?.endedAt ?? null, isReported: told.some(({ run, what }) => run === last?.runId && what === 'reported') }
  }

  async function read(q: Queryable, chat: Chat, { tx, repeats = null, alsoAlone = false }: { tx?: Tx; repeats?: RunId | null; alsoAlone?: boolean } = {}): Promise<Seen | null> {
    const { accountId, main } = chat
    const starts = await store.every(q, accountId, main)
    const [first] = starts
    if (!first && !alsoAlone) return null
    const firsts = [...new Map(starts.toReversed().map(start => [start.session, start])).values()].toReversed()
    const all = await runs.chats.progress(q, accountId, [main, ...firsts.map(({ session }) => session)])
    const cleanRuns = new Set(all.filter(({ isClean }) => isClean).map(({ runId }) => runId))
    const names = new Map(firsts.map(({ session, title, run, number }) => [session, { name: `A${number}`, title, isOwnTitle: cleanRuns.has(run) }]))
    const turns = all.filter(({ sessionId }) => sessionId === main)
    const order = [...names.keys()]
    const parts = all.filter(({ sessionId }) => sessionId !== main).toSorted((a, b) => order.indexOf(a.sessionId) - order.indexOf(b.sessionId))
    const written = (await toldOf(q, accountId, main)).filter(({ toldIn }) => !repeats || toldIn !== repeats)
    const ends = await runs.chats.endsOf(q, accountId, [...new Set(written.flatMap(({ toldIn }) => toldIn ?? []))])
    const countsIn = (run: RunId | null) => countsOf(run ? ends.get(run) : undefined)
    const told = written.filter(({ toldIn }) => !toldIn || !ends.get(toldIn)?.asksWhat).map(row => ({ ...row, isRead: countsIn(row.toldIn) === 'yes' }))
    const asked = askedBy(starts, parts)
    const byRun = new Map(starts.map(start => [start.run, start]))
    const newest = new Map(parts.map(run => [run.sessionId, run.runId]))
    const subs = parts.map((run, i): SubRun => {
      const own = told.filter(one => one.run === run.runId)
      const from = asked.get(run.runId)
      const isByMain = run.writtenBy?.by === 'agent'
      const earlier = parts.slice(0, i).flatMap(({ sessionId, question }) => (sessionId === run.sessionId && question ? [question] : []))
      return {
        run: run.runId, session: run.sessionId, state: run.state, isNewest: newest.get(run.sessionId) === run.runId, isAsked: !!from, each: !!from?.each, cause: run.cause, createdAt: run.createdAt, lostAt: run.lostAt,
        waitsSince: own.find(({ what }) => what === 'waits')?.at ?? null,
        stoppedBy: byRun.get(run.runId)?.stoppedBy ?? null,
        question: run.state !== 'waiting_input' ? null : isByMain ? hears({ question: run.question ?? '', isByLegan: run.asksWhat, earlier }) : 'person',
        askedPerson: !isByMain || own.some(({ what }) => what === 'asked_person'),
        endedAt: run.endedAt,
        isReported: own.some(({ what }) => what === 'reported'),
        isHeld: own.some(({ what }) => what === 'held'),
        told: own.flatMap(({ what, toldIn }) => (what === 'held' || what === 'asked_person' || what === 'waits' || what === 'reported' ? [] : [{ what, counts: countsIn(toldIn) }])),
      }
    })
    const decision = decide(await mainRun(q, chat, turns, told, tx), subs, clock.now())
    const person = first?.startedBy ?? turns.at(-1)?.person
    if (!person) return null
    return { person, turns, subs, at: new Map(all.map(run => [run.runId, run])), names, told, decision }
  }

  const brings: Brings = {
    looks: about => looksFor(about),
    rules: QUESTION_RULES,
    async ready(q, { accountId, sessionId, repeats }, how: BringHow) {
      const seen = await read(q, { accountId, main: sessionId }, { repeats })
      if (!seen) return null
      const items = seen.decision.ready.map(({ run, what }) => ({ run, what, hears: !hasWords(what) || seen.at.get(run)!.isClean || how === 'all' ? 'words' as const : how === 'keep_the_web' ? 'later' as const : 'never' as const }))
      const parts = items.map(({ run, what, hears: words }) => partOf(seen, run, what, words))
      return {
        rows: items.map(({ run, what, hears: words }) => ({ run, what: words === 'later' ? 'held' : what, hasWords: words === 'words' })),
        carries: items.flatMap(({ run, what, hears: words }) => (hasWords(what) && words === 'words' ? [run] : [])),
        files: filesOf(parts),
        parts: partsOf(parts),
        before: hadBefore(seen, null),
        heldBack: items.some(({ hears: words }) => words === 'later'),
      }
    },
    hold: (tx, { accountId, sessionId }) => store.hold(tx, accountId, sessionId),
    told: (tx, { accountId, sessionId }, run, rows) => tell(tx, accountId, sessionId, run, rows, clock.now()),
    async again(q, accountId, sessionId, run) {
      const seen = await read(q, { accountId, main: sessionId })
      if (!seen) return { parts: [], before: [] }
      const order = seen.subs.map(sub => sub.run)
      const parts = partsOf(seen.told.toSorted((a, b) => order.indexOf(a.run) - order.indexOf(b.run)).flatMap(({ run: sub, what, toldIn, hasWords: words }) => {
        const its = seen.at.get(sub)
        if (toldIn !== run || !its || what === 'asked_person' || what === 'waits' || what === 'reported') return []
        const now = what === 'held' ? whatOf(seen.subs.find(one => one.run === sub)!, clock.now()) : what
        return now ? [partOf(seen, sub, now, what === 'held' ? 'later' : words ? 'words' : 'never')] : []
      }))
      return { parts, before: hadBefore(seen, run) }
    },
    async concerns(q, accountId, sessionId) {
      return store.kinOf(q, accountId, sessionId)
    },
  }

  async function wake(chat: Chat, seen: Seen): Promise<void> {
    const { accountId, main } = chat
    const baseOf = ({ turns, decision }: Seen) => turns.at(decision.withdraw ? -2 : -1)
    const base = baseOf(seen)
    const last = seen.turns.at(-1)
    if (!base || !last) return
    const times = await runs.chats.withdrawnAfter(db, accountId, main, base.runId) + Number(seen.decision.withdraw)
    const { person } = seen
    const requestRun = requestOf({ runId: last.runId, requestId: last.requestId })
    const request = await runs.chats.asker(db, accountId, requestRun)
    const isOwn = request?.sessionId === main && request.person === person
    const chosen: string[] = []
    for (const id of isOwn ? request.chosen : []) if ((await records.get(accountId, 'documents', id))?.data) chosen.push(id)
    await runs.start(accountId, {
      sessionId: main, requestId: wakeId(requestRun, times ? `${base.runId}:${times}` : base.runId), message: wakeMessage(seen.decision.ready), startedBy: person, writtenBy: { by: 'legan' },
      kind: base.kind === 'document' ? 'document' : 'chat', issueId: base.issueId, documentId: base.documentId, projectId: base.projectId, sources: chosen, chosen,
    }, {
      still: async tx => {
        await store.hold(tx, accountId, main)
        const now = await read(tx, chat, { tx })
        if (!now?.decision.start || baseOf(now)?.runId !== base.runId) throw new NotNow()
      },
    })
  }

  async function ask(chat: Chat): Promise<void> {
    await db.tx(async tx => {
      await store.hold(tx, chat.accountId, chat.main)
      const open = (await read(tx, chat, { tx }))?.decision.askPerson ?? []
      for (const run of open) await runs.askPerson(tx, chat.accountId, run)
      await tell(tx, chat.accountId, chat.main, null, open.map(run => ({ run, what: 'asked_person', hasWords: true })), clock.now())
    })
  }

  async function report(chat: Chat, alsoAlone = false): Promise<void> {
    const { accountId, main } = chat
    await db.tx(async tx => {
      await store.hold(tx, accountId, main)
      const seen = await read(tx, chat, { tx, alsoAlone })
      const last = seen?.turns.at(-1)
      if (!last || !seen?.decision.report || !(await records.get(accountId, 'agentSessions', main, { tx }))?.data) return
      await runs.reportEnd(tx, accountId, last.runId)
      const news = new Set([last.runId, ...seen.decision.ready.map(({ run }) => run)])
      await tell(tx, accountId, main, null, [...news].map(run => ({ run, what: 'reported', hasWords: false })), clock.now())
    })
  }

  async function look(accountId: AccountId, sessionId: string, alsoAlone = false): Promise<void> {
    const chat = { accountId, main: await store.mainOf(db, accountId, sessionId) ?? sessionId }
    const seen = await read(db, chat, { alsoAlone })
    if (!seen) return
    const { decision: { start, askPerson, lookAt } } = seen
    if (lookAt) await db.tx(tx => later.add(tx, accountId, chat.main, lookAt))
    if (askPerson.length) await ask(chat)
    if (!start) return seen.decision.report ? report(chat, alsoAlone) : undefined
    await wake(chat, seen).catch((error: unknown) => {
      if (error instanceof NotNow) return
      if (!(error instanceof HttpError) || error.status >= 500) throw error
      log.warn('subagents.not_woken', { code: error.code })
      return report(chat)
    })
  }

  async function looksFor({ accountId, sessionId, waits: hindered }: Parameters<Brings['looks']>[0]): Promise<void> {
    const main = hindered && await store.mainOf(db, accountId, sessionId)
    if (main) await db.tx(tx => tell(tx, accountId, main, null, [{ run: hindered.run, what: 'waits', hasWords: false }], new Date(hindered.since)))
    return look(accountId, sessionId)
  }

  async function waits(accountId: AccountId, person: AccountId, main: string): Promise<Waits | null> {
    const seen = await read(db, { accountId, main })
    if (!seen || seen.person !== person) return null
    const { decision: { ready, goesOn, until } } = seen
    const subagents = seen.subs.filter(sub => sub.isNewest).map((sub): Waiting => {
      const { state, waits: why, resetsAt } = seen.at.get(sub.run)!
      return { session: sub.session, ...shown(seen.names.get(sub.session)!), state: stateOf(sub, whatOf(sub, clock.now())), ...(state === 'queued' && why && { why }), ...(resetsAt && { until: resetsAt }), ...(sub.stoppedBy && { stoppedBy: sub.stoppedBy }) }
    })
    return { subagents, ready: ready.filter(({ what }) => what === 'done' || what === 'failed').length, goesOn, until: until?.toISOString() ?? null }
  }

  async function questionFor(q: Queryable, chat: Chat, session: string): Promise<SubRun['question']> {
    const seen = await read(q, chat)
    return seen?.subs.find(sub => sub.session === session && sub.isNewest)?.question ?? null
  }

  return {
    waits,
    questionFor,
    brings,
    look,
    later,
    read,
    listen() {
      outbox.on<Later>(LATER_TOPIC, async ({ payload }) => {
        const { accountId, sessionId, at } = payload
        if (later.isDue(payload)) return look(accountId, sessionId)
        await db.tx(tx => later.add(tx, accountId, sessionId, new Date(at)))
      })
    },
  }
}
