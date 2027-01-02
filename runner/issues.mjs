import { askingGh } from './deliver.mjs'
import { clean } from './githubText.mjs'

const NAME = /^github\.com\/[a-z0-9][a-z0-9-]*\/(?!\.{1,2}$)[a-z0-9._-]+$/i
const SEARCH = 'query($owner:String!,$name:String!,$words:String!){repository(owner:$owner,name:$name){nameWithOwner hasIssuesEnabled} search(query:$words,type:ISSUE,first:15){issueCount nodes{... on Issue{number title url state}}}}'
const READ = 'query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){nameWithOwner hasIssuesEnabled issueOrPullRequest(number:$number){kind:__typename ... on Issue{number title url state body author{login} comments(first:8){totalCount nodes{body author{login}}}}}}}'
const unavailable = 'GitHub couldn’t find this issue. It may have moved, been deleted or be private.'
const failed = (error, reason = 'pull_request_refused') => ({ type: 'failed', reason, error })
const done = issueRead => ({ type: 'done', text: 'Read GitHub issues.', issueRead })

export const validIssueQuery = ({ repository, query }) =>
  typeof repository === 'string' && repository.length <= 300 && NAME.test(repository) &&
  (Number.isInteger(query) ? query > 0 && query <= 2147483647 : typeof query === 'string' && /^[\p{L}\p{N} _.-]{1,120}$/u.test(query))

export async function issues(work, { repo, commands = {}, secrets = [], onStep = () => {}, checkAccess, signal, log, timeoutMs = 30000 } = {}) {
  if (!validIssueQuery(work) || repo?.key !== work.repository) return failed('Choose a GitHub repository added on this computer.', 'repo_missing')
  const { repository, query } = work
  const [, owner, name] = repository.split('/')
  const reading = typeof query === 'number'
  const args = ['api', 'graphql', '--hostname', 'github.com', '-f', `query=${reading ? READ : SEARCH}`, '-f', `owner=${owner}`, '-f', `name=${name}`,
    ...(reading ? ['-F', `number=${query}`] : ['-f', `words=repo:${owner}/${name} is:issue is:open "${query}"`])]
  onStep(reading ? 'Reading the issue' : 'Finding open issues')
  try {
    await checkAccess?.()
    const result = await askingGh(commands, args, { signal, log, secrets, timeoutMs })
    if (result.missing) return failed('Install gh on this computer and run gh auth login.', 'gh_missing')
    if (result.timedOut) return failed('GitHub took too long. Try again.', 'github_unreachable')
    if (result.code !== 0) {
      if (result.code === 4 || /401|bad credentials|gh auth login/i.test(result.stderr)) return failed('Run gh auth login on this computer, then try again.', 'gh_signed_out')
      if (/rate limit|429/i.test(result.stderr)) return failed('GitHub’s rate limit was reached. Try again later.')
      if (/403|forbidden|permission/i.test(result.stderr)) return failed('Your GitHub account can’t read issues in this repository.')
      if (/connect|resolve host|network/i.test(result.stderr)) return failed('This computer couldn’t reach GitHub. Try again.', 'github_unreachable')
    }
    const { data, errors } = JSON.parse(result.stdout)
    const source = data?.repository
    if (source?.hasIssuesEnabled === false) return failed('Issues are turned off in this repository.')
    if (errors?.some(one => one.type === 'RATE_LIMITED')) return failed('GitHub’s rate limit was reached. Try again later.')
    if (result.code !== 0 || errors?.length || !source?.hasIssuesEnabled || source.nameWithOwner.toLowerCase() !== `${owner}/${name}`.toLowerCase()) return failed(unavailable)
    const matches = item => Number.isInteger(item?.number) && item.number > 0 && item.url?.toLowerCase() === `https://${repository}/issues/${item.number}`.toLowerCase()
    const choice = item => {
      const { text, cut } = clean(item.title, secrets, 240)
      return { number: item.number, title: text || 'Untitled issue', cut }
    }
    if (!reading) {
      const choices = data.search.nodes.slice(0, 15).filter(item => matches(item) && item.state === 'OPEN').map(choice)
      return done({ choices, omitted: Math.max(0, data.search.issueCount - choices.length) })
    }
    const item = source.issueOrPullRequest
    if (item?.kind === 'PullRequest') return failed('That number belongs to a pull request. Choose an issue.')
    if (item?.kind !== 'Issue' || !matches(item) || item.number !== query) return failed(unavailable)
    if (item.state !== 'OPEN') return failed('This issue is closed. Choose an open issue.')
    const words = (node, limit) => {
      const author = clean(node.author?.login, secrets, 100)
      const body = clean(node.body, secrets, limit)
      return { author: author.text || 'Unknown', text: body.text, cut: author.cut || body.cut }
    }
    const comments = item.comments.nodes.slice(0, 8).map(one => words(one, 2000))
    const heading = choice(item)
    const body = words(item, 8000)
    return done({ issue: { ...heading, ...body, cut: heading.cut || body.cut, comments, omitted: Math.max(0, item.comments.totalCount - comments.length), repository, url: `https://${repository}/issues/${query}`, readAt: new Date().toISOString() } })
  } catch (error) {
    return signal?.aborted || error?.code === 'factory_access_lost' ? { type: 'stopped' } : failed(unavailable)
  }
}
