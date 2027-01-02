import type { ChangedFile, CheckStatus, Criterion, CriterionVerdict, ReviewGap, WorkCheck, WorkFeedback } from '../../../../shared/index.ts'
import { NOT_CLEAR, REVIEWER } from './feedback.ts'
import { cut, publicTitle, quiet, withoutHome } from './githubText.ts'

export type TracedRevision = { key: string; revision: number; title: string }

export type PullRequestFacts = {
  order: { key: string; outOfScope: string }
  source?: { repository: string; number: number; closes: boolean }
  repository?: string
  attempt: number
  head: string
  files: readonly ChangedFile[]
  moreFiles?: number
  feedback: readonly WorkFeedback[]
  blueprint: TracedRevision
  requirements: TracedRevision[]
  criteria: Criterion[]
  verdicts: CriterionVerdict[]
  checks: Pick<WorkCheck, 'name' | 'status'>[]
  unproved: ReviewGap[]
}

const MAX_BODY = 60_000
const MAX_LINE = 300
const MAX_TEXT = 4_000
const MAX_FILES = 50

const VERDICT: Record<CriterionVerdict['verdict'], string> = { met: 'Met', unmet: 'Not met', unclear: 'Unclear' }
const CHECK: Record<CheckStatus, string> = { passed: 'Passed', failed: 'Failed', timed_out: 'Timed out', not_run: 'Not run' }

const plain = (text: string): string =>
  quiet(text.replace(/[\\`*_{}[\]<>|~!]/g, '\\$&').replace(/^([^\S\n]*)([#+=-])/gm, '$1\\$2').replace(/^([^\S\n]*\d+)([.)])/gm, '$1\\$2'))

const words = (text: string): string => plain(cut(withoutHome(text.trim()), MAX_TEXT))

const line = (text: string): string => plain(cut(withoutHome(text).replace(/\s+/g, ' ').trim(), MAX_LINE))

const GAP_CHECK = { failed: 'failed', timed_out: 'timed out', not_run: 'wasn’t run' } as const
const GAP_VERDICT = { unmet: 'Not met', unclear: 'Unclear' } as const

type PublicGap = Exclude<ReviewGap, { kind: 'redacted' }>
type Write = (text: string) => string

const isPublic = (gap: ReviewGap): gap is PublicGap => gap.kind !== 'redacted'

const countOf = ({ files, more = 0 }: { files: readonly string[]; more?: number }): number => files.length + more

function gapText(gap: PublicGap, write: Write): string {
  switch (gap.kind) {
    case 'evidence': return 'The attempt sent no evidence.'
    case 'checks': return 'No check ran in this build.'
    case 'check': return `The check ${write(gap.name)} ${GAP_CHECK[gap.status]}.`
    case 'check_doubt': return `${write(gap.name)} passed, but its result needed a look.`
    case 'weak_tests': return 'The checks also passed without this change, so the new tests don’t show that it works.'
    case 'unseen': return `${countOf(gap) === 1 ? '1 changed file' : `${countOf(gap)} changed files`} had no text to show in the review.`
    case 'unread_tests': return `Legan couldn’t read ${countOf(gap) === 1 ? '1 changed test' : `${countOf(gap)} changed tests`} to see if any test was switched off.`
    case 'changes': return 'Part of the diff was missing when this was reviewed.'
    case 'criterion': return `${gap.verdict ? GAP_VERDICT[gap.verdict] : 'Not judged'}: ${write(gap.text)}`
  }
}

export function gapWords(gap: ReviewGap): string {
  if (gap.kind === 'redacted') return 'The change holds what looks like a key.'
  return gap.kind === 'changes' ? 'Legan doesn’t hold the whole change.' : gapText(gap, text => text)
}

const traced = (name: string, { key, revision, title }: TracedRevision): string => `- ${name} \`${key}\`, revision ${revision}: ${line(title)}`

const CHANGE: Record<ChangedFile['change'], string> = { added: 'added', modified: 'changed', deleted: 'deleted', renamed: 'renamed' }

const fileLine = ({ path, from, change }: ChangedFile): string => `- ${change === 'renamed' && from ? `${line(from)} → ` : ''}${line(path)} (${CHANGE[change]})`

function filesText(files: readonly ChangedFile[], left: number): string {
  const more = Math.max(0, files.length - MAX_FILES) + left
  return [...files.slice(0, MAX_FILES).map(fileLine), ...(more > 0 ? [`- And ${more} more.`] : [])].join('\n')
}

type Judged = (criterion: Criterion) => string

function unmetText(text: string, criteria: readonly Criterion[], judged: Judged): string {
  const asked = text.startsWith(NOT_CLEAR) ? text.slice(NOT_CLEAR.length) : text
  const criterion = criteria.find(({ text: own }) => asked === own || (asked.startsWith(`\n${REVIEWER}`, own.length) && asked.startsWith(own)))
  return [`- ${line(criterion?.text ?? text)}`, criterion && asked !== criterion.text && line(asked.slice(criterion.text.length)), criterion && `Now: **${judged(criterion)}**`].filter(Boolean).join('\n  ')
}

const request = ({ attempt, note, unmet }: WorkFeedback, criteria: readonly Criterion[], judged: Judged): string => [
  `After attempt ${attempt}:`,
  words(note),
  unmet.map(text => unmetText(text, criteria, judged)).join('\n'),
].filter(Boolean).join('\n\n')

function newestThatFit<T>(list: readonly T[], write: (one: T) => string, room: number): string {
  const shown: string[] = []
  let left = room
  for (const one of list.toReversed()) {
    const text = write(one)
    left -= text.length + 2
    if (left < 0) break
    shown.unshift(text)
  }
  return [shown.length < list.length && 'There are more requests than fit here. All of them are in Legan.', ...shown].filter(Boolean).join('\n\n')
}

export const pullRequestTitle = ({ key, title }: { key: string; title: string }): string => publicTitle(`${key} ${title}`)

const section = (title: string, text: string): string[] => (text ? [`## ${title}\n\n${text}`] : [])

export function pullRequestBody(facts: PullRequestFacts): string {
  const { order, attempt, head, files, moreFiles = 0, feedback, blueprint, requirements, criteria, verdicts, checks, unproved } = facts
  const verdictOf = new Map(verdicts.map(({ id, verdict }) => [id, VERDICT[verdict]]))
  const judged: Judged = ({ id }) => verdictOf.get(id) ?? 'Not judged'
  const said = unproved.filter(isPublic)
  const issue = facts.source && facts.repository?.toLowerCase() === facts.source.repository.toLowerCase() && Number.isSafeInteger(facts.source.number) && facts.source.number > 0 ? facts.source : null
  const before = [
    ...(issue ? [`${issue.closes ? 'Closes' : 'For'} #${issue.number}`] : []),
    ...section('Accepted without proof', said.map(gap => `- ${gapText(gap, line)}`).join('\n')),
    ...section('Acceptance criteria', criteria.length ? criteria.map((criterion, i) => `${i + 1}. ${line(criterion.text)} **${judged(criterion)}**`).join('\n') : 'The work order has no criteria.'),
  ]
  const after = [
    ...section('Out of scope', words(order.outOfScope)),
    ...section('Files changed', filesText(files, moreFiles)),
    ...section('Checks', checks.length ? checks.map(({ name, status }) => `- ${line(name)}: **${CHECK[status]}**`).join('\n') : 'No check ran in this build.'),
    ...section('Built from', [
      `- Work order \`${order.key}\`, attempt ${attempt}`,
      traced('Blueprint', blueprint),
      ...requirements.map(requirement => traced('Requirement', requirement)),
      `- Accepted commit ${head}`,
    ].join('\n')),
  ]
  const room = MAX_BODY - [...before, ...after].join('\n\n').length
  return `${[...before, ...section('Asked for in review', newestThatFit(feedback, one => request(one, criteria, judged), room)), ...after].join('\n\n')}\n`
}
