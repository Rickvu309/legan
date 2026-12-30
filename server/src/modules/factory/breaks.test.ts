import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const here = import.meta.dirname
const said: string[] = []
const say = (words: string) => void said.push(words)
const S = 'suggestedSteps', A = 'agentSteps', V = 'savedVersions'
const BREAKS: [string, string, string, string, string][] = [
  ['none suggested', 'diff.ts', '', '', S], ['none steps', 'diff.ts', '', '', A], ['none versions', 'diff.ts', '', '', V], ['none diff', 'diff.ts', '', '', 'diff'],
  ['any accepted part names the author', 'suggestions.ts', '...(isWhole && { textBy: from })', '...(isSpecKind(kind) && from && { textBy: from })', S],
  ['whole text of Legan keeps the author', 'suggestions.ts', '...(isWhole && { textBy: from })', '...(isWhole && from && { textBy: from })', S],
  ['whole text never names the author', 'suggestions.ts', '...(isWhole && { textBy: from })', '', S],
  ['one version for two connections', 'suggestions.ts', 'last && sameConnection(last.from, from) ? last : undefined', 'last', S],
  ['two versions for one connection', 'suggestions.ts', 'last && sameConnection(last.from, from) ? last : undefined', 'false as const || undefined as typeof last', S],
  ['nobody accepted', 'suggestions.ts', 'acceptedBy: person, ', '', S],
  ['undo without the connection', 'suggestions.ts', ' && sameConnection(item.from, suggestion.from))', ')', S],
  ['undo never refused', 'suggestions.ts', 'if (open.some(', 'if (!open && [].some(', S],
  ['connection without its person', 'suggestions.ts', ' && a?.by === b?.by', '', S],
  ['new record loses author', 'suggestions.ts', 'const made = from ? { textBy: from } : {}', 'const made = {}', S],
  ['suggestion version loses author before', 'suggestions.ts', 'textBefore: textByOf(found.data), textBy: textByOf(data)', 'textBefore: undefined, textBy: textByOf(data)', S],
  ['undo version loses author before', 'suggestions.ts', 'textBefore: textAfter, ', '', S],
  ['kept words count as replaced', 'diff.ts', ' && !(now && keepsWords(old, now))', '', 'diff'],
  ['agent first, person grouped', 'versions.ts', ' && !latest.agent', '', V],
  ['person first, agent grouped', 'versions.ts', ' && !agent &&', ' &&', V],
  ['grouped save keeps old author', 'versions.ts', 'text_by = excluded.text_by, ', '', V],
  ['sent title', 'deliveries.ts', 'head: delivery.head, title, body,', "head: delivery.head, title: `${title}${attempt.startedBy ? ` ${attempt.startedBy.agent.name}` : ''}`, body,", A],
  ['sent body', 'deliveries.ts', 'head: delivery.head, title, body,', "head: delivery.head, title, body: `${body}${attempt.startedBy ? ` ${attempt.startedBy.agent.name}` : ''}`,", A],
  ['sent branch', 'deliveries.ts', 'branch: delivery.branch,\n', "branch: `${delivery.branch}${attempt.startedBy ? `-${attempt.startedBy.agent.id}` : ''}`,\n", A],
  ['commit title', 'attempts.ts', 'title: publicTitle(title), repository', "title: publicTitle(`${title}${order.createdBy ? ` ${order.createdBy.agent.name}` : ''}`), repository", A],
  ['built branch', 'attempts.ts', 'branch: branchFor(order.key, n, id)', "branch: `${branchFor(order.key, n, id)}${order.createdBy ? `-${order.createdBy.agent.id}` : ''}`", A],
  ['approval not kept', 'revisions.ts', 'if (!isApproval) return view(last)', 'if (isApproval !== null) return view(last)', A],
  ['second press takes the approval', 'revisions.ts', ' && draft.data.approved?.revision !== last.n', '', A],
]

test('each break', { timeout: 2_400_000 }, () => {
  const { NODE_TEST_CONTEXT: _context, ...env } = process.env
  for (const [name, file, from, to, tests] of BREAKS) {
    const path = join(here, file)
    const text = readFileSync(path, 'utf8')
    if (!text.includes(from)) { say(`BREAK ${name}: NOT FOUND`); continue }
    writeFileSync(path, text.replace(from, () => to))
    const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', join(here, `${tests}.test.ts`)], { env, encoding: 'utf8' })
    writeFileSync(path, text)
    const counts = [...run.stdout.matchAll(/^# (pass|fail|skipped) (\d+)$/gm)].map(one => `${one[1]} ${one[2]}`).join(', ')
    const red = [...run.stdout.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map(one => one[1])
    say(`BREAK ${name}: ${run.status ? 'RED' : 'GREEN'} (${counts}) ${red.join(' | ').slice(0, 300)}`)
  }
  throw new Error(said.join('\n'))
})
