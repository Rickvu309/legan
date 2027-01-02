import { z } from 'zod'
import { shortened } from '../../platform/index.ts'
import type { AskedResult, CheckedCommit, ComparedPair, ComparedResult, IssueRead, FeedbackCheck, FeedbackComment, PullFeedback, PullRequest, RanCase, RanTests, SaidByNumber, SaidPlace, TestPlanItem, WithoutChange, WorkCheck, WorkEvidence, WorkFits, WorkPages, WorkSpec } from '../../../../shared/index.ts'

export type BuildSpec = Extract<WorkSpec, { action: 'build' }>

type TestSpec = Extract<WorkSpec, { action: 'test' }>

export type AgentSpec = BuildSpec | TestSpec

const WITH_AGENT: Record<WorkSpec['action'], boolean> = { build: true, deliver: false, checks: false, test: true, compare: false, feedback: false, issues: false }

export const AGENT_ACTIONS: readonly string[] = Object.entries(WITH_AGENT).filter(([, on]) => on).map(([action]) => action)

export const hasAgent = (work: WorkSpec | null | undefined): work is AgentSpec => !!work && WITH_AGENT[work.action]

export type WorkResult = { issueRead: IssueRead } | { evidence: WorkEvidence } | { pullRequest: PullRequest } | { checked: CheckedCommit } | { tested: true } | { compared: ComparedResult[] } | { feedback: PullFeedback }

const commit = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)
const line = (max: number) => z.string().min(1).max(max)
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable()
const MAX_NOTE = 2000
const shortNote = z.string().transform(text => shortened(text, MAX_NOTE))
const uploaded = z.string().max(64).nullable()

const file = z.object({
  path: line(4096),
  from: line(4096).optional(),
  change: z.enum(['added', 'modified', 'deleted', 'renamed']),
  added: count,
  removed: count,
}).transform(({ from, ...rest }) => ({ ...rest, ...(from !== undefined && { from }) }))

const check = z.object({
  name: line(200),
  command: line(2000),
  status: z.enum(['passed', 'failed', 'timed_out', 'not_run']),
  exitCode: z.number().int().nullable(),
  durationMs: z.number().min(0).nullable(),
  log: uploaded,
  reason: shortNote.optional(),
  before: z.enum(['failed', 'passed', 'not_run']).optional().catch(undefined),
  beforeNote: shortNote.optional().catch(undefined),
  online: z.literal(true).optional().catch(undefined),
  waits: z.literal(true).optional().catch(undefined),
}).transform(({ reason, before, beforeNote, online, waits, ...rest }): WorkCheck => ({ ...rest, ...(reason !== undefined && { reason }), ...(before && { before }), ...(before && beforeNote && { beforeNote }), ...(online && { online }), ...(waits && { waits }) }))

const touched = z.array(z.object({ path: line(4096), how: z.enum(['added', 'changed', 'deleted', 'switched_off', 'decides']) })).max(10_000)

const without = z.object({ result: z.enum(['fail', 'pass', 'none', 'not_run']), log: uploaded, note: shortNote.optional() })
  .transform(({ note, ...rest }): WithoutChange => ({ ...rest, ...(note && { note }) }))

const changedLists = z.object({ changed: z.array(line(4096)).min(1).max(100) })

const leftCount = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional().catch(undefined)

const some = <T extends Record<string, number | undefined>>(counts: T) => Object.fromEntries(Object.entries(counts).filter(([, n]) => n !== undefined)) as { [K in keyof T]?: number }

const leftOut = z.object({ files: leftCount, unseen: leftCount, touched: leftCount, packages: leftCount }).transform(some)

const unreadTests = z.object({ files: z.array(line(4096)).min(1).max(50), more: leftCount }).transform(({ files, more }) => ({ files, ...(more && { more }) }))

const fitting = z.object({ answer: z.literal('yes'), branch: line(300), commit })

const conflicting = z.object({ answer: z.literal('no'), branch: line(300), commit, files: z.array(line(600)).min(1).max(50), more: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional() })

const whyUnknown = z.enum(['not_fetched', 'git_old', 'too_slow', 'history', 'failed', 'gone'])

const notCompared = z.object({ answer: z.literal('unknown'), branch: line(300), commit: commit.optional(), why: whyUnknown })

const fits = z.discriminatedUnion('answer', [fitting, conflicting, notCompared])

function comparedAt(found: z.output<typeof fits>, now: Date): WorkFits {
  const at = now.toISOString()
  if (found.answer === 'yes') return { ...found, at }
  if (found.answer === 'unknown') {
    const { commit: known, ...rest } = found
    return { ...rest, ...(known && { commit: known, at }) }
  }
  const { more, ...rest } = found
  return { ...rest, at, ...(more && { more }) }
}

const MOST_COMPARED = 20

const pairFitting = z.object({ answer: z.literal('yes'), key: line(100) })

const pairConflicting = z.object({ answer: z.literal('no'), key: line(100), files: z.array(line(600)).min(1).max(5), more: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional() })

const pairNotCompared = z.object({ answer: z.literal('unknown'), key: line(100), why: whyUnknown })

const pair = z.discriminatedUnion('answer', [pairFitting, pairConflicting, pairNotCompared])

const comparedResult = z.object({ key: line(100), attempt: z.number().int().min(1), commit, fits, others: z.array(pair).max(MOST_COMPARED - 1).optional() })

const compared = z.object({ results: z.array(comparedResult).min(1).max(MOST_COMPARED) })

function pairsFor(asked: readonly string[] | undefined, found: readonly z.output<typeof pair>[] = [], now: Date): ComparedPair[] | null {
  const keys = new Set(asked)
  if (found.length !== keys.size || new Set(found.map(one => one.key)).size !== keys.size || !found.every(one => keys.has(one.key))) return null
  return found.map((one): ComparedPair => {
    const at = now.toISOString()
    if (one.answer !== 'no') return { ...one, at }
    const { more, ...rest } = one
    return { ...rest, ...(more && { more }), at }
  })
}

function comparedFor(asked: readonly AskedResult[], found: z.output<typeof compared>, now: Date): ComparedResult[] | null {
  if (found.results.length !== asked.length) return null
  const answers = asked.flatMap((one): ComparedResult[] => {
    const own = found.results.filter(({ key, attempt, commit: head }) => key === one.key && attempt === one.attempt && head === one.commit)
    const others = pairsFor(one.with, own[0]?.others, now)
    return own[0] && own.length === 1 && others ? [{ ...one, fits: comparedAt(own[0].fits, now), ...(one.with && { others }) }] : []
  })
  return answers.length === asked.length ? answers : null
}

const since = z.object({ patch: uploaded, files: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), cut: z.literal(true).optional() })

const resolution = z.object({ versions: uploaded.unwrap(), sides: z.array(z.enum(['pull', 'target', 'both'])).min(1).max(50), target: line(300), empty: z.boolean() })

const flag = z.literal(true).optional().catch(undefined)

const pageShot = z.object({ file: uploaded.unwrap(), width: z.number().int().min(1).max(4000), height: z.number().int().min(1).max(20_000), marks: z.array(z.number().int().min(0).max(1_000_000).nullable()).max(40), cut: flag })
  .transform(({ cut, ...rest }) => ({ ...rest, ...(cut && { cut }) }))

const pageShots = z.object({ before: pageShot.optional(), after: pageShot.optional() }).transform(({ before, after }) => ({ ...(before && { before }), ...(after && { after }) }))

const pagePictures = z.object({ path: z.string().max(4096), wide: pageShots, phone: pageShots, same: flag, unbuilt: flag, stuck: flag, late: flag, empty: flag, outside: flag })
  .transform(({ same, unbuilt, stuck, late, empty, outside, ...rest }) => ({ ...rest, ...(same && { same }), ...(unbuilt && { unbuilt }), ...(stuck && { stuck }), ...(late && { late }), ...(empty && { empty }), ...(outside && { outside }) }))

const pageWords = (max: number) => z.string().transform(text => shortened(text, max)).pipe(z.string().min(1)).optional().catch(undefined)

const shownPages = z.object({ shown: z.array(pagePictures).min(1).max(10), more: leftCount, used: pageWords(200) }).transform(({ shown, more, used }) => ({ shown, ...(more && { more }), ...(used && { used }) }))

const noPages = z.object({ none: z.enum(['no_page', 'no_browser', 'no_mac_browser', 'no_sandbox', 'not_here', 'not_served', 'same', 'failed']), used: pageWords(200), said: pageWords(300) }).transform(({ none, used, said }) => ({ none, ...(used && { used }), ...(said && { said }) }))

const pages = z.union([shownPages, noPages])

const filesOf = (found: WorkPages | undefined) => found && 'shown' in found ? found.shown.flatMap(({ wide, phone }) => [wide.before, wide.after, phone.before, phone.after]).flatMap(shot => shot ? [shot.file] : []) : []

const evidence = z.object({
  resolution: resolution.optional(),
  conflicts: z.array(line(300)).min(1).max(50).optional(),
  repository: line(300),
  base: commit,
  head: commit.nullable(),
  branch: line(300),
  files: z.array(file).max(10_000),
  patch: uploaded,
  patchTruncated: z.boolean(),
  redacted: z.boolean(),
  unchanged: z.literal(true).optional(),
  checks: z.array(check).max(50),
  touched: touched.optional().catch(undefined),
  without: without.optional().catch(undefined),
  fits: fits.optional().catch(undefined),
  packages: changedLists.optional().catch(undefined),
  patchWhole: z.literal(true).optional().catch(undefined),
  since: since.optional().catch(undefined),
  left: leftOut.optional().catch(undefined),
  unread: unreadTests.optional().catch(undefined),
  pages: pages.optional().catch(undefined),
}).transform(({ touched: files, without: comparison, fits: trial, packages, patchWhole, since: newer, left, unread, pages: pictures, ...rest }) => ({ ...rest, ...(files && { touched: files }), ...(comparison && { without: comparison }), ...(trial && { fits: trial }), ...(packages && { packages }), ...(patchWhole && { patchWhole }), ...(newer && { since: newer }), ...(left && Object.keys(left).length && { left }), ...(unread && { unread }), ...(pictures && { pages: pictures }) }))

const shownBranch = line(300).regex(/^[^\s\p{Cc}\p{Cf}]+$/u)

const checked = z.object({ commit, branch: shownBranch.optional().catch(undefined), install: check.nullable(), checks: z.array(check).max(50) })
  .transform(({ branch, ...rest }): CheckedCommit => ({ ...rest, ...(branch && { branch }) }))

const https = z.url({ protocol: /^https$/ }).max(500)

const byName = (a: { name: string; url?: string }, b: { name: string; url?: string }): number => a.name < b.name ? -1 : a.name > b.name ? 1 : (a.url ?? '') < (b.url ?? '') ? -1 : (a.url ?? '') > (b.url ?? '') ? 1 : 0

const failingName = z.object({ name: line(200), url: https.optional().catch(undefined) }).transform(({ name, url }) => ({ name, ...(url && { url }) }))

const countedChecks = z.object({
  state: z.enum(['passed', 'failed', 'waiting']),
  passed: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  failed: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  waiting: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  failing: z.array(z.unknown()).max(100).optional().catch(undefined),
}).transform(({ failing, ...rest }) => ({ ...rest, failing: (failing ?? []).flatMap(item => { const found = failingName.safeParse(item); return found.success ? [found.data] : [] }).toSorted(byName).slice(0, 10) }))

const quietChecks = z.object({ state: z.enum(['none', 'unreadable']) }).transform(({ state }) => ({ state }))

const pullChecks = z.union([quietChecks, countedChecks])

const reviewerNames = z.array(z.string().max(39).regex(/^[a-z0-9][a-z0-9-]*$/i)).max(10).optional()
const pullRequest = z.object({
  url: https,
  number: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  title: z.string().max(1000),
  branch: line(300),
  head: commit,
  state: z.enum(['open', 'merged', 'closed']),
  seenAt: z.iso.datetime(),
  lost: z.literal(true).optional(),
  draft: z.literal(true).optional().catch(undefined),
  merge: z.enum(['clean', 'conflicts', 'unknown']).optional().catch(undefined),
  review: z.enum(['approved', 'changes_requested', 'required', 'none']).optional().catch(undefined),
  checks: pullChecks.optional().catch(undefined),
  target: line(300).optional(),
  otherBranch: z.literal(true).optional(),
  unasked: reviewerNames,
  unconfirmed: reviewerNames,
  targetChanged: z.literal(true).optional(),
  pushed: commit.optional(),
  comments: z.array(z.iso.datetime()).max(100).optional().catch(undefined),
}).transform(({ lost, draft, merge, review, checks, pushed, target, otherBranch, unasked, unconfirmed, targetChanged, comments, ...rest }): PullRequest => ({ ...rest, ...(lost && { lost }), ...(draft && { draft }), ...(merge && { merge }), ...(review && { review }), ...(checks && { checks }), ...(pushed && { pushed }), ...(target && { target }), ...(otherBranch && { otherBranch }), ...(unasked?.length && { unasked }), ...(unconfirmed?.length && { unconfirmed }), ...(targetChanged && { targetChanged }), ...(comments?.length && { comments }) }))

const MOST_FEEDBACK_COMMENTS = 40
const MOST_FEEDBACK_CHECKS = 10
const FEEDBACK_BYTES = 200_000

const feedbackComment = z.object({
  id: z.string().regex(/^[0-9]{1,40}$/),
  kind: z.enum(['line', 'review', 'general']),
  author: line(100),
  bot: z.literal(true).optional().catch(undefined),
  role: z.enum(['member', 'other']),
  path: line(300).optional().catch(undefined),
  line: z.number().int().min(1).max(1_000_000).optional().catch(undefined),
  outdated: z.literal(true).optional().catch(undefined),
  state: z.enum(['changes_requested', 'commented', 'approved']).optional().catch(undefined),
  text: z.string().min(1).max(2000),
  cut: z.literal(true).optional().catch(undefined),
  url: https,
  at: z.iso.datetime(),
}).transform(({ bot, path, line: row, outdated, state, cut, ...rest }): FeedbackComment => ({
  ...rest, ...(bot && { bot }), ...(path && { path }), ...(row !== undefined && { line: row }), ...(outdated && { outdated }), ...(state && { state }), ...(cut && { cut }),
}))

const feedbackCheck = z.object({
  name: line(200),
  url: https.optional().catch(undefined),
  step: line(200).optional().catch(undefined),
  log: z.string().min(1).max(4000).optional().catch(undefined),
  why: z.enum(['not_readable', 'not_actions', 'expired']).optional().catch(undefined),
  cut: z.literal(true).optional().catch(undefined),
}).transform(({ url, step, log, why, cut, ...rest }): FeedbackCheck => ({
  ...rest, ...(url && { url }), ...(step && { step }), ...(log && { log }), ...(why && { why }), ...(cut && { cut }),
}))

const feedbackMore = z.object({
  comments: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional().catch(undefined),
  checks: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional().catch(undefined),
}).transform(({ comments, checks }) => ({ ...(comments && { comments }), ...(checks && { checks }) }))

const keptList = <T>(item: z.ZodType<T>) => z.array(z.unknown()).transform(items => ({ total: items.length, kept: items.flatMap(one => {
  const found = item.safeParse(one)
  return found.success ? [found.data] : []
}) }))

const pullFeedback = z.object({
  headUnverified: z.literal(true).optional(),
  number: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  head: z.string().regex(/^[0-9a-f]{40}$/),
  readAt: z.iso.datetime(),
  comments: keptList(feedbackComment),
  checks: keptList(feedbackCheck),
  more: feedbackMore.optional().catch(undefined),
  unread: z.array(z.enum(['comments', 'checks'])).max(2).optional().catch(undefined),
})

function onThisRepository(url: string, repository: string): boolean {
  const owner = repository.replace(/^github\.com\//i, '').toLowerCase()
  try {
    const parsed = new URL(url)
    const path = parsed.pathname.toLowerCase()
    return parsed.hostname.toLowerCase() === 'github.com' && (path === `/${owner}` || path.startsWith(`/${owner}/`))
  } catch {
    return false
  }
}

function feedbackFor(work: Extract<WorkSpec, { action: 'feedback' }>, event: Record<string, unknown>): PullFeedback | null {
  const found = pullFeedback.safeParse(event['feedback'])
  if (!found.success || found.data.number !== work.pullRequest) return null
  const comments = found.data.comments.kept.filter(item => onThisRepository(item.url, work.repository))
  const keptComments = comments.slice(0, MOST_FEEDBACK_COMMENTS)
  const keptChecks = found.data.checks.kept.slice(0, MOST_FEEDBACK_CHECKS)
  const commentMore = (found.data.more?.comments ?? 0) + (found.data.comments.total - keptComments.length)
  const checkMore = (found.data.more?.checks ?? 0) + (found.data.checks.total - keptChecks.length)
  const unread = [...new Set(found.data.unread ?? [])]
  const feedback: PullFeedback = {
    ...(found.data.headUnverified && { headUnverified: true }),
    number: found.data.number,
    head: found.data.head,
    readAt: found.data.readAt,
    comments: keptComments,
    checks: keptChecks,
    ...((commentMore || checkMore) && { more: { ...(commentMore && { comments: commentMore }), ...(checkMore && { checks: checkMore }) } }),
    ...(unread.length && { unread }),
  }
  return Buffer.byteLength(JSON.stringify(feedback)) <= FEEDBACK_BYTES ? feedback : null
}

const invisible = /(?!\n|\u200c|\u200d|\ufe0e|\ufe0f)[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/u
const visible = (max: number) => z.string().max(max).refine(text => !invisible.test(text) && !/^<!--[^]*-->$/.test(text))
const issueChoice = z.object({ number: z.number().int().positive().max(2147483647), title: visible(240).refine(Boolean), cut: z.boolean() })
const issueWords = z.object({ author: visible(100).refine(Boolean), text: visible(2000), cut: z.boolean() })
const omitted = z.number().int().nonnegative()
const issueList = z.object({ choices: z.array(issueChoice).max(15), omitted })
const githubIssue = z.object({
  ...issueChoice.shape, ...issueWords.shape, text: visible(8000), repository: line(300), url: https, readAt: z.iso.datetime(), comments: z.array(issueWords).max(8), omitted,
})
const issueDetail = z.object({ issue: githubIssue })
const issueRead = z.union([issueList, issueDetail])

const isOwnBranch = ({ key, attempt, branch: named }: BuildSpec, branch: string): boolean =>
  [named, `legan/${key.toLowerCase()}-attempt-${attempt}`].some(own => own !== undefined && branch.startsWith(own) && /^(?:-\d{1,3})?$/.test(branch.slice(own.length)))

export function workResult(work: WorkSpec, event: Record<string, unknown>, isUploaded: (fileId: string) => boolean, now: Date): WorkResult | null {
  if (work.action === 'deliver') {
    const found = pullRequest.safeParse(event['pullRequest'])
    return found.success ? { pullRequest: found.data } : null
  }
  if (work.action === 'checks') {
    const found = checked.safeParse(event['checked'])
    return found.success && [found.data.install, ...found.data.checks].every(item => !item?.log || isUploaded(item.log)) ? { checked: found.data } : null
  }
  if (work.action === 'test') return { tested: true }
  if (work.action === 'compare') {
    const found = compared.safeParse(event['compared'])
    const answers = found.success ? comparedFor(work.results, found.data, now) : null
    return answers && { compared: answers }
  }
  if (work.action === 'feedback') {
    const feedback = feedbackFor(work, event)
    return feedback && { feedback }
  }
  if (work.action === 'issues') {
    const parsed = issueRead.safeParse(event['issueRead'])
    if (!parsed.success) return null
    const result = parsed.data
    if ('issue' in result) {
      const { repository, number, url } = result.issue
      if (number !== work.query || repository !== work.repository || url !== `https://${repository}/issues/${number}`) return null
    } else if (typeof work.query !== 'string') return null
    return { issueRead: result }
  }
  const found = evidence.safeParse(event['evidence'])
  if (!found.success || found.data.repository !== work.repository || !isOwnBranch(work, found.data.branch)) return null
  if (!!work.onto?.resolve !== !!found.data.conflicts) return null
  const resolved = found.data.resolution
  if (resolved?.sides.length !== found.data.conflicts?.length || (resolved && work.onto?.target && resolved.target !== work.onto.target)) return null
  const files = [resolved?.versions ?? null, found.data.patch, found.data.since?.patch ?? null, found.data.without?.log ?? null, ...found.data.checks.map(item => item.log), ...filesOf(found.data.pages)]
  if (!files.every(id => id === null || isUploaded(id))) return null
  const { unchanged, fits: trial, ...rest } = found.data
  const reported = { ...rest, ...(trial && { fits: comparedAt(trial, now) }) }
  if (!unchanged) return { evidence: reported }
  return work.acceptUnchanged ? { evidence: { ...reported, unchanged } } : null
}

const UNSEEN = /[\p{Cc}\s]+/gu
const cleaned = (max: number) => z.string().transform(text => text.replace(UNSEEN, ' ').trim().slice(0, max).toWellFormed())
const saidText = cleaned(600)
const saidLine = saidText.pipe(z.string().min(1))
const kept = <T>(item: z.ZodType<T>, max: number) =>
  z.array(z.unknown()).catch([]).transform((items): T[] => items.flatMap(one => {
    const read = item.safeParse(one)
    return read.success ? [read.data] : []
  }).slice(0, max))

const place = z.object({ path: cleaned(1000).pipe(z.string().min(1)), found: z.boolean(), words: cleaned(1000).optional().catch(undefined) })
  .transform(({ words, ...rest }): SaidPlace => ({ ...rest, ...(words && { words }) }))

const saidCriterion = z.object({ n: z.number().int().min(1), claim: z.enum(['done', 'not_done', 'not_sure']), places: kept(place, 20) })

const saidDecision = z.object({ chose: saidLine, instead: saidText.catch(''), why: saidText.catch(''), path: place.nullable().catch(null) })

const shortSaid = z.object({ texts: leftCount, places: leftCount }).transform(some)

const saidList = z.object({
  criteria: kept(saidCriterion, 100)
    .transform(items => items.filter((one, i) => items.findIndex(({ n }) => n === one.n) === i)),
  decisions: kept(saidDecision, 6),
  differs: kept(saidLine, 20), notRun: kept(saidLine, 20), missing: kept(saidLine, 20), alsoFound: kept(saidLine, 20),
  short: shortSaid.optional().catch(undefined),
}).transform(({ short, ...rest }) => ({ ...rest, ...(short && Object.keys(short).length && { short }) }))

const MAX_SAID = 64 * 1024

export function saidBy(work: WorkSpec, event: Record<string, unknown>): SaidByNumber | null {
  const found = work.action === 'build' ? saidList.safeParse(event['said']) : null
  return found?.success && Buffer.byteLength(JSON.stringify(found.data)) <= MAX_SAID ? found.data : null
}

const plainLine = (max: number) => z.string().max(max).regex(/^[^\p{Cc}\p{Cf}]*$/u)

const planItem = z.object({ case: line(200), command: plainLine(2000), expected: cleaned(1000), why: cleaned(600).optional() })
  .transform(({ why, ...rest }): TestPlanItem => ({ ...rest, ...(why && { why }) }))

const ranCase = z.object({
  case: line(200),
  command: plainLine(2000),
  exitCode: z.number().int().nullable(),
  durationMs: z.number().min(0).nullable(),
  log: uploaded,
  blocked: shortNote.nullable(),
})

export function plannedBy(work: WorkSpec, before: RanTests | null, event: Record<string, unknown>): RanTests | null {
  if (before) return before
  const found = z.array(planItem).safeParse(event['plan'])
  const whole = work.action === 'test' && found.success && JSON.stringify(found.data.map(item => item.case)) === JSON.stringify(work.cases)
  return whole ? { plan: found.data, ran: [] } : null
}

export function ranBy(before: RanTests | null, event: Record<string, unknown>, isUploaded: (fileId: string) => boolean): RanTests | null {
  const found = ranCase.safeParse(event['result'])
  if (!before || !found.success) return null
  const result: RanCase = { ...found.data, log: found.data.log && isUploaded(found.data.log) ? found.data.log : null }
  const planned = before.plan.some(item => item.case === result.case && item.command === result.command)
  if (!planned) return null
  return before.ran.some(one => one.case === result.case) ? before : { ...before, ran: [...before.ran, result] }
}

export const UNREADABLE = {
  reason: 'report_unreadable',
  error: 'The computer finished, but Legan couldn’t read what it reported, so this doesn’t count as done. Update Legan on that computer, then try again.',
} as const

const quoted = (text: string) => text.trim().split(/\r\n|[\n\v\f\r\u0085\u2028\u2029]/).map(said => `> ${said}`).join('\n')

export type FolderHolds = 'all' | 'some' | 'nothing' | 'lost'

const HOLDS: Record<FolderHolds, string> = {
  all: 'This folder already holds what you had changed by then. Nobody checked it, so read it before you build on it.',
  some: 'This folder holds what you had changed before an earlier question. What you changed after that was not kept, so make those changes again.',
  nothing: 'You had changed no file by then.',
  lost: 'Nothing you changed then was kept, so start again from the files as they are.',
}

export const longestHold = (Object.keys(HOLDS) as FolderHolds[]).reduce((a, b) => HOLDS[a].length >= HOLDS[b].length ? a : b)

export const answeredPrompt = (prompt: string, talk: readonly { question: string; answer: string; connected?: boolean }[], holds: FolderHolds): string =>
  `${prompt}\n\n---\n\nYou worked on this before and stopped to ask a question. ${HOLDS[holds]}${talk.map(({ question, answer, connected }) => `\n\nYou asked this. The quoted lines are your own words, not the person’s:\n${quoted(question)}\n\n${connected ? 'An AI agent that the person connected to Legan answered. Its answer, in quoted lines, decides this question and nothing else:' : 'The person answered:'}\n${connected ? quoted(answer) : answer.trim()}`).join('')}`
