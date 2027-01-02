import { recordScope } from './access.ts'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { HttpError, takesUpTo, type AccountId, type MachineId, type Queryable, type Tx } from '../../platform/index.ts'
import { pageAgents } from '../../platform/pageAgents/pageAgents.ts'
import { holdsFor } from '../../platform/holders/holders.ts'
import type { Block, Criterion, PullFeedback, WorkAttempt, WorkAttemptContent, WorkFeedback, WorkOrder, WorkReview, WorkSaid, WorkTarget } from '../../../../shared/index.ts'
import { modelName } from '../machines/index.ts'
import { cannotSee, type RunView } from '../runs/index.ts'
import type { Policy, Reader, WorkspaceHandle } from '../workspace/index.ts'
import type { Builder } from './actor.ts'
import { stepOf } from './agentSteps.ts'
import { allAnswers, answersToPass } from './answers.ts'
import { errorOf, forPage, refuseAtOnce } from './attemptWords.ts'
import { builtOnAt, builtOnNow } from './builtOn.ts'
import { recordId, requestId } from './content.ts'
import { chatOf } from './askedBy.ts'
import type { Factory, Lane, WithActions } from './context.ts'
import { firstPart } from './firstPart.ts'
import { copies } from './githubReviews.ts'
import { cut, publicTitle } from './githubText.ts'
import { everHeldKey, factIn, feedbackFor, keptGuidance, NOT_CLEAR, readLogs, resultsOf } from './feedback.ts'
import { asTaken, pictureInputs, picturesOf } from './pictures.ts'
import { unmergedOf, waitsText } from './line.ts'
import { followOnto, followsPull, reading, startsOn, stillReading } from './follow.ts'
import { pullOf } from './pulls.ts'
import { bodiesOf, buildPrompt, promptIfFits, tooLong, withGithub, type Earlier } from './prompt.ts'
import { idIn, notFound } from './store.ts'
import { checkCode, type MoveCode } from './moveCode.ts'
import { isOnTheMove, staysOfChat } from './moving.ts'
import { goesOnFrom, unfinishedFor } from './unfinished.ts'
import { createSwitch, requireOn } from './switch.ts'
import { atLeast } from './version.ts'
import type { AttemptInputs } from './workOrders.ts'

const MAX_ANSWER_REQUEST = 1_000_000
const MAX_SUMMARY = 20_000
const MAX_INPUT_BYTES = 600_000
export const LISTS_FROM = [0, 2, 120] as const

export const startInput = z.object({ requestId, resolve: z.literal(true).optional(), pick: z.unknown().optional(), machine: recordId.optional(), account: recordId.optional(), model: modelName.nullish(), answer: z.string().trim().max(100_000).optional(), anyway: z.literal(true).optional(), from: z.enum(['unfinished', 'default_branch']).optional() })

const bytesOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value))

const SUBJECT_MAX = 72

const counted = (verb: string, n: number, what: string): string => (n ? `${verb} ${n} ${what}${n === 1 ? '' : 's'}` : '')

const sentence = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

const firstLine = (text: string | undefined): string | undefined => text?.split('\n').map(line => line.trim()).find(Boolean)

export function changeSubject(title: string, onto: { resolve?: true; target?: string }, asked: WorkFeedback | undefined, picked: PullFeedback | undefined): string {
  if (onto.resolve) return `Resolve the conflicts with ${onto.target ?? 'the default branch'}`
  const note = firstLine(asked?.note)
  const unmet = firstLine(asked?.unmet[0])?.replace(NOT_CLEAR, '')
  const said = note ?? (unmet && `Meet: ${unmet}`) ?? sentence([counted('answer', picked?.comments.length ?? 0, 'GitHub comment'), counted('fix', picked?.checks.length ?? 0, 'failed check')].filter(Boolean).join(' and '))
  return said ? cut(said, SUBJECT_MAX) : title
}

export const sessionOfOrder = (order: string): string => `wo-${order}`

export const attemptId = (order: string, n: number): string => `${order}:${n}`

export const branchFor = (key: string, n: number, order: string): string => `legan/${key.toLowerCase()}-attempt-${n}-${createHash('sha256').update(order).digest('hex').slice(0, 6)}`

export type Attempts = { content(accountId: AccountId, id: string, tx?: Tx): Promise<WorkAttemptContent | null> }

export function createAttemptReader(db: Queryable, records: WorkspaceHandle): Attempts {
  return {
    async content(accountId, id, tx) {
      const found = await records.get(accountId, 'workAttempts', id, tx ? { tx } : {})
      const { rows } = await (tx ?? db).query<{ body: Block[] }>('select body from factory_attempts where account_id = $1 and id = $2', [accountId, id])
      return found?.data && !found.deleted && rows[0] ? { ...found.data, id, body: rows[0].body } : null
    },
  }
}

export function attemptFields({ runs }: Pick<Factory, 'runs'>): NonNullable<Policy['whenRead']> {
  return async (tx, reader, rows) => {
    const starters = reader.person !== reader.workspace ? await runs.buildStarters(tx, reader.workspace, rows.map(row => row.id)) : null
    return new Map(rows.flatMap(row => {
      if (!row.data) return []
      return [[row, starters && starters.get(row.id) !== reader.person ? withoutPrivateAttempt(row.data) : row.data]]
    }))
  }
}

function withoutPrivateAttempt<T extends Record<string, unknown>>(data: T): T {
  const { unfinished: _unfinished, ...publicFields } = data
  return { ...publicFields, error: null } as unknown as T
}

export async function attemptFor<T extends WorkAttempt>(runs: Factory['runs'], tx: Tx, reader: Reader, attempt: T): Promise<T> {
  if (reader.person === reader.workspace || (await runs.buildStarters(tx, reader.workspace, [attempt.id])).get(attempt.id) === reader.person) return attempt
  return withoutPrivateAttempt(attempt)
}

type Outcome = Pick<WorkAttempt, 'run' | 'state' | 'evidence' | 'said' | 'summary' | 'error' | 'reason' | 'limit' | 'endedAt' | 'unfinished' | 'resumed' | 'moving'>

function saidOf({ said }: RunView, asked: readonly Criterion[]): WorkSaid | null {
  if (!said) return null
  const criteria = said.criteria.flatMap(({ n, ...rest }) => {
    const criterion = asked[n - 1]
    return criterion ? [{ id: criterion.id, ...rest }] : []
  })
  const list = { ...said, criteria }
  const { short: _short, ...lists } = list
  return Object.values(lists).some(lines => lines.length) ? list : null
}

const missingIn = ({ work }: RunView): Pick<WorkAttempt, 'resumed'> => {
  const { why, some } = (work?.action === 'build' && work.resumed) || {}
  return why ? { resumed: { why, ...(some && { some }) } } : {}
}

const outcomeOf = (run: RunView, said: WorkSaid | null = null): Outcome => ({
  run: run.id, state: run.moving?.state === 'starting' ? 'stopping' : run.state, evidence: run.evidence, summary: run.text === null ? null : firstPart(run.text, MAX_SUMMARY), error: errorOf(run), reason: run.reason, limit: run.limit, endedAt: run.endedAt, ...(said && { said }), ...(run.unfinished && { unfinished: run.unfinished }), ...missingIn(run), ...(run.moving && { moving: run.moving }),
})

export type StartAsk = Omit<z.output<typeof startInput>, 'requestId'> & { moves?: true; moveCode?: MoveCode | null }

type Written = { bodies: Block[][]; texts: string[] }
export type Prepared = { last: number | null; logs: ReadonlyMap<string, string>; written: Written | HttpError | null }

export type Read = { last: WorkAttempt | null; inputs: AttemptInputs | null }

export type BuildSession = NonNullable<ReturnType<Awaited<ReturnType<Factory['runs']['buildSessions']>>['get']>>
export type HeldBuilds = Awaited<ReturnType<Factory['runs']['holdBuilds']>> & { sessions?: ReadonlyMap<string, BuildSession> }

export const oneBuild = ({ runs, machines }: Pick<Factory, 'runs' | 'machines'>, tx: Tx, accountId: AccountId, person: AccountId, background = false): HeldBuilds => ({
  resolve: ask => runs.resolve(accountId, { kind: 'build', ...ask }, { tx, person, background }),
  owns: async asked => {
    const { machine } = await machines.followed(tx, accountId, person, { machine: asked })
    return !!await machines.usableComputer(tx, accountId, person, machine)
  },
  target: ask => machines.target(tx, accountId, person, ask),
  start: input => runs.start(accountId, input, { tx, background }),
})

export type Starts = {
  place(own: BuildSession, projectId: string, repository: string, asked: Pick<StartAsk, 'pick' | 'machine' | 'account' | 'model'>, builds: HeldBuilds): Promise<{ pick: ReturnType<Factory['runs']['readPick']>; target: WorkTarget; model: string | null }>
  read(tx: Tx, accountId: AccountId, id: string, asked?: Pick<StartAsk, 'anyway' | 'moves' | 'resolve'>): Promise<Read>
  write(accountId: AccountId, found: Read): Promise<Prepared>
  prepare(accountId: AccountId, id: string, asked?: Pick<StartAsk, 'anyway' | 'moves' | 'resolve'>): Promise<Prepared>
  start(tx: Tx, accountId: AccountId, person: AccountId, id: string, asked: StartAsk, prepared: Prepared | undefined, options?: { builds?: HeldBuilds; press?: string; by?: Builder | undefined; background?: boolean; moved?: string }): Promise<WorkAttempt>
}

export const CHANGED = 'work_order_changed'
export const TRY_AGAIN: ReadonlySet<string> = new Set([CHANGED, 'document_not_ready'])

const refusalOf = (error: unknown): HttpError => {
  if (error instanceof HttpError) return error
  throw error
}

export function createStarts({ platform, records, files, documents, machines, runs, store, orders, buildGate }: Omit<Factory, 'starts' | 'holds'>): Starts {
  const lastReviewed = async (tx: Tx, accountId: AccountId, order: WorkOrder): Promise<{ attempt: WorkAttempt; review: WorkReview; gone: boolean } | null> => {
    const failure = order.latestDelivery ? (await records.get(accountId, 'workDeliveries', order.latestDelivery, { tx }))?.data : null
    let gone = failure?.reason === 'commit_missing'
    for (let n = order.attempts; n > 0; n--) {
      const attempt = await factIn(records, tx, accountId, 'workAttempts', attemptId(order.id, n))
      const review = attempt?.review ? await factIn(records, tx, accountId, 'workReviews', attempt.review) : null
      if (attempt && review) return { attempt, review, gone }
      gone ||= attempt?.reason === 'commit_missing'
    }
    return null
  }

  const earlierFor = async (tx: Tx, accountId: AccountId, person: AccountId, order: WorkOrder, target: WorkTarget, logs: ReadonlyMap<string, string>, code?: MoveCode | null): Promise<{ earlier: Earlier; gone: boolean; here: boolean; machine: string; computer: string; commit: string | null; onto: NonNullable<WorkAttempt['onto']> | null } | null> => {
    const last = await lastReviewed(tx, accountId, order)
    if (!last) return null
    const { attempt, review, gone } = last
    const commit = code && !code.unfinished ? code.commit : attempt.evidence?.head ?? null
    const here = attempt.target.machine === target.machine || (await machines.followed(tx, accountId, person, attempt.target)).machine === target.machine
    const accepted = review.decision === 'accepted'
    const earlier = { attempt: attempt.n, accepted, summary: attempt.summary, criteria: attempt.criteria, verdicts: review.criteria, unpassed: accepted ? [] : resultsOf(attempt, logs), head: here && !gone ? commit : null }
    return { earlier, gone, here, machine: attempt.target.machine, computer: attempt.target.machineName, commit, onto: attempt.onto ?? null }
  }

  const answersFor = async (tx: Tx, accountId: AccountId, order: string, last: number, own: BuildSession, unsent: string | undefined) => {
    const before = own.last > 0 ? await factIn(records, tx, accountId, 'workAttempts', attemptId(order, own.last)) : null
    const sent = await runs.answersOf(tx, accountId, order, own.person)
    const arrived = sent.some(({ attempt, answer }) => attempt === last && answer.trim() === unsent)
    if (!last || !unsent || arrived) return allAnswers(sent, before?.answers ?? [], null)
    const question = own.last === last ? (await runs.buildOf(tx, accountId, { order, attempt: last }))?.question ?? '' : ''
    return allAnswers(sent, before?.answers ?? [], { attempt: last, question, answer: unsent, withNextBuild: true })
  }

  const read: Starts['read'] = async (tx, accountId, id, { anyway = false, moves, resolve } = {}) => {
    const order = await store.read(accountId, 'workOrders', id, tx)
    const last = order && await lastReviewed(tx, accountId, order.data as WorkOrder)
    const inputs = await orders.startAttempt(tx, accountId, id, { moves, resolve }).catch((error: unknown) => refusalOf(error) && null)
    const waits = inputs && !anyway && (await unmergedOf({ records, store }, tx, accountId, inputs.order)).length > 0
    return { last: last?.attempt ?? null, inputs: waits ? null : inputs }
  }

  const textsOf = async (accountId: AccountId, inputs: AttemptInputs): Promise<Written | HttpError> => {
    const bodies = bodiesOf(inputs)
    const [body = 0, , blueprint = 0, ...requirements] = bodies.map(bytesOf)
    return documents.markdown(accountId, bodies).then(texts => ({ bodies, texts }), (error: unknown) => {
      const refusal = refusalOf(error)
      if (refusal.code === 'document_open_timeout') return new HttpError(refusal.status, refusal.code, `It took too long to read ${inputs.order.key} with its blueprint and requirements. Try again. If it happens again, make them shorter.`)
      return refusal.status === 422 ? tooLong(inputs.order.key, { body, blueprint, requirements: requirements.reduce((sum, one) => sum + one, 0) }) : refusal
    })
  }

  const write: Starts['write'] = async (accountId, { last, inputs }) => ({
    last: last?.n ?? null,
    logs: last ? await readLogs(files, accountId, last) : new Map(),
    written: inputs && await textsOf(accountId, inputs),
  })

  const prepare: Starts['prepare'] = async (accountId, id, asked) => {
    const found = await platform.db.tx(async tx => {
      await requireOn(createSwitch(records), tx, accountId)
      await requireOn(buildGate, tx, accountId)
      return read(tx, accountId, id, asked)
    }).catch((error: unknown) => refusalOf(error) && null)
    return write(accountId, found ?? { last: null, inputs: null })
  }

  const place: Starts['place'] = async (own, projectId, repository, asked, builds) => {
    const pick = runs.readPick(asked.pick)
    const { chosen, refused } = await builds.resolve({ sessionId: own.sessionId, projectId, repository, pick, starts: true })
    refuseAtOnce(refused)
    const at = chosen ?? refused ?? asked
    const model = chosen ? chosen.model : refused ? null : asked.model ?? null
    const machine = at.machine ?? pick?.machine
    const account = at.account ?? pick?.source?.split('/')[0]
    if (machine && !account && !await builds.owns(machine)) throw new HttpError(409, machines.removed.reason, machines.removed.text)
    const answer = machine && account ? await builds.target({ machine, account, repository, model }) : null
    if (answer && !answer.target) throw new HttpError(409, answer.block.reason, answer.block.text)
    if (refused || !answer) throw new HttpError(409, refused?.reason ?? 'cannot_start', refused?.text ?? 'No computer can build this now.')
    return { pick, target: chosen?.modelChosen && model ? { ...answer.target, model } : answer.target, model }
  }

  const start: Starts['start'] = async (tx, accountId, person, id, asked, prepared, { background = false, builds = oneBuild({ runs, machines }, tx, accountId, person, background), press, by, moved } = {}) => {
    await store.askFor(tx, by, id)
    const inputs = await orders.startAttempt(tx, accountId, id, { moves: asked.moves, resolve: asked.resolve })
    await requireOn(buildGate, tx, accountId)
    const { order, n, repository, title, body, outOfScope, criteria, pins } = inputs
    const unmerged = await unmergedOf({ records, store }, tx, accountId, order)
    if (unmerged.length && !asked.anyway) throw new HttpError(409, 'work_order_waits', waitsText(order.key, unmerged))
    const own = (builds.sessions ?? await runs.buildSessions(tx, accountId, person, [id])).get(id)!
    const { pick, target, model } = await place(own, order.project, repository, asked, builds)
    const computer = await records.get(accountId, 'computers', target.machine, { tx })
    const checks = computer?.data?.repos?.find(repo => repo.key === repository)?.checks ?? []
    const lastDelivery = order.latestDelivery ? (await records.get(accountId, 'workDeliveries', order.latestDelivery, { tx }))?.data ?? null : null
    const latestAttempt = order.latestAttempt ? await factIn(records, tx, accountId, 'workAttempts', order.latestAttempt) : null
    const knownPull = lastDelivery?.pullRequest ?? null
    if (followsPull(knownPull, lastDelivery, latestAttempt) && knownPull?.state === 'merged') throw new HttpError(409, 'work_order_delivered', `Pull request #${knownPull.number} was merged. Make a new work order for more changes.`)
    const pull = followOnto(knownPull, lastDelivery, latestAttempt)
    const resolving = asked.resolve || (order.continuesResolution && (asked.moves || knownPull?.state !== 'closed'))
    if (resolving && !pull) throw new HttpError(409, 'pull_request_closed', 'Open the pull request again before resolving conflicts.')
    const onto = pull && { ...pull, ...(resolving && { resolve: true as const }) }
    if (asked.moves && resolving && (!latestAttempt?.onto?.resolve || !knownPull || !startsOn(latestAttempt.onto, knownPull))) throw new HttpError(409, 'pull_request_moved', 'The pull request changed. Build again to keep its new commits.')
    if (onto && stillReading(latestAttempt, lastDelivery, knownPull, await pullOf(tx, accountId, id))) throw new HttpError(409, 'pull_request_moved', reading(onto.number))
    const { asked: feedback, open, github: requested = [], latest: change } = await feedbackFor(records, tx, accountId, order, person)
    const answers = answersToPass(await answersFor(tx, accountId, id, n - 1, own, asked.answer))
    const found = await earlierFor(tx, accountId, person, order, target, prepared?.logs ?? new Map(), asked.moveCode)
    const fresh = asked.from === 'default_branch' || (lastDelivery?.reason === 'target_rewritten' && !!found && lastDelivery.attempt === attemptId(id, found.earlier.attempt))
    const goesOn = asked.from === 'unfinished' || asked.moveCode?.unfinished ? await unfinishedFor({ records, platform, machines, runs }, tx, accountId, person, order, target.machine, asked.moveCode) : null
    const sameStart = (held: WorkAttempt['onto'] | null) => onto && knownPull ? !!held && held.resolve === onto.resolve && startsOn(held, knownPull) : !held
    if (goesOn && !sameStart(goesOn.attempt.onto)) throw new HttpError(409, 'unfinished_gone', 'The pull request changed since this unfinished build. Start fresh to keep the current files.')
    const old = onto && machines.tooOldToFollow(target.machineName, computer?.data, !!goesOn, onto.resolve)
    if (old) throw new HttpError(409, 'runner_outdated', old)
    const landed = !!found && lastDelivery?.state === 'delivered' && lastDelivery.attempt === attemptId(id, found.earlier.attempt)
    const previous = onto && !fresh && !landed && found?.onto?.number === onto.number ? found.earlier.attempt : null
    const carry = !!previous && asked.moveCode !== null && !!found?.commit && !found.gone && sameStart(found.onto) && !machines.tooOldToFollow(target.machineName, computer?.data, true)
    const following = !!onto && !carry && !goesOn
    const before = found && (fresh || asked.moveCode === null) ? { ...found, gone: false, commit: null, earlier: { ...found.earlier, head: null } } : found
    const earlier = before && (goesOn || following ? { ...before.earlier, head: null } : before.earlier)
    const from = earlier?.head ?? null
    const written = prepared?.written
    if (written instanceof HttpError) throw written
    if (!prepared || !written || prepared.last !== (earlier?.attempt ?? null) || !isDeepStrictEqual(bodiesOf(inputs), written.bodies)) throw new HttpError(409, CHANGED, `${order.key} changed just now. Build it again.`)
    const pictures = await picturesOf({ records, files }, tx, { workspace: accountId, person }, inputs, open, cannotSee(holdsFor(platform.config, accountId), target.agent, { agents: computer?.data?.agents ?? [], os: computer?.data?.os ?? null, runnerVersion: computer?.data?.runnerVersion ?? null }, target.accountMachine !== target.machine))
    const told = { inputs, pictures, resolving: !!onto?.resolve, checks, feedback: open, answers, guidance: await keptGuidance(records, tx, accountId, order.project), questionPrefix: runs.questionPrefix, list: atLeast(computer?.data?.runnerVersion ?? null, LISTS_FROM) }
    const leftBehind = goesOn?.attempt.n ?? previous
    const fallback = onto ? { onto, ...(leftBehind && { leftBehind }) } : {}
    const kept = onto ? { keeps: onto.number } : {}
    const basePrompt = buildPrompt({ ...told, earlier, ...(from ? kept : fallback) }, written.texts)
    const reviewed = !following && before?.commit && !before.gone ? { attempt: before.earlier.attempt, commit: before.commit, branch: branchFor(order.key, before.earlier.attempt, id), machine: before.machine, computer: before.computer, ...(!before.here && { other: true as const }) } : null
    const code = following ? null : goesOn ? { attempt: goesOn.attempt.n, commit: goesOn.kept.commit, branch: branchFor(order.key, goesOn.attempt.n, id), machine: goesOn.machine, computer: goesOn.computer, unfinished: true as const, ...(!goesOn.here && { other: true as const }) } : reviewed
    const other = following ? null : goesOn
      ? { prompt: buildPrompt({ ...told, ...kept, earlier, unfinished: goesOn.attempt.n }, written.texts), noReport: false }
      : earlier && code && promptIfFits({ ...told, ...(from ? fallback : kept), earlier: { ...earlier, head: from ? null : code.commit } }, written.texts)
    const saved = await copies(tx, accountId, requested)
    const ordered = new Map(requested.flatMap(reviewId => {
      const copy = saved.get(reviewId)
      return copy ? [[reviewId, copy] as const] : []
    }))
    const { prompt, otherPrompt, github } = withGithub(basePrompt, other?.prompt ?? null, ordered)
    const missing = previous ? { attempt: previous, how: 'summary' as const } : null
    if (onto?.resolve && (goesOn || carry) && !from && !otherPrompt) throw new HttpError(409, 'commit_missing', 'The earlier resolution couldn’t reach this computer. Choose the computer that has it.')
    const builtOn = following ? missing : goesOn ? goesOnFrom(goesOn) : before && builtOnAt({ ...before, comes: !!otherPrompt, noReport: !!other?.noReport })
    const chat = await chatOf(runs, tx, by)
    const subject = !onto ? title : await everHeldKey(records, tx, accountId, id, order.attempts) ? 'Make the changes asked in review' : changeSubject(title, onto, change, change && saved.get(change.review))
    await by?.mayBuild?.(tx, { order: id, project: order.project, repository, ...(press && { press }) })
    const run = await builds.start({
      startedBy: person, openBuilds: own.openBuilds, sessionId: own.sessionId, requestId: `attempt:${attemptId(id, n)}`, projectId: order.project, title: firstPart(`${order.key} ${title}`, 200), message: `Attempt ${n}`, prompt, otherPrompt,
      pick, agent: target.agent, model, machineId: target.machine as MachineId, inputs: pictureInputs(pictures),
      work: {
        action: 'build', order: id, key: order.key, attempt: n, title: publicTitle(subject), repository, branch: branchFor(order.key, n, id), account: target.account, proxy: null,
        ...(onto && { onto }), ...(!following && { from }), ...(!goesOn && (from || otherPrompt) && earlier?.accepted && { acceptUnchanged: true }), ...(otherPrompt && code && { code }),
      },
    })
    if (asked.moveCode !== undefined) checkCode(asked.moveCode, run.work)
    const startedBy = by && stepOf(records, by)
    const attempt: WorkAttempt = {
      id: attemptId(id, n), order: id, project: order.project, n, session: run.sessionId, title, outOfScope, criteria, pins, target, repository, checks: checks.map(({ name, command }) => ({ name, command })), feedback, answers,
      ...(github && { github }),
      ...(unmerged.length && { startedBefore: unmerged.map(one => one.id) }),
      ...(onto && { onto }),
      ...(pictures.length && { pictures }),
      builtOn, review: null, ...(startedBy && { startedBy }), startedAt: run.createdAt, ...outcomeOf(run),
    }
    if (bytesOf(attempt) > MAX_INPUT_BYTES) throw tooLong(order.key, { criteria: bytesOf(criteria), feedback: bytesOf(feedback) })
    await tx.query('insert into factory_attempts (account_id, id, body, press, asked_run, asked_chat) values ($1, $2, $3, $4, $5, $6)', [accountId, attempt.id, JSON.stringify(body), press ?? null, chat?.run, chat?.session])
    if (moved) await staysOfChat(tx, accountId, moved, attempt.id)
    await orders.record(tx, accountId, { attempt })
    return attempt
  }

  return { place, read, write, prepare, start }
}

export const createFollow = ({ records, runs, orders }: Pick<Factory, 'records' | 'runs' | 'orders'>) => async (tx: Tx, accountId: AccountId, order: string, n: number): Promise<RunView | null> => {
  const { canceledAt } = await orders.lock(tx, accountId, order)
  const attempt = await factIn(records, tx, accountId, 'workAttempts', attemptId(order, n))
  const run = await runs.buildOf(tx, accountId, { order, attempt: n })
  if (!attempt || !run) return null
  const { said: _earlier, unfinished: _before, resumed: _resumed, moving: _moving, hold, ...facts } = attempt
  const kept = run.work?.action === 'build' ? run.work.resumed?.githubKept : undefined
  if (kept !== undefined && facts.github) {
    let remaining = kept
    facts.github = facts.github.map(item => {
      const count = Math.min(remaining, item.count + item.left)
      remaining -= count
      return { ...item, count, left: item.count + item.left - count }
    })
  }
  const builtOn = builtOnNow(attempt.builtOn, run)
  const pictures = asTaken(attempt.pictures, run)
  await orders.record(tx, accountId, { attempt: { ...facts, ...(pictures && { pictures }), builtOn, ...outcomeOf(run, saidOf(run, attempt.criteria)), ...(attempt.evidence?.again && { evidence: attempt.evidence }), ...(hold && run.state === 'queued' && { hold }) } })
  return canceledAt && (run.state === 'running' || run.state === 'queued' || isOnTheMove(run)) ? run : null
}

export function createAttempts({ store, requireReader, platform, records, runs, orders, attempts, actions: { builds } }: WithActions): Lane {
  const follow = createFollow({ records, runs, orders })

  return {
    async changed(accountId, { work }) {
      if (work?.action !== 'build') return
      const unwanted = await platform.db.tx(tx => follow(tx, accountId, work.order, work.attempt)).catch(error => {
        if (error instanceof HttpError && error.status === 404) return null
        throw error
      })
      if (unwanted) await runs.stop(accountId, unwanted.id)
    },
    routes(app) {
      app.post('/factory/work-orders/:id/attempts', takesUpTo(MAX_ANSWER_REQUEST), async c => {
        const { attempt } = await builds.start(await requireReader(c), idIn(c), await c.req.json())
        return c.json({ attempt: forPage(attempt, pageAgents(c)) })
      })
      app.get('/factory/attempts/:id', async c => {
        const reader = await requireReader(c)
        const id = idIn(c)
        const attempt = await store.forAction(reader, recordScope('workAttempts', id), async tx => {
          const content = await attempts.content(reader.workspace, id, tx)
          if (!content) throw notFound()
          return attemptFor(runs, tx, reader, content)
        })
        return c.json({ attempt: forPage(attempt, pageAgents(c)) })
      })
    },
  }
}
