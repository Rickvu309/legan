import { api } from '../../lib/remote/index.ts'
import { useStore, type AppState } from '../../lib/store.ts'
import { isOutside } from './lifecycle.ts'
import { chosenTitle } from './office.ts'
import { WebAccess } from '../web-access/WebAccess.tsx'
import type { Issue } from '../../../../shared/index.ts'

type Marked = Pick<Issue, 'id' | 'outside' | 'agentWords' | 'source' | 'web' | 'files' | 'document' | 'project'>

function needsWebChoice(issue: Marked, state: AppState): boolean {
  if (isOutside(issue)) return true
  if (issue.document && state.documents.some(doc => doc.id === issue.document && doc.outside === true)) return true
  const around = state.projects.find(project => project.id === issue.project)
  if (around?.outside === true) return true
  if (!issue.files?.length) return false
  const files = around?.files ?? []
  const kept = new Set(files.filter(file => file.usedByLegan !== false && !('outside' in file && file.outside === true)).map(file => file.fileId ?? file.id))
  return issue.files.some(file => typeof file.fileId === 'string' && file.fileId.length > 0 && !kept.has(file.fileId))
}

export function IssueWeb({ issue, project }: { issue: Marked; project: string | null }) {
  const doc = useStore(state => issue.document && state.documents.find(item => item.id === issue.document))
  const around = useStore(state => state.projects.find(item => item.id === issue.project))
  if (!useStore(state => needsWebChoice(issue, state))) return null
  const files = (issue.files ?? []).filter(file => file.fileId).map(file => file.name)
  const reads = [
    'the text of this issue and what you attach to a request',
    ...(doc ? [`its document: ${chosenTitle(doc)}`] : []),
    ...(files.length ? [`its files: ${files.join(', ')}`] : []),
    ...(project ? [`the text of ${project} and every file and note of ${project} that Legan may use, also those from someone else`] : []),
  ]
  return (
    <WebAccess web={issue.web} carried={[issue, around, doc || null]} says="Legan treats text or files here as from someone else, so it works without the web" title={`Allow the web for ${issue.id}?`} reads={reads}
      until="From the next run on this issue, Legan can search the web and open pages, until something new from someone else arrives here."
      onAnswer={allowed => api().issues.allowWeb(issue.id, allowed)} />
  )
}
