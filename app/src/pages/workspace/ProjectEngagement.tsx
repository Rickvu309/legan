import { useEffect, useMemo, useState } from 'react'
import type { Doc, Project, Workspace } from '../../../../shared/index.ts'
import { IssueRow, ResourceLink } from '../../design-system/index.ts'
import { documentMark } from '../../lib/documentMark.ts'
import { followText } from '../../lib/files/followText.ts'
import { openFilePreview } from '../../lib/files/FileView.tsx'
import { KINDS, kindOf } from '../../lib/files/files.ts'
import { hrefTo } from '../../lib/router.ts'
import { useStore } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { agentDocument, documentRole, personOf, recentlyEdited } from './documents/index.ts'
import { useNewDocumentItems } from './documents/pages.ts'
import { shortDate } from './kit/dates.ts'
import { ProjectResources } from './ProjectResources.tsx'
import { ProjectSection, ShowAll } from './ProjectSection.tsx'
import { LINK_ROWS, WORK_ROWS, engagement, type Deliverable, type Result, type SourceText } from './projectEngagement.ts'

type ProjectEngagementProps = {
  p: Project
  who: string
  set: (changes: Partial<Project>, note?: string) => void
}

type People = Parameters<typeof personOf>[1]

function dayOf(d: Doc): string {
  if (d.updated) return d.updated
  const at = d.touched || Date.parse(d.updatedAt ?? d.createdAt ?? '')
  return at ? shortDate(new Date(at)) : ''
}

function madeBy({ doc: d, says }: Extract<Deliverable, { kind: 'doc' }>, people: People, me: string, workspace: Workspace): string {
  const author = d.owner ?? d.createdBy
  const kind = d.kind === 'deck' ? 'Deck' : 'Document'
  return [author ? `${kind} by ${personOf(author, people, me, workspace).name}` : kind, ...says, dayOf(d)].filter(Boolean).join(', ')
}

function FileLink({ file: { id, title, at } }: { file: Result }) {
  const kind = kindOf(title)
  const { icon, label } = kind ? KINDS[kind] : { icon: 'file', label: 'File' }
  return <ResourceLink variant="plain" className="ws-res" icon={icon} title={title} subtitle={`${label} by Legan, ${shortDate(new Date(at))}`} onClick={() => openFilePreview({ fileId: id, name: title })} />
}

export function ProjectEngagement({ p, who, set }: ProjectEngagementProps) {
  const documents = useStore(s => s.documents)
  const issues = useStore(s => s.issues)
  const people = useStore(s => s.people)
  const workspace = useStore(s => s.workspace)
  const settings = useStore(s => s.settings)
  const session = useStore(s => s.session)
  const teams = useStore(s => s.teams)
  const projects = useStore(s => s.projects)
  const activity = useStore(s => s.activity)
  const documentVersions = useStore(s => s.documentVersions)
  const me = session.me
  const { resultsOf } = actions
  const results = useMemo(() => resultsOf?.(issues.filter(i => i.project === p.id).map(i => i.id), { activity, documents, documentVersions, session }), [resultsOf, issues, p.id, activity, documents, documentVersions, session])
  const [current, setCurrent] = useState<SourceText>(new Map())
  useEffect(() => {
    let active = true
    setCurrent(new Map())
    for (const { fileId, text } of p.files ?? []) {
      if (fileId && text === 'waiting') void followText(fileId, { readOnly: true }).then(read => {
        if (active && read) setCurrent(previous => new Map(previous).set(fileId, read))
      })
    }
    return () => { active = false }
  }, [p.files])
  const { deliverables: made, work, sources, reads } = useMemo(() => engagement(p, recentlyEdited(documents), issues, {
    current,
    canSee: d => !!documentRole(d, me),
    agentReads: d => agentDocument({ settings, people, session, teams, projects }, d),
  }, results), [current, p, documents, issues, results, me, settings, people, session, teams, projects])
  const newItems = useNewDocumentItems({ project: p.id })
  const [madeOpen, setMadeOpen] = useState(true)
  const [allMade, setAllMade] = useState(false)
  const [workOpen, setWorkOpen] = useState(true)
  const rows = work.slice(0, WORK_ROWS)
  const keys = IssueRow.keyColumn(rows.map(i => i.id))

  return (
    <>
      <ProjectSection className="ws-pmade" title="Deliverables" open={madeOpen} onToggle={() => setMadeOpen(o => !o)}
        count={made.length ? String(made.length) : null} addLabel="New deliverable" addItems={newItems}>
        {made.length
          ? <><div className="ws-pdeliv">
            {(allMade ? made : made.slice(0, LINK_ROWS)).map(d => d.kind === 'file' ? <FileLink key={d.file.id} file={d.file} />
              : <ResourceLink key={d.doc.id} variant="plain" className="ws-res" icon={documentMark(d.doc)} title={d.doc.title} subtitle={madeBy(d, people, me, workspace)} to={'/document/' + d.doc.id} />)}
          </div>
          <ShowAll total={made.length} limit={LINK_ROWS} all={allMade} onToggle={() => setAllMade(a => !a)} /></>
          : <p className="ws-psec-empty">Reports, decks and files made for this project show up here</p>}
      </ProjectSection>

      <ProjectSection className="ws-pwork" title="Work" open={workOpen} onToggle={() => setWorkOpen(o => !o)}
        count={work.length ? `${work.length} open` : null} addLabel="New issue" onAdd={() => actions.newIssue?.({ project: p.id, team: p.team })}
        more={work.length > WORK_ROWS && <a href={hrefTo('/project/' + p.id + '?tab=issues')}>View all</a>}>
        {rows.length
          ? <div className="ws-pwork-list" role="list" style={keys}>
            {rows.map(i => <IssueRow key={i.id} role="listitem" id={i.id} title={i.title} status={i.status} due={i.due ?? null} assignee={i.assignee} to={'/issue/' + i.id} />)}
          </div>
          : <p className="ws-psec-empty">Open issues for this project show up here</p>}
      </ProjectSection>

      <ProjectResources p={p} who={who} set={set} sources={sources} reads={reads} />
    </>
  )
}
