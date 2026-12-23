import type { CheckStatus, Criterion, CriterionVerdict, ReviewGap, WorkCheck, WorkFeedback } from '../../../../shared/index.ts'
import { quiet } from './githubText.ts'

export type TracedRevision = { key: string; revision: number; title: string }

export type PullRequestFacts = {
  order: { key: string; outOfScope: string }
  feedback: WorkFeedback[]
  attempt: number
  head: string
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
const MAX_SCOPE = 4000
const MAX_NOTE = 1500
const MAX_UNMET = 5

const VERDICT: Record<CriterionVerdict['verdict'], string> = { met: 'Met', unmet: 'Not met', unclear: 'Unclear' }
const CHECK: Record<CheckStatus, string> = { passed: 'Passed', failed: 'Failed', timed_out: 'Timed out', not_run: 'Not run' }

const cut = (text: string, max: number): string => {
  const letters = Array.from(text)
  return letters.length > max ? `${letters.slice(0, max - 1).join('')}…` : text
}

const plain = (text: string): string =>
  quiet(text.replace(/[\\`*_{}[\]<>|~!]/g, '\\$&').replace(/^([^\S\n]*)([#+=-])/gm, '$1\\$2').replace(/^([^\S\n]*\d+)([.)])/gm, '$1\\$2'))

const line = (text: string, max = MAX_LINE): string => plain(cut(text.replace(/\s+/g, ' ').trim(), max))

const HOME = /(?:\/home|\/Users)\/[^\s/`'"”’]+|[A-Za-z]:\\Users\\[^\s\\`'"”’]+/g

const withoutHome = (text: string): string => text.replace(HOME, '~')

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

function askedInReview({ attempt, note, unmet }: WorkFeedback, nowOf: ReadonlyMap<string, string>): string {
  const more = unmet.length - MAX_UNMET
  const asked = withoutHome(note).trim()
  return [
    `- After attempt ${attempt}: ${asked ? line(asked, MAX_NOTE) : 'these criteria weren’t met yet.'}`,
    ...unmet.slice(0, MAX_UNMET).map(text => {
      const now = nowOf.get(text)
      return `  - Not met then${now ? `, **${now}** now` : ''}: ${line(text)}`
    }),
    ...(more > 0 ? [`  - And ${more} more.`] : []),
  ].join('\n')
}

export function pullRequestTitle(order: { key: string; title: string }): string {
  const title = `${order.key} ${order.title.replace(/\s+/g, ' ').trim()}`
  return quiet(cut(title, MAX_TITLE))
}

export function pullRequestBody(facts: PullRequestFacts): string {
  const { order, feedback, attempt, head, blueprint, requirements, criteria, verdicts, checks, unproved } = facts
  const verdictOf = new Map(verdicts.map(({ id, verdict }) => [id, VERDICT[verdict]]))
  const judged = ({ id }: Criterion) => verdictOf.get(id) ?? 'Not judged'
  const asked = [
    '## Acceptance criteria',
    criteria.length ? criteria.map((criterion, i) => `${i + 1}. ${line(criterion.text)} **${judged(criterion)}**`).join('\n') : 'The work order has no criteria.',
  ]
  const scope = order.outOfScope.trim() ? [`**Out of scope:** ${plain(cut(order.outOfScope.trim(), MAX_SCOPE))}`] : []
  const nowOf = new Map(criteria.map(criterion => [criterion.text, judged(criterion)]))
  const reviews = feedback.length ? ['## Asked for in review', feedback.map(one => askedInReview(one, nowOf)).join('\n')] : []
  const said = unproved.filter(isPublic)
  const evidence = [
    ...(said.length ? ['## Accepted without proof', said.map(gap => `- ${gapText(gap)}`).join('\n')] : []),
    '## Checks',
    checks.length ? checks.map(({ name, status }) => `- ${line(name)}: **${CHECK[status]}**`).join('\n') : 'No check is set up for this repository.',
    '## Built from',
    [
      `- Work order \`${order.key}\`, attempt ${attempt}`,
      traced('Blueprint', blueprint),
      ...requirements.map(requirement => traced('Requirement', requirement)),
      `- Accepted commit ${head}`,
    ].join('\n'),
  ]
  const full = [...asked, ...scope, ...reviews, ...evidence].join('\n\n')
  if (full.length <= MAX_BODY) return `${full}\n`
  return `${[...asked, `What was asked for in review is too long to repeat here. It is on ${order.key} in Legan.`, ...evidence].join('\n\n')}\n`
}
