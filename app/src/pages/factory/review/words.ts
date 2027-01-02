import type { AgentId, CheckStatus, Criterion, CriterionVerdict, ReviewGap, TouchedFile, WithoutChange, WorkCheck } from '../../../../../shared/index.ts'
import { AGENTS, said } from '../../../lib/agent/computer.ts'
import { visibleText } from './changes/parse.ts'
import type { Verdict } from './draft.ts'

export const CHECK: Record<CheckStatus, { word: string; counted: string; icon: string; rank: number }> = {
  failed: { word: 'Failed', counted: 'failed', icon: 'xCircle', rank: 0 },
  timed_out: { word: 'Timed out', counted: 'timed out', icon: 'clock', rank: 1 },
  not_run: { word: 'Not run', counted: 'not run', icon: 'statusBacklog', rank: 2 },
  passed: { word: 'Passed', counted: 'passed', icon: 'check', rank: 3 },
}

const UNKNOWN = { word: 'Unknown state', counted: 'has an unknown state', icon: 'help', rank: 2 }

export const checkLook = (status: CheckStatus) => Object.hasOwn(CHECK, status) ? CHECK[status] : UNKNOWN

export const VERDICTS: { id: Verdict; label: string; icon: string }[] = [
  { id: 'met', label: 'Met', icon: 'check' },
  { id: 'unmet', label: 'Not met', icon: 'close' },
  { id: 'unclear', label: 'Unclear', icon: 'help' },
]

export const plural = (n: number, one: string, many: string): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

const MARKED = { unmet: 'not met', unclear: 'unclear' }

export function sentBack(judged: readonly CriterionVerdict[]): string | null {
  const open = judged.filter(({ verdict }) => verdict !== 'met')
  if (!open.length) return null
  const marks = (['unmet', 'unclear'] as const).filter(mark => open.some(({ verdict }) => verdict === mark)).map(mark => MARKED[mark])
  return `the ${open.length === 1 ? 'criterion' : `${open.length} criteria`} you marked ${marks.join(' or ')}`
}

export const ranked = (checks: readonly WorkCheck[]): WorkCheck[] => checks.toSorted((a, b) => checkLook(a.status).rank - checkLook(b.status).rank || Number(b.before === 'passed') - Number(a.before === 'passed'))

const SINCE: Record<NonNullable<WorkCheck['before']>, string> = {
  failed: 'Failed before this build too',
  passed: 'Fails since this build',
  not_run: 'Legan doesn’t know whether it failed before this build',
}

export const sinceOf = ({ status, before, beforeNote }: WorkCheck): string | null =>
  before && (status === 'failed' || status === 'timed_out') ? SINCE[before] + (beforeNote ? `. ${beforeNote}` : '') : null

export const comparison = (checks: readonly WorkCheck[], without?: WithoutChange): WithoutChange | undefined =>
  checks.length > 0 && checks.every(check => check.status === 'passed') ? without : undefined

export const TOUCHED: Record<TouchedFile['how'], { word: string; rank: number }> = {
  decides: { word: 'Decides what a check does', rank: 0 },
  switched_off: { word: 'A test switched off', rank: 1 },
  deleted: { word: 'Deleted', rank: 2 },
  changed: { word: 'Changed', rank: 3 },
  added: { word: 'Added', rank: 4 },
}

export const byWeight = (touched: readonly TouchedFile[]): TouchedFile[] => touched.toSorted((a, b) => TOUCHED[a.how].rank - TOUCHED[b.how].rank)

export const tally = (checks: readonly WorkCheck[]): { status: CheckStatus; words: string }[] => (Object.keys(CHECK) as CheckStatus[]).flatMap(status => {
  const n = checks.filter(check => check.status === status).length
  return n ? [{ status, words: `${n} ${CHECK[status].counted}` }] : []
})

const CHECK_GAP: Record<Exclude<CheckStatus, 'passed'>, string> = { failed: 'failed', timed_out: 'timed out', not_run: 'wasn’t run' }

const NAMED = 5
const shortName = (path: string): string => (path.length > 120 ? `…${path.slice(-119)}` : path)

type Named = { files: readonly string[]; more?: number }
const allOf = ({ files, more = 0 }: Named): number => files.length + more
function namesOf(gap: Named): string {
  const rest = allOf(gap) - Math.min(NAMED, gap.files.length)
  return gap.files.length ? `: ${visibleText(gap.files.slice(0, NAMED).map(shortName).join(', '))}${rest > 0 ? `, and ${rest.toLocaleString('en-US')} more` : ''}` : ''
}

export const gapWords = (gap: ReviewGap, criteria: readonly Criterion[]): string => {
  switch (gap.kind) {
    case 'redacted': return 'These changes contain what looks like a key, and the pull request would publish it.'
    case 'evidence': return 'Legan didn’t get the result of this build.'
    case 'checks': return 'No check ran in this build.'
    case 'check': return visibleText(`${gap.name} ${checkLook(gap.status) === UNKNOWN ? UNKNOWN.counted : CHECK_GAP[gap.status]}.${gap.reason ? ` ${gap.reason}` : ''}`)
    case 'check_doubt': return visibleText(`${gap.name} passed, but this needs a look. ${gap.reason}`)
    case 'weak_tests': return 'The new tests don’t show that it works. Without the change, the checks still pass.'
    case 'unseen': return `${allOf(gap) === 1 ? 'A changed file has' : `${allOf(gap).toLocaleString('en-US')} changed files have`} no text to show${namesOf(gap)}.`
    case 'unread_tests': return `Legan couldn’t read ${allOf(gap) === 1 ? 'a changed test' : `${allOf(gap).toLocaleString('en-US')} changed tests`}, so look at ${allOf(gap) === 1 ? 'it' : 'them'} yourself${namesOf(gap)}.`
    case 'changes': return 'You can’t see all the changes here.'
    case 'criterion': {
      const n = criteria.findIndex(item => item.id === gap.id) + 1
      const which = `criterion${n ? ` ${n}` : ''}`
      return gap.verdict === null ? `Not judged, ${which}: ${gap.text}` : `You marked ${which} ${gap.verdict === 'unmet' ? 'not met' : 'unclear'}: ${gap.text}`
    }
  }
}

export function unknownChecks(checks: readonly Pick<WorkCheck, 'status'>[]): string[] {
  const n = checks.filter(check => checkLook(check.status) === UNKNOWN).length
  return n ? [plural(n, 'unknown state', 'unknown states')] : []
}

export const evidenceShort = (gaps: readonly ReviewGap[]): string => {
  const reported = gaps.filter(gap => gap.kind === 'check')
  const checks = (['failed', 'timed_out', 'not_run'] as const).flatMap(status => {
    const n = reported.filter(gap => gap.status === status).length
    return n ? [`${n} ${CHECK[status].counted}`] : []
  })
  checks.push(...unknownChecks(reported))
  return [
    ...(gaps.some(gap => gap.kind === 'redacted') ? ['These changes contain what looks like a key'] : []),
    ...(gaps.some(gap => gap.kind === 'evidence') ? ['No result of this build'] : []),
    ...(gaps.some(gap => gap.kind === 'checks') ? ['No check ran'] : []),
    ...(checks.length ? [`Checks: ${checks.join(', ')}`] : []),
    ...(gaps.some(gap => gap.kind === 'check_doubt') ? ['A passed check needs a look'] : []),
    ...(gaps.some(gap => gap.kind === 'weak_tests') ? ['The new tests don’t show that it works'] : []),
    ...gaps.flatMap(gap => (gap.kind === 'unseen' ? [`You can’t see ${allOf(gap) === 1 && gap.files[0] ? visibleText(shortName(gap.files[0].split('/').at(-1) ?? '')) : plural(allOf(gap), 'file', 'files')} here`] : [])),
    ...(gaps.some(gap => gap.kind === 'unread_tests') ? ['Legan couldn’t read a changed test'] : []),
    ...(gaps.some(gap => gap.kind === 'changes') ? ['Not all changes are shown'] : []),
  ].join('. ')
}

const AT_THE_BAR: Record<ReviewGap['kind'], 'issues' | 'weak' | 'other' | null> = {
  check: 'issues', check_doubt: 'issues', checks: 'issues', evidence: 'issues', weak_tests: 'weak', changes: 'other', unseen: 'other', unread_tests: 'other', redacted: 'other', criterion: null,
}

export const failedBefore = ({ status, before }: Pick<WorkCheck, 'status' | 'before'>): boolean => before === 'failed' && (status === 'failed' || status === 'timed_out')

export function barShort(gaps: readonly ReviewGap[], checks: readonly WorkCheck[] = []): { issues: string; weak: string; other: string; old: string } {
  const old = checks.filter(failedBefore)
  const news = gaps.filter(gap => gap.kind !== 'check' || !old.some(check => check.name === gap.name && check.status === gap.status))
  const of = (at: 'issues' | 'weak' | 'other') => evidenceShort(news.filter(({ kind }) => AT_THE_BAR[kind] === at))
  return { issues: of('issues'), weak: of('weak'), other: of('other'), old: old.length ? `${plural(old.length, 'check', 'checks')} failed before this build too` : '' }
}

export const verdictShort = (criteria: readonly Criterion[], verdicts: Readonly<Record<string, Verdict>>): string => {
  const count = (verdict: Verdict | undefined) => criteria.filter(item => verdicts[item.id] === verdict).length
  const [unmet, unclear, left] = [count('unmet'), count('unclear'), count(undefined)]
  if (!unmet && !unclear && !left) return criteria.length === 1 ? 'The criterion is met' : `All ${criteria.length} criteria met`
  return [...(unmet ? [`${unmet} not met`] : []), ...(unclear ? [`${unclear} unclear`] : []), ...(left ? [`${left} of ${plural(criteria.length, 'criterion', 'criteria')} left to judge`] : [])].join(', ')
}

export const duration = (ms: number | null): string => {
  if (ms === null) return ''
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)} s`
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`
  const minutes = Math.floor(ms / 60_000)
  const seconds = Math.floor((ms - minutes * 60_000) / 1000)
  return seconds ? `${minutes} min ${seconds} s` : `${minutes} min`
}

export const resultOf = ({ status, exitCode, durationMs }: WorkCheck): string => {
  const time = duration(durationMs)
  if (status === 'timed_out') return time ? `Timed out after ${time}` : 'Timed out'
  return [checkLook(status).word, ...(status === 'failed' && exitCode !== null ? [`exit code ${exitCode}`] : []), ...(time && status !== 'not_run' ? [time] : [])].join(', ')
}

export const plainText = (markdown: string): string => markdown
  .replaceAll('\r\n', '\n').split('\n').map(line => line.replace(/^#{1,6} +/, '').replace(/^( {0,8})[*+] +/, '$1- ')).join('\n')
  .replaceAll(/\*\*|`/g, '').replace(/\n{2,}/g, '\n').trim()

export const builtBy = (agent: AgentId): string => said(`Built by ${AGENTS[agent].label}`).replace('by another agent', 'by an agent')

export const REMOVE_KEY = 'These changes contain what looks like a key. Remove it, and read it from the environment instead.'

export function askedOnGithub(comments: number, checks: number): string {
  const said = comments === 1 ? 'make the change the GitHub comment asks for' : comments ? `make the changes the ${comments} GitHub comments ask for` : ''
  const failed = checks ? `fix the failed ${checks === 1 ? 'check' : 'checks'}` : ''
  const both = [said, failed].filter(Boolean).join(' and ')
  return both.charAt(0).toUpperCase() + both.slice(1)
}
