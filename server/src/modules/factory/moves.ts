import { accessEnded, recordScope, workStillOpen } from './access.ts'
import { z } from 'zod'
import { HttpError, parseId, type MachineId, type Tx } from '../../platform/index.ts'
import type { RunMove, WorkAttempt } from '../../../../shared/index.ts'
import { modelName } from '../machines/index.ts'
import { FACTORY_ACCESS_LOST, type RunsHandle } from '../runs/index.ts'
import { attemptId, createFollow, oneBuild, TRY_AGAIN } from './attempts.ts'
import { forPage } from './attemptWords.ts'
import { recordId, requestId } from './content.ts'
import type { Factory, Lane } from './context.ts'
import { initialCode, type MoveCode } from './moveCode.ts'
import { factIn } from './feedback.ts'
import { createJoined } from './joined.ts'
import { idIn, notFound } from './store.ts'
import { createSwitch, requireOn } from './switch.ts'
import { atLeast } from './version.ts'
import { pageAgents } from '../../platform/pageAgents/pageAgents.ts'

const HANDS_OVER_FROM = [0, 2, 256]
const LOOK_EVERY_MS = 60_000
const NO_WORD_MS = 3 * 60_000
const LONGEST_MS = 7 * 24 * 60 * 60_000
const TRIES = 3
const NOT_YET: Wait = { why: 'not_yet', text: 'The next attempt couldn’t start yet. Legan tries again every minute.' }

const moveBody = z.object({ requestId, pick: z.unknown().optional(), machine: recordId.optional(), account: recordId.optional(), model: modelName.nullish(), withoutCode: z.literal(true).optional() })
const actionBody = z.object({ requestId })

type Moves = RunsHandle['buildMoves']
type Asked = Parameters<Moves['find']>[1]
type Move = NonNullable<Awaited<ReturnType<Moves['find']>>>
type Wait = NonNullable<RunMove['waits']>
type Next = { code: MoveCode | null } | { waits: Wait | null }

class MoveOver extends Error {}
class MoveChanged extends Error {}

function requireDestination(asked: { machine?: string | undefined; account?: string | undefined; model?: string | null | undefined }, target: WorkAttempt['target']): void {
  if ((asked.machine && target.machine !== asked.machine) || (asked.account && target.account !== asked.account) || (asked.model && target.model !== asked.model)) {
    throw new HttpError(409, 'target_changed', 'This build can’t move to the computer, account and model you chose. Choose again.')
  }
}

export function nextOf(move: Pick<Move, 'initial' | 'attempt' | 'fresh' | 'taken' | 'began' | 'cut' | 'unfinished' | 'endedAt'>, attempt: Pick<WorkAttempt, 'builtOn' | 'target'>, now: Date): Next {
  const { unfinished } = move
  if (move.fresh) return { code: null }
  if (!move.taken) return { code: initialCode(move.initial, attempt) }
  if (!unfinished) {
    const isLate = now.getTime() - move.endedAt.getTime() > NO_WORD_MS
    if (isLate && !move.began && !move.cut) return { code: initialCode(move.initial, attempt) }
    return { waits: isLate || move.cut ? { why: 'no_word', text: `${attempt.target.machineName} hasn’t handed over the unfinished code yet. Check that it’s on and connected.` } : null }
  }
  if ('commit' in unfinished) return { code: { attempt: move.attempt, commit: unfinished.commit, unfinished: true, saved: unfinished } }
  if (unfinished.why === 'nothing' || (unfinished.there && unfinished.why === 'runner_outdated')) return { code: initialCode(move.initial, attempt) }
  if (unfinished.there) return { waits: { why: 'not_kept', text: `The agent worked on ${attempt.target.accountMachineName}, and its files couldn’t be brought back from there, so they can’t come along.` } }
  return { waits: { why: 'not_kept', text: `${attempt.target.machineName} couldn’t keep the unfinished code, so it can’t come along.` } }
}

export function createMoves(factory: Factory): Lane {
  const { requireReader, platform, records, runs, machines, store, orders, starts, buildGate } = factory
  const { db, clock, log } = platform
  const moves = runs.buildMoves
  const follow = createFollow(factory)
  const off = createSwitch(records)
  const joined = createJoined()

  const attemptIn = (tx: Tx, accountId: Asked['accountId'], id: string) => factIn(records, tx, accountId, 'workAttempts', id)

  const start = (asked: Asked, { order: id, attempt: n, person, session, pick: requested }: Move, prepared: Awaited<ReturnType<typeof starts.prepare>>) => db.tx(async (tx): Promise<Next | null> => {
    const { accountId } = asked
    const order = await orders.lock(tx, accountId, id)
    if (!await workStillOpen(records, tx, accountId, person, order.project, asked.runId)) throw accessEnded()
    const own = (await runs.buildSessions(tx, accountId, person, [id])).get(id)!
    const held = await runs.holdBuilds(tx, accountId, person, [session, own], async () => [{ ...own, repository: order.repository ?? '', pick: requested }], { background: true })
    const sessions = await runs.buildSessions(tx, accountId, person, [id])
    const current = sessions.get(id)!
    if (current.sessionId !== own.sessionId || current.openBuilds.some(run => !own.openBuilds.some(old => old.id === run.id && old.session === run.session))) throw new MoveChanged()
    const move = await moves.find(tx, { ...asked, lock: true })
    const attempt = await attemptIn(tx, accountId, attemptId(id, n))
    if (!move || !attempt) return null
    if (order.attempts !== n) throw new HttpError(409, 'newer_attempt', `A newer attempt of ${order.key} has already started.`)
    await requireOn(off, tx, accountId)
    await requireOn(buildGate, tx, accountId)
    const next = nextOf(move, attempt, clock.now())
    if ('waits' in next) return next
    if (move.person !== person) throw new MoveChanged()
    const { pick, machine, account, picked } = move
    const place = picked ? { pick } : { machine, account }
    const started = await starts.start(tx, accountId, person, id, { ...place, model: pick.model, moveCode: next.code, anyway: true, moves: true }, prepared, { builds: { ...held, sessions }, moved: attempt.id })
    const destination = await machines.followed(tx, accountId, person, { machine })
    requireDestination({ machine: destination.machine, account, model: pick.model }, started.target)
    const ended = await moves.moved(tx, asked, move, parseId('run', started.run)!)
    if (ended === 'over') throw new MoveOver()
    if (ended === 'changed') throw new MoveChanged()
    return next
  })

  const refuse = (asked: Asked, text: string) => db.tx(tx => moves.refuse(tx, asked, text))

  const take = async (asked: Asked): Promise<void> => {
    const { accountId } = asked
    const move = await db.tx(async tx => {
      const found = await moves.find(tx, asked)
      if (!found || found.person === accountId) return found
      const order = await store.require(accountId, 'workOrders', found.order, tx)
      if (await workStillOpen(records, tx, accountId, found.person, order.data.project, asked.runId)) return found
      await moves.refuse(tx, asked, FACTORY_ACCESS_LOST.error)
      return null
    })
    if (!move) return
    if (clock.now().getTime() - move.endedAt.getTime() > LONGEST_MS) return refuse(asked, 'The unfinished code didn’t come within seven days, so nothing was started.')
    for (let left = TRIES; left > 0; left--) {
      await db.tx(tx => follow(tx, accountId, move.order, move.attempt))
      const prepared = await starts.prepare(accountId, move.order, { anyway: true, moves: true })
      try {
        const next = await start(asked, move, prepared)
        if (next && 'waits' in next) await db.tx(tx => moves.wait(tx, asked, next.waits))
        return
      } catch (error) {
        if (error instanceof MoveOver) return
        if (error instanceof MoveChanged || (error instanceof HttpError && TRY_AGAIN.has(error.code))) continue
        if (!(error instanceof HttpError) || error.status >= 500) throw error
        if (error.code === 'unfinished_out_of_reach') return db.tx(tx => moves.wait(tx, asked, { why: 'out_of_reach', text: error.message }))
        return refuse(asked, error.message)
      }
    }
    await db.tx(tx => moves.wait(tx, asked, NOT_YET))
  }

  const look = (asked: Asked): Promise<void> => take(asked).catch((error: unknown) => {
    if (error instanceof HttpError && error.status === 404) return refuse(asked, 'This work order was deleted, so nothing was started.')
    throw error
  })

  moves.on(look)

  let looking = false
  platform.every(LOOK_EVERY_MS, async () => {
    if (looking) return
    looking = true
    try {
      for (const asked of await moves.waiting()) {
        if (platform.shutdown.aborted) return
        await look(asked).then(() => db.tx(tx => moves.remind(tx, asked))).catch((error: unknown) => log.warn('factory.move_not_looked_at', { ...asked, error }))
      }
    } catch (error) {
      log.warn('factory.moves_not_looked_at', { error })
    } finally {
      looking = false
    }
  })

  const handsOver = async (tx: Tx, accountId: Asked['accountId'], ids: string[]): Promise<boolean> => {
    for (const id of ids) if (!atLeast((await records.get(accountId, 'computers', id, { tx }))?.data?.runnerVersion ?? null, HANDS_OVER_FROM)) return false
    return true
  }

  const lastAttempt = async (tx: Tx, accountId: Asked['accountId'], id: string): Promise<{ attempt: WorkAttempt; asked: Asked }> => {
    const found = await attemptIn(tx, accountId, id)
    const runId = found && parseId('run', found.run)
    if (!found || !runId) throw notFound()
    const order = await orders.lock(tx, accountId, found.order)
    if (order.attempts !== found.n) throw new HttpError(409, 'newer_attempt', 'A newer attempt has already started, so this one can’t move.')
    return { attempt: found, asked: { accountId, runId } }
  }

  const shown = async (tx: Tx, { attempt, asked: { accountId } }: Awaited<ReturnType<typeof lastAttempt>>): Promise<WorkAttempt> => {
    await follow(tx, accountId, attempt.order, attempt.n)
    return (await attemptIn(tx, accountId, attempt.id))!
  }

  const begin = async (tx: Tx, accountId: Asked['accountId'], person: Asked['accountId'], id: string, input: z.output<typeof moveBody>): Promise<WorkAttempt> => {
    await requireOn(buildGate, tx, accountId)
    const last = await lastAttempt(tx, accountId, id)
    const { attempt, asked } = last
    const own = (await runs.buildSessions(tx, accountId, person, [attempt.order])).get(attempt.order)
    if (own?.sessionId !== attempt.session) throw new HttpError(403, 'not_yours', 'Only the person who started this build can move it.')
    const { machine, account } = input
    const source = !input.pick && account && (await records.get(accountId, 'agentAccounts', account, { tx }))?.data?.source
    const before = await runs.buildOf(tx, accountId, { order: attempt.order, attempt: attempt.n })
    const named = source ? { source, machine, account, model: input.model, pickedAccount: true } : runs.readPick(input.pick)
    const isSame = !!named?.model && named.model === before?.requestedModel
    const destination = named ? { ...input, pick: isSame ? { ...named, usualModel: !before.choice?.modelChosen } : named } : input
    const { pick, target, model } = await starts.place(own, attempt.project, attempt.repository, destination, oneBuild(factory, tx, accountId, person))
    if (!input.pick) requireDestination(input, target)
    if (attempt.onto) {
      const computer = await records.get(accountId, 'computers', target.machine, { tx })
      const work = before?.work
      const answered = work?.action === 'build' && !!work.resumed
      if (answered && attempt.onto.resolve && !work.code && !work.from && !work.resumed?.waits) throw new HttpError(409, 'unfinished_gone', 'The saved resolution is missing. Resolve the conflicts again from the current branches.')
      const old = machines.tooOldToFollow(target.machineName, computer?.data, attempt.state !== 'queued' || !!attempt.builtOn || answered, attempt.onto.resolve)
      if (old) throw new HttpError(409, 'runner_outdated', old)
    }
    const { machine: holder } = await machines.followed(tx, accountId, person, attempt.target)
    const { machine: first, machineName, accountMachine, accountMachineName } = attempt.target
    await moves.begin(tx, { ...asked, person, pick }, { machine: target.machine, computer: target.machineName, agent: target.agent, account: target.account, model }, async () => {
      const isApart = accountMachine !== first
      const stays = isApart && !await handsOver(tx, accountId, [holder, accountMachine])
      if (stays && !input.withoutCode) throw new HttpError(409, 'code_stays', `The agent of this build works on ${accountMachineName}, and its files come back to ${machineName} only when it finishes. Moving it now can lose what it has written.`)
      if (!stays && holder !== target.machine) {
        const closed = await machines.code.unfinishedWay(tx, { owner: accountId, person, caller: target.machine as MachineId, holder: holder as MachineId })
        if (closed && closed.reason !== 'machine_offline') throw new HttpError(409, 'unfinished_out_of_reach', `The unfinished code can’t get to ${target.machineName}, so nothing was stopped. ${closed.error}`)
      }
    })
    return shown(tx, last)
  }

  const fresh = async (tx: Tx, accountId: Asked['accountId'], person: Asked['accountId'], id: string): Promise<WorkAttempt> => {
    const last = await lastAttempt(tx, accountId, id)
    await moves.fresh(tx, { ...last.asked, person })
    return shown(tx, last)
  }

  return {
    routes(app) {
      app.post('/factory/attempts/:id/move', async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const id = idIn(c)
        const input = moveBody.parse(await c.req.json())
        const key = `move:${id}:${records.replayKey(reader, input.requestId)}`
        const scope = recordScope('workAttempts', id)
        await store.forAction(reader, scope, async () => undefined)
        const attempt = await joined(accountId, key, () => store.onceFor(reader, scope, key, tx => begin(tx, accountId, reader.person, id, input)))
        return c.json({ attempt: forPage(attempt, pageAgents(c)) })
      })
      app.post('/factory/attempts/:id/move/fresh', async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const id = idIn(c)
        const { requestId: request } = actionBody.parse(await c.req.json())
        const key = `move-fresh:${id}:${records.replayKey(reader, request)}`
        const scope = recordScope('workAttempts', id)
        await store.forAction(reader, scope, async () => undefined)
        const attempt = await joined(accountId, key, () => store.onceFor(reader, scope, key, tx => fresh(tx, accountId, reader.person, id)))
        return c.json({ attempt: forPage(attempt, pageAgents(c)) })
      })
    },
  }
}
