import type { WorkAttempt } from '../../../../../shared/index.ts'

const WHY: Record<string, (computer: string) => string> = {
  no_word: computer => `${computer} didn’t save it in time`,
  expired: () => 'it was kept for only seven days',
  commit_gone: computer => `${computer} no longer has it`,
  commit_missing: computer => `${computer} no longer has it`,
  runner_outdated: computer => `Legan on ${computer} is too old to save it`,
  runner_outdated_pull: computer => `Legan on ${computer} is too old to take it along to a pull request`,
  change_holds_key: computer => `a change holds a key that is saved on ${computer}`,
  patch_refused: () => 'the agent left another Git repository inside the work',
  tree_too_large: () => 'the agent changed too much',
  disk_full: computer => `the disk of ${computer} was nearly full`,
  timed_out: () => 'saving it took too long',
}

export function resumedLine({ resumed, target: { machineName: computer } }: Pick<WorkAttempt, 'resumed' | 'target'>): string | null {
  if (!resumed) return null
  const { why, some } = resumed
  const because = (Object.hasOwn(WHY, why) ? WHY[why] : undefined)?.(computer) ?? `${computer} couldn’t save it`
  return some
    ? `After the answer, the build went on from the code of an earlier question. Newer code is missing, because ${because}.`
    : `After the answer, the build started again without the code from before, because ${because}.`
}
