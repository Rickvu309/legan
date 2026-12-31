import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const here = import.meta.dirname
const said: string[] = []
const say = (words: string) => void said.push(words)
const S = 'suggestedSteps'
const BREAKS: [string, string, string, string, string][] = [
  ['none', 'diff.ts', '', '', S], ['none steps', 'diff.ts', '', '', 'agentSteps'],
  ['connection without its agent', 'suggestions.ts', 'a?.agent.id === b?.agent.id && ', '', S],
  ['connection without its person', 'suggestions.ts', ' && a?.by === b?.by', '', S],
  ['joined version keeps the first text', 'suggestions.ts', 'Object.assign(own, { after, ', 'Object.assign(own, { ', S],
  ['words never keep the author', 'diff.ts', ' && !earlier.some(wordsKeptIn(after))', '', S],
  ['an approval again is written twice', 'revisions.ts', " && last.cause !== 'approved'", '', 'agentSteps'],
  ['agent works for the workspace', 'agentSteps.ts', 'by: person,', "by: 'workspace',", 'agentSteps'],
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
