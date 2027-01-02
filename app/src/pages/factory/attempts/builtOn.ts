import type { WorkAttempt } from '../../../../../shared/index.ts'

type Names = { from: string; here: string }

const WHY: Record<string, (names: Names) => string> = {
  machine_offline: n => `${n.from} was offline`,
  machine_paused: n => `${n.from} was paused in Legan`,
  machine_revoked: n => `${n.from} was removed from Legan`,
  runner_outdated: n => `Legan on ${n.from} or ${n.here} is too old to pass on code`,
  runner_outdated_here: n => `Legan on ${n.here} is too old to get code from another computer`,
  commit_gone: n => `${n.from} no longer has that code`,
  commit_missing: n => `${n.from} couldn’t find that code`,
  repo_missing: n => `${n.from} couldn’t open the repository. Check that it’s added there and its folder is still in the same place`,
  proxy_off: n => `the proxy was off on ${n.from}`,
  proxy_unreachable: n => `${n.here} couldn’t reach ${n.from} over Tailscale`,
  proxy_version: n => `${n.from} and ${n.here} have different versions of Legan`,
  proxy_busy: n => `${n.from} was busy sending other code`,
  proxy_cut: n => `the code didn’t arrive whole from ${n.from}`,
  timed_out: n => `getting the code from ${n.from} took too long`,
  tree_too_large: () => 'the code was too large to send',
  change_holds_key: n => `the code holds a key that is saved on ${n.from}`,
  patch_refused: () => 'the code holds another Git repository',
  base_missing: n => `${n.here} couldn’t get the commit that the code starts from`,
  disk_full: n => `the disk of ${n.here} was full`,
  shallow_locked: n => `the file .git/shallow.lock blocks the repository on ${n.here}`,
  code_not_kept: n => `${n.here} couldn’t save the code in its repository. Check that Legan can write to the .git folder there, and that no old file ending in .lock is left in it`,
  legan_unreachable: n => `${n.here} couldn’t reach Legan to ask for the code. Check its internet connection`,
  legan_unreachable_there: n => `${n.from} couldn’t reach Legan to check the permission`,
  grant_refused: n => `Legan gave no permission to get the code from ${n.from}`,
}

function whyNot(why: string, { from, here }: Names): string {
  const reason = Object.hasOwn(WHY, why) ? WHY[why] : undefined
  return reason ? reason({ from, here }) : `${here} couldn’t get the code from ${from}`
}

const namesIn = ({ builtOn, target }: Pick<WorkAttempt, 'builtOn' | 'target'>): Names => ({ from: builtOn?.computer ?? 'the other computer', here: target.machineName })

export const isWithoutCode = ({ reason }: Pick<WorkAttempt, 'reason'>): boolean => reason === 'unfinished_not_here'

export function withoutCode(attempt: Pick<WorkAttempt, 'builtOn' | 'target'>): { title: string; text: string } {
  const { attempt: n, why } = attempt.builtOn ?? {}
  const text = why === 'commit_gone' ? 'Start again without it.' : why === 'commit_missing' || why === 'repo_missing' ? 'The code may still be there. Go on from it to try again, or start fresh.' : 'The code is still kept. Fix that and go on from it, or start fresh.'
  return { title: `The unfinished code${n ? ` of attempt ${n}` : ''} didn’t come`, text: `So this build didn’t start: ${whyNot(why ?? '', namesIn(attempt))}. ${text}` }
}

export function builtOnLine({ builtOn, target, onto }: Pick<WorkAttempt, 'builtOn' | 'target' | 'onto'>): string | null {
  if (!builtOn || builtOn.coming) return null
  const { attempt, how, why, unfinished, noReport } = builtOn
  if (unfinished && how === 'commit') return `Went on from the unfinished code of attempt ${attempt}.`
  if (how === 'commit') return `Built on what attempt ${attempt} changed.`
  if (onto && !unfinished) return `This build doesn’t include the changes from attempt ${attempt}${why ? ` because ${whyNot(why, namesIn({ builtOn, target }))}` : ''}.`
  const start = unfinished ? `Started without the unfinished code of attempt ${attempt}` : `Started again from the default branch${noReport ? '' : `, with attempt ${attempt}’s report`}`
  const end = noReport ? `. Attempt ${attempt}’s report was too long to pass on.` : '.'
  if (!why) return `${start}${end}`
  return `${start}, because ${whyNot(why, namesIn({ builtOn, target }))}${end}`
}
