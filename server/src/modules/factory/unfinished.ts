import type { WorkAttempt, WorkBuiltOn, WorkOrder } from '../../../../shared/index.ts'
import { HttpError, type AccountId, type MachineId, type Tx } from '../../platform/index.ts'
import type { Factory } from './context.ts'
import type { MoveCode } from './moveCode.ts'
import { factIn } from './feedback.ts'

type Kept = Extract<NonNullable<WorkAttempt['unfinished']>, { commit: string }>
export type Unfinished = { attempt: WorkAttempt; kept: Kept; here: boolean; machine: string; computer: string }

export const keptOf = ({ unfinished }: Pick<WorkAttempt, 'unfinished'>, now: Date): Kept | null =>
  unfinished && 'commit' in unfinished && new Date(unfinished.until) > now ? unfinished : null

async function newestKept({ records, platform }: Pick<Factory, 'records' | 'platform'>, tx: Tx, accountId: AccountId, order: WorkOrder): Promise<{ attempt: WorkAttempt; kept: Kept } | null> {
  const gone = new Set<number>()
  for (let n = order.attempts; n > 0; n--) {
    const attempt = await factIn(records, tx, accountId, 'workAttempts', `${order.id}:${n}`)
    if (!attempt || attempt.evidence) return null
    if (attempt.builtOn?.unfinished && attempt.builtOn.why === 'commit_gone') gone.add(attempt.builtOn.attempt)
    const kept = keptOf(attempt, platform.clock.now())
    if (kept && !gone.has(n)) return { attempt, kept }
  }
  return null
}

async function exactKept({ records, platform, runs }: Pick<Factory, 'records' | 'platform' | 'runs'>, tx: Tx, accountId: AccountId, order: WorkOrder, code: MoveCode) {
  const attempt = await factIn(records, tx, accountId, 'workAttempts', `${order.id}:${code.attempt}`)
  if (!attempt) return null
  const unfinished = code.saved ?? await runs.keptCode(tx, accountId, { order: order.id, attempt: code.attempt }, code.commit)
  const kept = unfinished && keptOf({ unfinished }, platform.clock.now())
  return kept?.commit === code.commit ? { attempt, kept } : null
}

export async function unfinishedFor(factory: Pick<Factory, 'records' | 'platform' | 'machines' | 'runs'>, tx: Tx, accountId: AccountId, person: AccountId, order: WorkOrder, target: string, code?: MoveCode | null): Promise<Unfinished> {
  const found = code ? await exactKept(factory, tx, accountId, order, code) : await newestKept(factory, tx, accountId, order)
  const machine = found && (await factory.machines.followed(tx, accountId, person, found.attempt.target)).machine
  if (!found || !machine || !await factory.machines.usableComputer(tx, accountId, person, machine)) throw new HttpError(409, 'unfinished_gone', `The unfinished code of ${order.key} is no longer there. Start fresh.`)
  if (!code && found.attempt.n === order.attempts && await factory.runs.stillSaves(tx, accountId, { order: order.id, attempt: order.attempts })) throw new HttpError(409, 'unfinished_saving', `${found.attempt.target.machineName} is still saving the code of this build. Try again in a moment.`)
  const here = machine === target
  const closed = here ? null : await factory.machines.code.unfinishedWay(tx, { owner: accountId, person, caller: target as MachineId, holder: machine as MachineId })
  if (closed) throw new HttpError(409, 'unfinished_out_of_reach', `The unfinished code of attempt ${found.attempt.n} can’t get to the computer you chose. ${closed.error}`)
  return { ...found, here, machine: found.attempt.target.machine, computer: found.attempt.target.machineName }
}

export const goesOnFrom = ({ attempt: { n: attempt }, here, computer }: Unfinished): WorkBuiltOn =>
  here ? { attempt, how: 'commit', unfinished: true } : { attempt, how: 'summary', computer, coming: true, unfinished: true }
