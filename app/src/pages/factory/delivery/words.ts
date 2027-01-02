import type { AgentRun, Computer, PullRequest, WorkAttempt, WorkDelivery, WorkOrder, WorkReview } from '../../../../../shared/index.ts'
import { leganCommand } from '../../../lib/agent/fixes.ts'
import { repositoryName } from '../kit/repository.ts'
import { nowMs, whenText } from '../kit/clock.ts'

export function issueTargetWarning(target: string, branch: string | null | undefined, issue: number | undefined): string {
  if (!issue || !target || target === branch) return ''
  return branch ? `Merging into ${target} won’t close issue #${issue}. Choose ${branch} to close it.` : `Only a merge into the default branch closes issue #${issue}.`
}

export const holdsKey = ({ evidence }: Pick<WorkAttempt, 'evidence'>): boolean => evidence?.redacted === true

type Waiting = Pick<AgentRun, 'state' | 'queuedCause' | 'queuedReason'>

export function waitingWords(run: Waiting | null, computer: string, then: string): string | null {
  if (run?.state !== 'queued') return null
  if (run.queuedCause === 'chosen_offline') return `${computer} is offline. ${then}`
  return run.queuedReason ?? `Waiting for ${computer}.`
}

export type Place = { computer: string; os: string; repository: string }

export type Act = 'deliver' | 'build' | 'either' | 'none'

export type FailureWords = { title: string; text: string; command?: string; link?: { label: string; href: string }; act: Act }

type Failure = Pick<WorkDelivery, 'reason' | 'error'> & Partial<Pick<WorkDelivery, 'pullRequest' | 'endedAt'>>

export const isLate = (delivery: Pick<WorkDelivery, 'reason' | 'pullRequest'> | null | undefined): boolean => delivery?.reason === 'opened_late' && delivery.pullRequest?.state === 'open'

type Closing = Pick<PullRequest, 'number' | 'state' | 'lost'>

export type PullTrouble = { title: string; text: string[]; tone: 'pending' | 'error'; check: boolean }

export const ONLY_STARTER = 'Only the person who started this build can deliver it or check GitHub from here.'

const BUILD_YOURSELF = 'You can build this work order again on your own computer.'

export const REVIEW_FIRST = 'To deliver this work yourself, select Request changes in the review and say what should change. Then build this work order again on your own computer.'

export type Reader = { role: string | undefined; computers: readonly Pick<Computer, 'status' | 'pausedAt'>[] | undefined; open: boolean }

type Ended = Pick<WorkOrder, 'stage' | 'archivedAt'>

type Pull = Pick<PullRequest, 'state'> | null | undefined

const mayBuild = ({ archivedAt }: Ended, pull: Pull, { role, computers, open }: Reader): boolean =>
  !archivedAt && pull?.state !== 'open' && open && !!computers?.some(one => one.status === 'online' && !one.pausedAt) && !!role && role !== 'Guest'

export const buildsYourself = (order: Ended, pull: Pull, reader: Reader): boolean => order.stage === 'delivery_failed' && mayBuild(order, pull, reader)

export const reviewsFirst = (order: Ended, pull: Pull, reader: Reader, newer: boolean): boolean => order.stage === 'accepted' && !newer && mayBuild(order, pull, reader)

export const refusedWords = (error: unknown): string | null => ((error as { code?: unknown } | null)?.code === 'not_starter' ? ONLY_STARTER : null)

export const changesFirst = (pull: Pick<PullRequest, 'checks' | 'review' | 'merge'> | null | undefined): boolean =>
  pull?.checks?.state === 'failed' || pull?.review === 'changes_requested'

export const NOT_ADDED = 'The last follow-up or request was not added.'

type AddedDelivery = { state: WorkDelivery['state']; reason: WorkDelivery['reason']; attempt: string; pullRequest: { state: PullRequest['state'] } | null }

export function notAdded(stage: WorkOrder['stage'], delivery: AddedDelivery | null | undefined, attempts: readonly Pick<WorkAttempt, 'id' | 'n' | 'onto'>[], review: Pick<WorkReview, 'decision'> | null | undefined): boolean {
  if (stage !== 'delivered' || !delivery || delivery.pullRequest?.state !== 'merged' || delivery.reason === 'opened_late') return false
  if (review?.decision === 'changes_requested' || delivery.state === 'failed') return true
  const deliveredN = attempts.find(one => one.id === delivery.attempt)?.n ?? 0
  return attempts.some(one => !!one.onto && one.n > deliveredN)
}

export function pullTrouble(pull: Closing, accepted: string, checks = true): PullTrouble | null {
  const gone = 'The accepted commit is no longer in this pull request'
  const restore = checks ? `Restore commit ${accepted.slice(0, 7)} on the branch, then choose Check GitHub.` : ONLY_STARTER
  if (pull.state === 'closed') {
    return {
      title: 'Closed without a merge', tone: pull.lost ? 'error' : 'pending', check: checks,
      text: checks ? [`Reopen pull request #${pull.number} on GitHub, then choose Check GitHub. Or build again for a new branch and pull request.`, ...(pull.lost ? [`${gone}. ${restore}`] : [])] : [...(pull.lost ? [`${gone}.`] : []), ONLY_STARTER],
    }
  }
  if (!pull.lost) return null
  return pull.state === 'merged'
    ? { title: 'This pull request was merged without the accepted commit', text: [], tone: 'error', check: false }
    : { title: gone, text: [restore], tone: 'error', check: checks }
}

export const laterOf = (seenAt: string, checkedAt: string | null | undefined): string => (checkedAt && Date.parse(checkedAt) > Date.parse(seenAt) ? checkedAt : seenAt)

export type UnseenWords = { title: string; text: string; command?: string }

export function unseenWords({ reason, error }: Pick<NonNullable<WorkDelivery['unseen']>, 'reason' | 'error'>, { computer, repository }: Omit<Place, 'os'>, checks = true): UnseenWords {
  const title = 'Legan can’t check this pull request now'
  if (reason === 'factory_access_lost') return { title, text: error }
  if (!checks || reason === 'not_by_itself') return { title, text: 'Follow this pull request on GitHub.' }
  switch (reason) {
    case 'gh_signed_out': return { title, text: `GitHub’s command line is signed out on ${computer}. Sign in there, then choose Check GitHub.`, command: 'gh auth login' }
    case 'gh_missing': return { title, text: `GitHub’s command line isn’t on ${computer}. Install it there and sign in, then choose Check GitHub.` }
    case 'repo_missing': return { title, text: `${computer} can’t use ${repositoryName(repository)}. Run this in the repository’s folder there, then choose Check GitHub.`, command: leganCommand('repo add .') }
    case 'machine_revoked': return { title, text: `${computer} was removed from Legan. Follow this pull request on GitHub.` }
    case 'github_unreachable': return { title, text: `${computer} can’t reach GitHub. Check its connection. Legan tries again later.` }
    default: return { title, text: joined(error, 'Choose Check GitHub to try again.') }
  }
}

export const branchPlace = (branch: string | undefined, computer: string): string => [...(branch ? [`The branch ${branch} is on ${computer}.`] : []), 'Legan opens pull requests only on github.com.'].join(' ')

export type Opened = 'no' | 'unknown' | 'closed'

const NEVER_LOOKED = new Set(['gh_missing', 'gh_signed_out', 'repo_missing', 'commit_missing', 'no_changes', 'not_github', 'pull_request_refused', 'machine_paused', 'factory_off'])
const FOUND_NONE = new Set(['push_refused', 'branch_moved'])
const REFUSED = 'GitHub refused the pull request.'
const UNFINISHED = 'Delivery didn’t finish'

function pullAnswer(error: string | null) {
  const limit = /^(GitHub took the pull request\. )?GitHub's hourly limit is used up\. Wait up to (?:an hour|(\d{1,2}) minutes?), then try again\.$/.exec(error ?? '')
  if (limit || /\bAPI rate limit (?:already )?exceeded\b/i.test(error ?? '')) {
    const title = limit?.[1] ? 'Legan couldn’t confirm the pull request' : 'GitHub’s hourly limit is used up'
    return { title, uncertain: true, hourly: true, prefix: limit?.[1] ?? '', minutes: limit?.[2] ? Number(limit[2]) : undefined }
  }
  if (error?.startsWith('The branch was pushed, but no pull request was opened.')) return { title: UNFINISHED, uncertain: false }
  if (!error || error.startsWith(REFUSED)) return { title: 'GitHub refused the pull request', uncertain: false }
  if (error.startsWith("The account signed in to gh on this computer can't see ") || /^\S+\/\S+ has no branch on GitHub yet,/.test(error)) return { title: UNFINISHED, uncertain: false }
  if (error.startsWith('GitHub took the pull request') || error.startsWith("GitHub's answer about the pull request on ") || error.startsWith('The computer reported a pull request that isn’t for ')) {
    return { title: 'Legan couldn’t confirm the pull request', uncertain: true }
  }
  return { title: UNFINISHED, uncertain: true }
}

const HAD_NOT_STARTED = 'This delivery hadn’t started. Deliver again when you’re ready.'

const neverStarted = ({ reason, error }: Pick<WorkDelivery, 'reason' | 'error'>): boolean => reason === 'stopped' && !!error?.startsWith('The delivery was stopped before it started.')

export function openedOf(tries: readonly Pick<WorkDelivery, 'n' | 'state' | 'reason' | 'error'>[]): Opened {
  let opened: Opened = 'no'
  for (const { state, reason, error } of tries.toSorted((a, b) => a.n - b.n)) {
    if (state !== 'failed' || neverStarted({ reason, error })) continue
    if (NEVER_LOOKED.has(reason ?? '') && !(reason === 'pull_request_refused' && pullAnswer(error).uncertain)) continue
    opened = reason === 'pull_request_closed' ? 'closed' : FOUND_NONE.has(reason ?? '') ? 'no' : 'unknown'
  }
  return opened
}

const NOT_KNOWN = 'Legan doesn’t know whether the pull request was opened. Deliver again looks on GitHub first, and never opens a second one.'

const REVIEWED_AGAIN = 'The new build needs its own review.'

const after = (error: string | null, start: string): string => (error?.startsWith(start) ? error.slice(start.length).trim() : error ?? '')

const sentence = (text: string): string => (text && !/[.!?…]$/.test(text) ? `${text}.` : text)

const joined = (...parts: string[]): string => parts.filter(Boolean).map(sentence).join(' ')

function lateWords(computer: string, pull: PullRequest | null | undefined): FailureWords {
  const name = pull ? `Pull request #${pull.number}` : 'A pull request'
  if (pull?.state === 'closed') return { title: `${name} is closed`, text: `Build again. ${REVIEWED_AGAIN} Or open it again on GitHub, then deliver again.`, act: 'either' }
  if (pull?.state === 'merged') return { title: `${name} was merged`, text: 'Deliver again links it to this work order.', act: 'deliver' }
  return { title: `${name} is still open`, text: `${computer} was out of reach when you decided against this work. Close the pull request on GitHub if you no longer need it.`, act: 'deliver' }
}

const WORDS: Record<string, (place: Place, error: string | null, pull: PullRequest | null | undefined) => FailureWords> = {
  gh_missing: ({ computer, os }) => ({
    title: `GitHub’s command line isn’t on ${computer}`, text: 'Install it there and sign in, then deliver again.', act: 'deliver',
    ...(/mac|darwin/i.test(os) ? { command: 'brew install gh' } : { link: { label: 'How to install gh', href: 'https://github.com/cli/cli#installation' } }),
  }),
  gh_signed_out: ({ computer }) => ({ title: `GitHub’s command line is signed out on ${computer}`, text: 'The branch is safe on that computer. Sign in there, then deliver again.', command: 'gh auth login', act: 'deliver' }),
  push_refused: ({ computer, repository }, error) => ({ title: 'GitHub refused the branch', text: joined(after(error, 'GitHub refused the push.'), `Check that ${computer} can push to ${repositoryName(repository)}, then deliver again.`), act: 'deliver' }),
  machine_offline: ({ computer }) => ({ title: `Lost contact with ${computer}`, text: `${NOT_KNOWN} Check that ${computer} is on and connected first.`, act: 'deliver' }),
  machine_paused: ({ computer }) => ({ title: `${computer} is paused`, text: 'The accepted work is on that computer. Resume it in Settings, Computers, then deliver again.', act: 'deliver' }),
  machine_revoked: ({ computer }) => ({ title: `${computer} was removed`, text: `The accepted work was only on that computer. Build again on another one. ${REVIEWED_AGAIN}`, act: 'build' }),
  repo_missing: ({ computer, repository }, error) => ({ title: `${computer} can’t use ${repositoryName(repository)}`, text: joined(error ?? '', 'Run this in the repository’s folder there, then deliver again.'), command: leganCommand('repo add .'), act: 'deliver' }),
  pull_request_closed: (_place, error) => {
    const name = /^Pull request #\d+/.exec(error ?? '')?.[0] ?? 'The pull request'
    if (/\bis merged,/.test(error ?? '')) return { title: `${name} was merged`, text: 'This follow-up was not added. More changes need a new work order.', act: 'none' }
    return { title: `${name} was closed on GitHub`, text: `Open it again there, then deliver again. Or build again. ${REVIEWED_AGAIN}`, act: 'either' }
  },
  opened_late: ({ computer }, _error, pull) => lateWords(computer, pull),
  branch_moved: () => ({ title: 'Someone changed the branch on GitHub', text: `Legan won’t overwrite it. Remove the branch there, then deliver again. Or build again. ${REVIEWED_AGAIN}`, act: 'either' }),
  target_rewritten: () => ({ title: 'The target branch was rewritten', text: 'Resolve again from the current branches. You’ll review the new result before updating the pull request.', act: 'build' }),
  pull_request_moved: (_place, error) => / now targets another branch\./.test(error ?? '') ? { title: 'The pull request targets another branch', text: `Nothing was changed on GitHub. Build again for that branch, or set the branch back on GitHub first. ${REVIEWED_AGAIN}`, act: 'build' } : ({ title: 'The pull request has new commits', text: `Nothing was changed on GitHub. Build again on top of them. ${REVIEWED_AGAIN}`, act: 'build' }),
  commit_missing: ({ computer }) => ({ title: `The accepted commit isn’t on ${computer} any more`, text: `Build again to make it. ${REVIEWED_AGAIN}`, act: 'build' }),
  not_github: ({ computer, repository }) => ({ title: `${repositoryName(repository)} isn’t on GitHub`, text: `Legan opens pull requests on GitHub only. The branch is on ${computer}.`, act: 'none' }),
  github_unreachable: ({ computer }) => ({ title: `${computer} can’t reach GitHub`, text: `${NOT_KNOWN} Check the connection of ${computer} first.`, act: 'deliver' }),
  factory_off: () => ({ title: 'The software factory was turned off', text: HAD_NOT_STARTED, act: 'deliver' }),
  stopped: (_place, error) => ({ title: 'The delivery was stopped', text: neverStarted({ reason: 'stopped', error }) ? HAD_NOT_STARTED : NOT_KNOWN, act: 'deliver' }),
  runner_restarted: ({ computer }) => ({ title: `${computer} restarted during the delivery`, text: NOT_KNOWN, act: 'deliver' }),
}

export function failureWords({ reason, error, pullRequest, endedAt }: Failure, place: Place, delivers = true, builds = false): FailureWords {
  if (!delivers) return { title: 'Delivery didn’t finish', text: joined(ONLY_STARTER, builds ? BUILD_YOURSELF : ''), act: builds ? 'build' : 'none' }
  if (reason === 'pull_request_refused') {
    const { title, hourly, minutes, prefix } = pullAnswer(error)
    if (!hourly) return { title, text: sentence(after(error, REFUSED)) || 'GitHub gave no reason. Deliver again.', act: 'deliver' }
    const reset = Date.parse(endedAt ?? '') + (minutes ?? 60) * 60000
    if (reset <= nowMs()) {
      if (prefix) return { title, text: 'GitHub took the pull request. GitHub’s hourly limit was used up, and was due to reset by now. Deliver again.', act: 'deliver' }
      return { title: 'GitHub’s hourly limit was used up', text: 'It was due to reset by now. Deliver again.', act: 'deliver' }
    }
    const time = minutes !== undefined && Number.isFinite(reset) && whenText(new Date(Math.ceil(reset / 60000) * 60000).toISOString(), { mid: true })
    const text = `The GitHub account on ${place.computer} can’t send more requests ${time ? `until ${time}. Deliver again after that.` : 'for now. Wait up to an hour, then deliver again.'}`
    return { title, text: prefix + text, act: 'deliver' }
  }
  const known = reason && Object.hasOwn(WORDS, reason) ? WORDS[reason] : undefined
  return known?.(place, error, pullRequest) ?? { title: UNFINISHED, text: joined(error ?? '', NOT_KNOWN), act: 'deliver' }
}

export type PullFact = { text: string; look?: 'good' | 'bad'; names?: { name: string; url?: string }[] }

const UNREADABLE = 'Legan can’t read checks with this GitHub sign-in'

export function pullFacts(pull: PullRequest): PullFact[] {
  if (pull.state !== 'open') return []
  const facts: PullFact[] = []
  if (pull.draft) facts.push({ text: 'Draft' })
  if (pull.merge === 'conflicts') facts.push({ text: pull.otherBranch ? `Conflicts with ${pull.target}` : 'Conflicts with the default branch', look: 'bad' })
  if (pull.review === 'approved') facts.push({ text: 'Approved', look: 'good' })
  else if (pull.review === 'changes_requested') facts.push({ text: 'Changes requested', look: 'bad' })
  else if (pull.review === 'required') facts.push({ text: 'Review required' })
  return [...facts, ...pullNews(pull)]
}

export function newComments({ comments, commentsRead }: Pick<PullRequest, 'comments' | 'commentsRead'>): number {
  return comments?.filter(at => !commentsRead || at > commentsRead).length ?? 0
}

export function pullNews(pull: PullRequest): PullFact[] {
  if (pull.state !== 'open') return []
  const fresh = newComments(pull)
  const checks = checkFact(pull.checks)
  return [...(checks ? [checks] : []), ...(fresh ? [{ text: `${fresh} new ${fresh === 1 ? 'comment' : 'comments'}` }] : [])]
}

function checkFact(checks: PullRequest['checks']): PullFact | null {
  if (!checks || checks.state === 'none') return null
  if (checks.state === 'unreadable') return { text: UNREADABLE }
  if (checks.state === 'waiting') return { text: 'Checks still running' }
  const total = checks.passed + checks.failed + checks.waiting
  if (checks.state === 'passed') {
    if (checks.failed !== 0 || checks.waiting !== 0) return { text: total ? `${checks.passed} of ${total} checks passed` : 'Checks passed' }
    return { text: total ? `All ${total} checks passed` : 'Checks passed', look: 'good' }
  }
  if (checks.failed === 0) return { text: 'Checks failed', look: 'bad' }
  const names = checks.failing ?? []
  return { text: `${checks.failed} of ${total} checks failed`, look: 'bad', ...(names.length ? { names } : {}) }
}
