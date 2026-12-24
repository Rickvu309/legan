import type { ChangedFile, CheckStatus, Criterion, CriterionVerdict, ReviewGap, WorkCheck, WorkFeedback } from '../../../../shared/index.ts'
import { NOT_CLEAR, REVIEWER } from './feedback.ts'
import { quiet } from './githubText.ts'

export type TracedRevision = { key: string; revision: number; title: string }

export type PullRequestFacts = {
  order: { key: string; outOfScope: string }
  attempt: number
  head: string
  files: readonly ChangedFile[]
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
const MAX_FILES = 50

const VERDICT: Record<CriterionVerdict['verdict'], string> = { met: 'Met', unmet: 'Not met', unclear: 'Unclear' }
const CHECK: Record<CheckStatus, string> = { passed: 'Passed', failed: 'Failed', timed_out: 'Timed out', not_run: 'Not run' }

const cut = (text: string, max: number): string => {
  const letters = Array.from(text)
  return letters.length > max ? `${letters.slice(0, max - 1).join('')}…` : text
}

const plain = (text: string): string =>
  quiet(text.replace(/[\\`*_{}[\]<>|~!]/g, '\\$&').replace(/^([^\S\n]*)([#+=-])/gm, '$1\\$2').replace(/^([^\S\n]*\d+)([.)])/gm, '$1\\$2'))

const HOME_FOLDER = /[A-Za-z]:[\\/]+[Uu]sers[\\/]+[^\\/:*?"<>|\r\n]+[\\/]+|(?:\/home|\/Users|\b[A-Za-z]:[\\/]+[Uu]sers)[\\/]+[^\s\\/`'"”’),;]+[\\/]?|(?<![\w~])~[\w.-]*[\\/]/g

const withoutHome = (text: string): string => text.replace(HOME_FOLDER, '')

const words = (text: string): string => plain(cut(withoutHome(text.trim()), MAX_TEXT))

const line = (text: string): string => plain(cut(withoutHome(text).replace(/\s+/g, ' ').trim(), MAX_LINE))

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
    case 'weak_tests': return 'The checks also passed without this change, so the new tests don’t show that it works.'
    case 'unseen': return gap.files.length === 1 ? '1 changed file had no text to show in the review.' : `${gap.files.length} changed files had no text to show in the review.`
    case 'changes': return 'Part of the diff was missing when this was reviewed.'
    case 'criterion': return `${gap.verdict ? GAP_VERDICT[gap.verdict] : 'Not judged'}: ${line(gap.text)}`
  }
}

const traced = (name: string, { key, revision, title }: TracedRevision): string => `- ${name} \`${key}\`, revision ${revision}: ${line(title)}`

const CHANGE: Record<ChangedFile['change'], string> = { added: 'added', modified: 'changed', deleted: 'deleted', renamed: 'renamed' }

const fileLine = ({ path, from, change }: ChangedFile): string => `- ${change === 'renamed' && from ? `${line(from)} → ` : ''}${line(path)} (${CHANGE[change]})`

function filesText(files: readonly ChangedFile[]): string {
  const more = files.length - MAX_FILES
  return [...files.slice(0, MAX_FILES).map(fileLine), ...(more > 0 ? [`- And ${more} more.`] : [])].join('\n')
}

type Judged = (criterion: Criterion) => string

function unmetText(text: string, criteria: readonly Criterion[], judged: Judged): string {
  const asked = text.startsWith(NOT_CLEAR) ? text.slice(NOT_CLEAR.length) : text
  const criterion = criteria.find(one => asked === one.text || asked.startsWith(`${one.text}\n${REVIEWER}`))
  return [`- ${line(criterion?.text ?? text)}`, criterion && asked !== criterion.text && line(asked.slice(criterion.text.length)), criterion && `Now: **${judged(criterion)}**`].filter(Boolean).join('\n  ')
}

const request = ({ attempt, note, unmet }: WorkFeedback, criteria: readonly Criterion[], judged: Judged): string => [
  `After attempt ${attempt}:`,
  words(note),
  unmet.map(text => unmetText(text, criteria, judged)).join('\n'),
].filter(Boolean).join('\n\n')

function newestThatFit(texts: readonly string[], room: number): string {
  const shown: string[] = []
  let left = room
  for (const text of texts.toReversed()) {
    left -= text.length + 2
    if (left < 0) break
    shown.unshift(text)
  }
  return [shown.length < texts.length && 'There are more requests than fit here. All of them are in Legan.', ...shown].filter(Boolean).join('\n\n')
}

export function pullRequestTitle(order: { key: string; title: string }): string {
  const title = `${order.key} ${withoutHome(order.title).replace(/\s+/g, ' ').trim()}`
  return quiet(cut(title, MAX_TITLE))
}

const section = (title: string, text: string): string[] => (text ? [`## ${title}\n\n${text}`] : [])

export function pullRequestBody(facts: PullRequestFacts): string {
  const { order, attempt, head, files, feedback, blueprint, requirements, criteria, verdicts, checks, unproved } = facts
  const verdictOf = new Map(verdicts.map(({ id, verdict }) => [id, VERDICT[verdict]]))
  const judged: Judged = ({ id }) => verdictOf.get(id) ?? 'Not judged'
  const said = unproved.filter(isPublic)
  const before = [
    ...section('Accepted without proof', said.map(gap => `- ${gapText(gap)}`).join('\n')),
    ...section('Acceptance criteria', criteria.length ? criteria.map((criterion, i) => `${i + 1}. ${line(criterion.text)} **${judged(criterion)}**`).join('\n') : 'The work order has no criteria.'),
  ]
  const after = [
    ...section('Out of scope', words(order.outOfScope)),
    ...section('Files changed', filesText(files)),
    ...section('Checks', checks.length ? checks.map(({ name, status }) => `- ${line(name)}: **${CHECK[status]}**`).join('\n') : 'No check is set up for this repository.'),
    ...section('Built from', [
      `- Work order \`${order.key}\`, attempt ${attempt}`,
      traced('Blueprint', blueprint),
      ...requirements.map(requirement => traced('Requirement', requirement)),
      `- Accepted commit ${head}`,
    ].join('\n')),
  ]
  const room = MAX_BODY - [...before, ...after].join('\n\n').length
  return `${[...before, ...section('Asked for in review', newestThatFit(feedback.map(one => request(one, criteria, judged)), room)), ...after].join('\n\n')}\n`
}
