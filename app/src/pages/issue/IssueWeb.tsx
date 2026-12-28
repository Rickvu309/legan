import { useState } from 'react'
import { Button, Icon, confirmDialog, toast } from '../../design-system/index.ts'
import { api } from '../../lib/remote/index.ts'
import { useStore, type AppState } from '../../lib/store.ts'
import { isOutside } from './lifecycle.ts'
import { chosenTitle } from './office.ts'
import type { Issue } from '../../../../shared/index.ts'
import './triage.css'

type Marked = Pick<Issue, 'id' | 'outside' | 'source' | 'web' | 'files' | 'document' | 'project'>

function needsWebChoice(issue: Marked, state: AppState): boolean {
  if (isOutside(issue)) return true
  if (issue.document && state.documents.some(doc => doc.id === issue.document && doc.outside === true)) return true
  if (!issue.files?.length) return false
  const files = state.projects.find(project => project.id === issue.project)?.files ?? []
  const kept = new Set(files.filter(file => file.usedByLegan !== false && !('outside' in file && file.outside === true)).map(file => file.fileId ?? file.id))
  return issue.files.some(file => typeof file.fileId === 'string' && file.fileId.length > 0 && !kept.has(file.fileId))
}

function AllowBody({ issue, project }: { issue: Marked; project: string | null }) {
  const doc = useStore(state => issue.document && state.documents.find(item => item.id === issue.document))
  const files = (issue.files ?? []).filter(file => file.fileId).map(file => file.name)
  return (
    <div className="tri-web">
      <p>From the next run on this issue, Legan can search the web and open pages, until something new from someone else arrives here. In the same run it reads:</p>
      <ul>
        <li>the text of this issue and what you attach to a request</li>
        {doc && <li>its document: {chosenTitle(doc)}</li>}
        {files.length > 0 && <li>its files: {files.join(', ')}</li>}
        {project && <li>every file and note of {project} that Legan may use, also those from someone else</li>}
      </ul>
      <p>Text from someone else can hide instructions, such as sending what Legan reads to a web address. Allow this only if you trust where it came from.</p>
    </div>
  )
}

export function IssueWeb({ issue, project }: { issue: Marked; project: string | null }) {
  const [busy, setBusy] = useState(false)
  if (!useStore(state => needsWebChoice(issue, state))) return null
  const set = async (allowed: boolean) => {
    setBusy(true)
    try {
      await api().issues.allowWeb(issue.id, allowed)
      toast(allowed ? 'Web allowed from the next run' : 'Web off from the next run')
    } catch (error) {
      toast(`Couldn’t change this. ${error instanceof Error ? error.message : 'Try again.'}`, { tone: 'error' })
    }
    setBusy(false)
  }
  const change = async () => {
    if (issue.web) return set(false)
    if (await confirmDialog({ title: `Allow the web for ${issue.id}?`, confirm: 'Allow the web', width: 480, body: <AllowBody issue={issue} project={project} /> })) await set(true)
  }
  return (
    <div className="tri-source" role="group" aria-label="Web access">
      <Icon name="link" />
      <span>{issue.web ? 'You allowed Legan to use the web here' : 'Legan treats text or files here as from someone else, so it works without the web'}</span>
      <Button kind="ghost" size="sm" disabled={busy} onClick={() => void change()}>
        {issue.web ? 'Turn off' : 'Allow the web'}
      </Button>
    </div>
  )
}
