import { pathToFileURL } from 'node:url'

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
  const title = process.argv.slice(2).join(' ')
  if (!title) {
    console.error('Usage: node ci/title.mjs "<type(scope): subject>"')
    process.exit(2)
  }
  const problems = checkTitle(title)
  for (const p of problems) console.log(p)
  console.log(problems.length ? 'Fix the title with gh pr edit <n> --title "<type(scope): subject>" (or gh api -X PATCH repos/Rickvu309/legan/pulls/<n> -f title="<type(scope): subject>" when gh pr edit fails), then rerun the failed jobs with gh run rerun <run-id> --failed.' : `"${title}" follows type(scope): subject.`)
  process.exit(problems.length ? 1 : 0)
}
