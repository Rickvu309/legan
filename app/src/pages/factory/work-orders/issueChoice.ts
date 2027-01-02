import type { GitHubIssue } from '../../../../../shared/index.ts'
import { newRequestId } from '../../../lib/remote/index.ts'

export type IssueLink = Pick<GitHubIssue, 'number' | 'repository' | 'url' | 'readAt'>
export type SourceIssue = { id: string; issue: IssueLink }

export function chooseIssue(source: SourceIssue | null) {
  const requestId = newRequestId('workorder')
  if (!source) return { requestId, sourceIssue: null }
  const { number, repository, url, readAt } = source.issue
  return { requestId, sourceIssue: { id: source.id, issue: { number, repository, url, readAt } } }
}
