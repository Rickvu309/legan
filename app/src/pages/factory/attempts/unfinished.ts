import type { Computer, PullRequest, WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import { now as clockNow } from '../kit/clock.ts'
import { dayText } from '../kit/kinds.ts'

type Attempt = Pick<WorkAttempt, 'unfinished' | 'evidence' | 'target'>

const WHY: Record<string, (computer: string) => string> = {
  nothing: () => 'It had changed no file yet.',
  change_holds_key: computer => `A change holds a key that is saved on ${computer}, so the next build can’t go on from this code. What the agent had written stays in the build’s folder there for seven days.`,
  patch_refused: () => 'It left another Git repository inside the work, so the next build can’t go on from this code.',
  tree_too_large: () => 'It changed too much for the next build to go on from it.',
  disk_full: computer => `The disk of ${computer} is nearly full, so the next build can’t go on from this code.`,
  timed_out: () => 'Keeping its unfinished code took too long, so the next build can’t go on from it.',
}

const FROM_THERE: Record<string, (computer: string) => string> = {
  nothing: () => 'It had changed no file yet.',
  change_holds_key: computer => `A change holds a key that is saved on ${computer}, so Legan didn’t bring the files back from there, and the next build can’t go on from them.`,
  patch_refused: computer => `The agent worked on ${computer}. Legan couldn’t take its changes over from there, so the next build can’t go on from them.`,
  runner_outdated: computer => `The agent worked on ${computer}. Legan there is too old to give back the files of a build that didn’t finish, so none were kept.`,
}

const fromThere = (why: string, computer: string): string =>
  (Object.hasOwn(FROM_THERE, why) ? FROM_THERE[why] : undefined)?.(computer) ?? `The agent worked on ${computer}, and its files couldn’t be brought back from there, so the next build can’t go on from them.`

export const isKept = ({ unfinished }: Pick<Attempt, 'unfinished'>, now: Date = clockNow()): boolean => !!unfinished && 'commit' in unfinished && new Date(unfinished.until) > now

export function unfinishedLine({ unfinished, evidence, target: { machine, machineName: computer, accountMachine, accountMachineName } }: Attempt): string | null {
  if (!unfinished || evidence) return null
  const { left } = unfinished
  const without = left ? ` ${left === 1 ? 'One file whose name' : `${left} files whose names`} can hold a secret ${left === 1 ? 'was' : 'were'} left out.` : ''
  if ('why' in unfinished) {
    const { why, there } = unfinished
    if (there) return `${fromThere(why, accountMachineName)}${without}`
    if (why === 'nothing' && accountMachine && accountMachine !== machine) return `The agent worked on ${accountMachineName}. Its files come back only when it finishes, so none were kept.`
    return `${(Object.hasOwn(WHY, why) ? WHY[why] : undefined)?.(computer) ?? 'Legan couldn’t keep its unfinished code, so the next build can’t go on from it.'}${without}`
  }
  return isKept({ unfinished }) ? `Its unfinished code is kept on ${computer} until ${dayText(unfinished.until)}.${without}` : 'Its unfinished code was kept for seven days. The next build can’t go on from it any more.'
}

export function goesOnFrom({ id }: Pick<WorkOrder, 'id'>, attempts: readonly WorkAttempt[], computers: readonly Pick<Computer, 'id'>[]): WorkAttempt | null {
  const gone = new Set<number>()
  for (const one of attempts.filter(({ order }) => order === id).toSorted((a, b) => b.n - a.n)) {
    if (one.evidence) return null
    if (one.builtOn?.unfinished && one.builtOn.why === 'commit_gone') gone.add(one.builtOn.attempt)
    if (isKept(one) && !gone.has(one.n)) return computers.some(computer => computer.id === one.target.machine) ? one : null
  }
  return null
}

export const startsWhere = ({ onto }: Pick<WorkAttempt, 'onto'>, pull: Pick<PullRequest, 'number' | 'head' | 'target' | 'otherBranch'> | null): boolean =>
  onto && pull ? onto.number === pull.number && onto.head === pull.head && (onto.target ? onto.target === pull.target : !pull.otherBranch) : !onto && !pull

export const leftOutNote = (kept: Pick<WorkAttempt, 'n'>): string => `The pull request changed after attempt ${kept.n} started, so the next build can’t go on from what attempt ${kept.n} had written.`

export const isStuck = (latest: Pick<WorkAttempt, 'reason' | 'builtOn'> | null): boolean => latest?.reason === 'install_failed' && latest.builtOn?.how === 'commit'

export function choiceNote(latest: WorkAttempt | null, on: WorkAttempt | null): string | null {
  const keeps = on && `Go on keeps what attempt ${on.n} had written.`
  if (isStuck(latest)) return `${keeps ?? `Build again keeps what attempt ${latest?.builtOn?.attempt} changed.`} If the install command needs a newer file from the default branch, start fresh.`
  return keeps && `${keeps} Start fresh leaves it out.`
}
