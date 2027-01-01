import { pathToFileURL } from 'node:url'
import { LimitError, limitLine, pullText } from './ask-github.mjs'
import { reportLaneFailure } from './fail-artifacts.mjs'

export const TYPES = ['feat', 'fix', 'perf', 'refactor', 'test', 'docs', 'build', 'chore', 'revert']
export const SCOPES = [
  'identity', 'workspace', 'files', 'machines', 'runs', 'documents', 'factory', 'bot', 'channels',
  'platform', 'auth', 'mail', 'server',
  'app', 'design-system', 'storybook', 'site', 'runner', 'cli',
  'ci', 'deploy', 'repo',
]

export function checkTitle(title) {
  const m = /^([a-z]+)\(([a-z-]+)\): (\S.*)$/.exec(title ?? '')
  if (!m) return [`"${title}" is not type(scope): subject, like "fix(runs): a stopped run keeps its last event".`]
  const [, type, scope, subject] = m
  const problems = []
  if (!TYPES.includes(type)) problems.push(`Type "${type}" is not one of ${TYPES.join(', ')}.`)
  if (!SCOPES.includes(scope)) problems.push(`Scope "${scope}" is not one of ${SCOPES.join(', ')}. Add a scope to SCOPES in ci/title.mjs in its own PR if none fits.`)
  if (/[.\s]$/.test(subject)) problems.push('The subject ends with a period or a space.')
  return problems
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const pr = args[0] === '--pr' ? args[1] : null
  if (!args.length || (args[0] === '--pr' && !/^\d+$/.test(pr ?? ''))) {
    console.error('Usage: node ci/title.mjs "<type(scope): subject>" | --pr <number>')
    process.exit(2)
  }
  let title
  try {
    title = pr ? await pullText(pr, 'title') : args.join(' ')
  } catch (error) {
    if (!(error instanceof LimitError)) throw error
    console.log(limitLine(error))
    reportLaneFailure('title', [{ name: 'GitHub limit', cmd: 'node ci/title.mjs', output: error.message }])
    process.exit(1)
  }
  const problems = checkTitle(title)
  for (const p of problems) console.log(p)
  console.log(problems.length ? 'Fix the title with node ci/dev.mjs pull edit <n> --title "<type(scope): subject>", then rerun the run with gh run rerun <run-id>.' : `"${title}" follows type(scope): subject.`)
  if (problems.length) reportLaneFailure('title', [{ name: 'title', cmd: 'node ci/title.mjs', output: problems.join('\n') }])
  process.exit(problems.length ? 1 : 0)
}
