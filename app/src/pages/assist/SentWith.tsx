import { memo, useEffect, useId, useMemo, useState } from 'react'
import { Button, Icon, Menu, Tooltip, useCut, usePopover } from '../../design-system/index.ts'
import { useStore } from '../../lib/store.ts'
import type { AppState } from '../../lib/store.ts'
import type { Doc, Issue } from '../../../../shared/index.ts'
import { navigate } from '../../lib/router.ts'
import { api } from '../../lib/remote/index.ts'
import { agentDocument, agentIssue } from './access.ts'
import { hostedRuns } from './sessions.ts'
import { knownFiles, sentDocuments, sentFiles } from './sentWith.ts'
import { buildSends } from './buildInputs.ts'
import { documentMark } from '../../lib/documentMark.ts'

const UNREAD_NOTE: Record<string, string> = { failed: 'Couldn’t read', unsupported: 'Can’t read this kind of file', waiting: 'Couldn’t read it then', unread: 'Legan started without this file’s text' }

type SentSession = Parameters<typeof sentDocuments>[1]
type SentRun = Parameters<typeof sentDocuments>[2]
type StoredRun = NonNullable<AppState['agentRuns']>[number]
type FetchedRun = { state?: string; issueId?: string | null; documentId?: string | null; sources?: string[]; inputs?: Parameters<typeof sentFiles>[0] }
type RunsWithGet = NonNullable<ReturnType<typeof hostedRuns>> & { get?: (runId: string) => Promise<FetchedRun | null | undefined> }
type SentDoc = { id: string; title: string; kind?: string }
type Sent = { notes?: string[]; issue: { id: string; title: string } | null; docs: SentDoc[]; files: ReturnType<typeof sentFiles> }

const openFile = (fileId: string) => window.open(api().files.downloadUrl(fileId), '_blank', 'noopener')

const fetched = new WeakMap<RunsWithGet, Map<string, Promise<FetchedRun | null | undefined>>>()

const recordsOf = (runs: RunsWithGet) => {
  if (!fetched.has(runs)) fetched.set(runs, new Map())
  return fetched.get(runs)!
}

const storedOf = (s: AppState, run: SentRun): StoredRun | null => s.agentRuns?.find(r => r.id === run.id) ?? null
const missing = (record: StoredRun | null) => !record || record.sources === undefined || record.inputs === undefined

function useRunRecord(runId: string | undefined, wanted: boolean) {
  const runs: RunsWithGet | null = wanted ? hostedRuns() : null
  const [got, setGot] = useState<FetchedRun | null>(null)
  useEffect(() => {
    if (!runId || !runs?.get) return
    const records = recordsOf(runs)
    if (!records.has(runId)) records.set(runId, Promise.resolve().then(() => runs.get!(runId)).catch(() => null))
    let live = true
    records.get(runId)!.then(run => { if (live) setGot(run ?? null) })
    return () => { live = false }
  }, [runId, runs])
  return runs ? got : null
}

function recordOf(stored: StoredRun | null, got: FetchedRun | null) {
  if (!stored && !got) return null
  return {
    queued: (stored?.state ?? got?.state) === 'queued',
    issue: stored?.issue ?? got?.issueId ?? null,
    document: stored?.document ?? got?.documentId ?? null,
    sources: stored?.sources ?? got?.sources,
    inputs: stored?.inputs ?? got?.inputs,
  }
}

function sentOf(s: AppState, session: SentSession, run: SentRun, got: FetchedRun | null) {
  const record = recordOf(storedOf(s, run), got)
  const issue = record?.issue ? s.issues.find(i => i.id === record.issue && agentIssue(s, i)) ?? null : null
  const docs = sentDocuments(record, session, run)
    .map(id => s.documents.find(d => d.id === id && agentDocument(s, d)) ?? null)
    .filter((d): d is Doc => Boolean(d))
  const files = sentFiles(record?.inputs, knownFiles(s.projects, s.issues), record?.queued)
  if (!issue && !docs.length && !files.length) return ''
  return JSON.stringify({ issue: issue && { id: issue.id, title: issue.title }, docs: docs.map(d => ({ id: d.id, title: d.title, kind: d.kind })), files })
}

function useSent(session: SentSession, run: SentRun) {
  const wanted = useStore(s => (run ? missing(storedOf(s, run)) : false))
  const got = useRunRecord(run?.id, wanted)
  const sent = useStore(s => (run ? sentOf(s, session, run, got) : ''))
  return useMemo((): Sent | null => (sent ? JSON.parse(sent) : null), [sent])
}

const SHOWN_DOCS = 3
const titleOf = (doc: SentDoc): string => doc.title?.trim() || 'Untitled'

function MoreDocs({ docs }: { docs: SentDoc[] }) {
  const pop = usePopover<HTMLButtonElement>()
  const label = docs.length === 1 ? '1 more document' : `${docs.length} more documents`
  return (
    <>
      <Button ref={pop.ref} size="sm" variant="ghost" aria-haspopup="menu" aria-expanded={pop.open} aria-label={label} onClick={pop.toggle}>
        {'+' + docs.length}
      </Button>
      {pop.open && (
        <Menu anchor={pop.anchor} onClose={pop.close} align="end" width={280} label={label}
          items={docs.map(d => ({ id: d.id, label: titleOf(d), icon: documentMark(d), onSelect: () => navigate('/document/' + d.id) }))} />
      )}
    </>
  )
}

function FileCount({ files, menuLabel }: { files: Sent['files']; menuLabel: string }) {
  const pop = usePopover<HTMLButtonElement>()
  const unread = files.filter(f => f.unread).length
  const label = files.length === 1 ? '1 file' : `${files.length} files`
  return (
    <>
      <Button ref={pop.ref} size="sm" variant="ghost" icon="attach" aria-haspopup="menu" aria-expanded={pop.open}
        aria-label={unread ? `${label}, Legan couldn’t read ${unread}` : label} onClick={pop.toggle}>
        {label}{unread > 0 && <Icon name="alertCircle" />}
      </Button>
      {pop.open && (
        <Menu anchor={pop.anchor} onClose={pop.close} align="end" width={280} label={menuLabel}
          items={files.map(f => ({
            id: f.fileId,
            label: f.name,
            iconNode: <Icon name={f.unread ? 'alertCircle' : 'file'} />,
            trail: f.unread ? <span className="ses-sent-unread">{UNREAD_NOTE[f.unread]}</span> : f.image && <span className="ses-sent-kind">Image</span>,
            onSelect: () => openFile(f.fileId),
          }))} />
      )}
    </>
  )
}

function DocChip({ doc }: { doc: SentDoc }) {
  const [nameRef, cut] = useCut<HTMLSpanElement>()
  return (
    <Tooltip label={cut ? titleOf(doc) : ''}>
      <Button size="sm" variant="ghost" className="ses-sent-doc" icon={documentMark(doc)} to={'/document/' + doc.id}><span ref={nameRef} className="ses-sent-name">{titleOf(doc)}</span></Button>
    </Tooltip>
  )
}

function SentRow({ sent, label, menuLabel, lead = false }: { sent: Sent; label: string; menuLabel: string; lead?: boolean }) {
  const id = useId()
  const chips = (
    <>
      {sent.issue && (
        <Button size="sm" variant="ghost" icon="issues" to={'/issue/' + sent.issue.id} title={sent.issue.title}>{sent.issue.id}</Button>
      )}
      {sent.docs.slice(0, SHOWN_DOCS).map(d => <DocChip key={d.id} doc={d} />)}
      {sent.docs.length > SHOWN_DOCS && <MoreDocs docs={sent.docs.slice(SHOWN_DOCS)} />}
      {sent.files.length > 0 && <FileCount files={sent.files} menuLabel={menuLabel} />}
    </>
  )
  if (!lead) return <div className="ses-prompt-row ses-sent" role="group" aria-label={label}>{chips}</div>
  return (
    <div className="ses-sent ses-sent-before" role="group" aria-labelledby={id}>
      <span id={id} className="ses-sent-lead">{label}</span>
      <div className="ses-sent-chips">{chips}</div>
      {sent.notes?.map(note => <span key={note} className="ses-sent-note">{note}</span>)}
    </div>
  )
}

export function SentWith({ session, run }: { session: SentSession; run: SentRun }) {
  const sent = useSent(session, run)
  if (!sent) return null
  return <SentRow sent={sent} label="Sent with" menuLabel="Files sent with this message" />
}

export const BuildSends = memo(function BuildSends(props: { issueId: string } | { draft: Pick<Issue, 'project' | 'files'> }) {
  const target = 'issueId' in props ? props.issueId : props.draft
  const issue = useStore(s => typeof target === 'string' ? s.issues.find(i => i.id === target) : null)
  const documents = useStore(s => s.documents)
  const projects = useStore(s => s.projects)
  const teams = useStore(s => s.teams)
  const session = useStore(s => s.session)
  const people = useStore(s => s.people)
  const settings = useStore(s => s.settings)
  const sent = useMemo(() => buildSends({
    issues: issue ? [issue] : [], documents, projects, teams, session, people, settings,
  }, target), [target, issue, documents, projects, teams, session, people, settings])
  if (!sent) return null
  return <SentRow sent={sent} label="Build sends" menuLabel="Files Build sends" lead />
})
