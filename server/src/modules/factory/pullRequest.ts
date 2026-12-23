import type { CheckStatus, Criterion, CriterionVerdict, ReviewGap, WorkCheck, WorkFeedback } from '../../../../shared/index.ts'
import { quiet } from './githubText.ts'

export type TracedRevision = { key: string; revision: number; title: string }

export type PullRequestFacts = {
  order: { key: string; outOfScope: string }
  attempt: number
  head: string
  summary: string | null
  feedback: readonly WorkFeedback[]
  blueprint: TracedRevision
  requirements: TracedRevision[]
  criteria: Criterion[]
  verdicts: CriterionVerdict[]
  checks: Pick<WorkCheck, 'name' | 'status'>[]
  unproved: ReviewGap[]
}

const MAX_BODY = 60_000
const MAX_TITLE = 200
const MAX_LINE = 300
const MAX_TEXT = 4_000

const VERDICT: Record<CriterionVerdict['verdict'], string> = { met: 'Met', unmet: 'Not met', unclear: 'Unclear' }
const CHECK: Record<CheckStatus, string> = { passed: 'Passed', failed: 'Failed', timed_out: 'Timed out', not_run: 'Not run' }

const cut = (text: string, max: number): string => {
  const letters = Array.from(text)
  return letters.length > max ? `${letters.slice(0, max - 1).join('')}…` : text
}

const plain = (text: string): string =>
  quiet(text.replace(/[\\`*_{}[\]<>|~!]/g, '\\$&').replace(/^([^\S\n]*)([#+=-])/gm, '$1\\$2').replace(/^([^\S\n]*\d+)([.)])/gm, '$1\\$2'))

const line = (text: string): string => plain(cut(text.replace(/\s+/g, ' ').trim(), MAX_LINE))

const GAP_CHECK = { failed: 'failed', timed_out: 'timed out', not_run: 'wasn’t run' } as const
const GAP_VERDICT = { unmet: 'Not met', unclear: 'Unclear' } as const

type PublicGap = Exclude<ReviewGap, { kind: 'redacted' }>

const isPublic = (gap: ReviewGap): gap is PublicGap => gap.kind !== 'redacted'

function gapText(gap: PublicGap): string {
  switch (gap.kind) {
    case 'evidence': return 'The attempt sent no evidence.'
    case 'checks': return 'No checks were run on this attempt.'
    case 'check': return `The check ${line(gap.name)} ${GAP_CHECK[gap.status]}.`
    case 'check_doubt': return `${line(gap.name)} passed, but its result needed a look.`
    case 'unseen': return gap.files.length === 1 ? '1 changed file had no text to show in the review.' : `${gap.files.length} changed files had no text to show in the review.`
    case 'changes': return 'Part of the diff was missing when this was reviewed.'
    case 'criterion': return `${gap.verdict ? GAP_VERDICT[gap.verdict] : 'Not judged'}: ${line(gap.text)}`
  }
}

const traced = (name: string, { key, revision, title }: TracedRevision): string => `- ${name} \`${key}\`, revision ${revision}: ${line(title)}`

const HOME_FOLDER = /(?:\/home|\/Users)\/[^/\s]+/g

const report = (summary: string): string => plain(cut(summary.trim().replace(/\*\*|`/g, '').replace(HOME_FOLDER, '~'), MAX_TEXT))

const request = ({ attempt, note, unmet }: WorkFeedback): string => [
  `After attempt ${attempt}:`,
  note.trim() && plain(cut(note.trim(), MAX_TEXT)),
  unmet.map(text => `- ${text.split('\n').map(line).filter(Boolean).join('\n  ')}`).join('\n'),
].filter(Boolean).join('\n\n')

function requests(feedback: readonly WorkFeedback[], room: number): string {
  const shown: string[] = []
  let left = room
  for (const one of feedback.toReversed()) {
    const text = request(one)
    left -= text.length + 2
    if (left < 0) break
    shown.unshift(text)
  }
  return [shown.length < feedback.length && 'There are more requests than fit here. All of them are in Legan.', ...shown].filter(Boolean).join('\n\n')
}

export function pullRequestTitle(order: { key: string; title: string }): string {
  const title = `${order.key} ${order.title.replace(/\s+/g, ' ').trim()}`
  return quiet(cut(title, MAX_TITLE))
}

const section = (title: string, text: string): string[] => (text ? [`## ${title}\n\n${text}`] : [])

export function pullRequestBody(facts: PullRequestFacts): string {
  const { order, attempt, head, summary, feedback, blueprint, requirements, criteria, verdicts, checks, unproved } = facts
  const verdictOf = new Map(verdicts.map(({ id, verdict }) => [id, VERDICT[verdict]]))
  const said = unproved.filter(isPublic)
  const before = [
    ...section('What the agent says it did', report(summary ?? '')),
    ...section('Accepted without proof', said.map(gap => `- ${gapText(gap)}`).join('\n')),
    ...section('Acceptance criteria', criteria.length ? criteria.map(({ id, text }, i) => `${i + 1}. ${line(text)} **${verdictOf.get(id) ?? 'Not judged'}**`).join('\n') : 'The work order has no criteria.'),
  ]
  const after = [
    ...section('Out of scope', plain(cut(order.outOfScope.trim(), MAX_TEXT))),
    ...section('Checks', checks.length ? checks.map(({ name, status }) => `- ${line(name)}: **${CHECK[status]}**`).join('\n') : 'No check is set up for this repository.'),
    ...section('Built from', [
      `- Work order \`${order.key}\`, attempt ${attempt}`,
      traced('Blueprint', blueprint),
      ...requirements.map(requirement => traced('Requirement', requirement)),
      `- Accepted commit ${head}`,
    ].join('\n')),
  ]
  const room = MAX_BODY - [...before, ...after].join('\n\n').length
  return `${[...before, ...section('Asked for in review', requests(feedback, room)), ...after].join('\n\n')}\n`
}
