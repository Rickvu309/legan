import type { Block, CheckStatus, Criterion, CriterionVerdict, WorkCheck } from '../../../../shared/index.ts'

export type TracedRevision = { key: string; revision: number; title: string }

export type PullRequestFacts = {
  order: { key: string; title: string; asked: string; outOfScope: string }
  attempt: number
  head: string
  blueprint: TracedRevision
  requirements: TracedRevision[]
  criteria: Criterion[]
  verdicts: CriterionVerdict[]
  checks: Pick<WorkCheck, 'name' | 'status'>[]
}

const MAX_BODY = 60_000
const MAX_TITLE = 200
const MAX_LINE = 300
const JOINER = '\u2060'

const VERDICT: Record<CriterionVerdict['verdict'], string> = { met: 'Met', unmet: 'Not met', unclear: 'Unclear' }
const CHECK: Record<CheckStatus, string> = { passed: 'Passed', failed: 'Failed', timed_out: 'Timed out', not_run: 'Not run' }

const cut = (text: string, max: number): string => {
  const letters = Array.from(text)
  return letters.length > max ? `${letters.slice(0, max - 1).join('')}…` : text
}

const inert = (text: string): string => text.replace(/@(?=[A-Za-z0-9])/g, `@${JOINER}`).replace(/#(?=\d)/g, `#${JOINER}`).replace(/\bGH-(?=\d)/gi, match => `${match}${JOINER}`)

const outsideCode = (markdown: string, change: (text: string) => string): string =>
  markdown.split(/((`+)(?!`)[\s\S]*?(?<!`)\2(?!`))/).filter((_, i) => i % 3 !== 2).map((part, i) => (i % 2 ? part : change(part))).join('')

const line = (text: string): string => inert(cut(text.replace(/\s+/g, ' ').trim(), MAX_LINE).replace(/[\\`*_{}[\]<>|~!]/g, '\\$&'))

const traced = (name: string, { key, revision, title }: TracedRevision): string => `- ${name} \`${key}\`, revision ${revision}: ${line(title)}`

export const publicBlocks = (body: readonly Block[]): Block[] => body.filter(block => block.type !== 'issue' && block.type !== 'doc')

export function pullRequestTitle(order: { key: string; title: string }): string {
  const end = ` (${order.key})`
  return inert(cut(order.title.replace(/\s+/g, ' ').trim(), MAX_TITLE - end.length)) + end
}

export function pullRequestBody(facts: PullRequestFacts): string {
  const { order, attempt, head, blueprint, requirements, criteria, verdicts, checks } = facts
  const verdictOf = new Map(verdicts.map(({ id, verdict }) => [id, VERDICT[verdict]]))
  const evidence = [
    '## Built from',
    [
      `- Work order \`${order.key}\`, attempt ${attempt}`,
      traced('Blueprint', blueprint),
      ...requirements.map(requirement => traced('Requirement', requirement)),
      `- Accepted commit ${head}`,
    ].join('\n'),
    '## Acceptance criteria',
    criteria.length ? criteria.map(({ id, text }, i) => `${i + 1}. ${line(text)} **${verdictOf.get(id) ?? 'Not reviewed'}**`).join('\n') : 'The work order has no criteria.',
    '## Checks',
    checks.length ? checks.map(({ name, status }) => `- ${line(name)}: **${CHECK[status]}**`).join('\n') : 'No check is set up for this repository.',
  ].join('\n\n')
  const asked = outsideCode(order.asked.trim(), inert)
  const scope = order.outOfScope.trim() && `**Out of scope:** ${inert(order.outOfScope.trim().replace(/[\\`*_{}[\]<>|~!#]/g, '\\$&'))}`
  const request = [asked, scope].filter(Boolean).join('\n\n')
  const room = MAX_BODY - evidence.length
  const shown = request.length <= room ? request : `${order.key} is too long to repeat here. Its full text is in Legan.`
  return `${[shown, evidence].filter(Boolean).join('\n\n')}\n`
}
