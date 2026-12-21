import { useEffect, useId, useMemo, useState } from 'react'
import { Button, Icon, Menu, Tooltip, useCut, usePopover } from '../../design-system'
import { useStore } from '../../lib/store.js'
import { navigate } from '../../lib/router.js'
import { api } from '../../lib/remote/index.js'
import { agentDocument, agentIssue } from './access.js'
import { hostedRuns } from './sessions.js'
import { knownFiles, sentDocuments, sentFiles } from './sentWith.js'
import { buildSends } from './buildInputs.js'
import { documentMark } from '../../lib/documentMark.js'

const UNREAD_NOTE = { failed: 'Couldn’t read', unsupported: 'Can’t read this kind of file' }

const openFile = fileId => window.open(api().files.downloadUrl(fileId), '_blank', 'noopener')

const fetched = new WeakMap()

const recordsOf = runs => {
  if (!fetched.has(runs)) fetched.set(runs, new Map())
  return fetched.get(runs)
}

const storedOf = (s, run) => s.agentRuns?.find(r => r.id === run.id) ?? null
const missing = record => !record || record.sources === undefined || record.inputs === undefined

function useRunRecord(runId, wanted) {
  const runs = wanted ? hostedRuns() : null
  const [got, setGot] = useState(null)
  useEffect(() => {
    if (!runId || !runs?.get) return
    const records = recordsOf(runs)
    if (!records.has(runId)) records.set(runId, Promise.resolve().then(() => runs.get(runId)).catch(() => null))
    let live = true
    records.get(runId).then(run => { if (live) setGot(run ?? null) })
    return () => { live = false }
  }, [runId, runs])
  return runs ? got : null
}

function recordOf(stored, got) {
  if (!stored && !got) return null
  return {
    issue: stored?.issue ?? got?.issueId ?? null,
    document: stored?.document ?? got?.documentId ?? null,
    sources: stored?.sources ?? got?.sources,
    inputs: stored?.inputs ?? got?.inputs,
  }
}

function sentOf(s, session, run, got) {
  const record = recordOf(storedOf(s, run), got)
  const issue = record?.issue ? s.issues.find(i => i.id === record.issue && agentIssue(s, i)) ?? null : null
  const docs = sentDocuments(record, session, run)
    .map(id => s.documents.find(d => d.id === id && agentDocument(s, d)) ?? null)
    .filter(Boolean)
  const files = sentFiles(record?.inputs, knownFiles(s.projects, s.issues))
  if (!issue && !docs.length && !files.length) return ''
  return JSON.stringify({ issue: issue && { id: issue.id, title: issue.title }, docs: docs.map(d => ({ id: d.id, title: d.title, kind: d.kind })), files })
}

function useSent(session, run) {
  const wanted = useStore(s => (run ? missing(storedOf(s, run)) : false))
  const got = useRunRecord(run?.id, wanted)
  const sent = useStore(s => (run ? sentOf(s, session, run, got) : ''))
  return useMemo(() => (sent ? JSON.parse(sent) : null), [sent])
}

const SHOWN_DOCS = 3

function MoreDocs({ docs }) {
  const pop = usePopover()
  const label = docs.length === 1 ? '1 more document' : `${docs.length} more documents`
  return (
    <>
      <Button ref={pop.ref} size="sm" variant="ghost" aria-haspopup="menu" aria-expanded={pop.open} aria-label={label} onClick={pop.toggle}>
        {'+' + docs.length}
      </Button>
      {pop.open && (
        <Menu anchor={pop.anchor} onClose={pop.close} align="end" width={280} label={label}
          items={docs.map(d => ({ id: d.id, label: d.title, icon: documentMark(d), onSelect: () => navigate('/document/' + d.id) }))} />
      )}
    </>
  )
}

function FileCount({ files, menuLabel }) {
  const pop = usePopover()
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

function DocChip({ doc }) {
  const [nameRef, cut] = useCut()
  return (
    <Tooltip label={cut ? doc.title : ''}>
      <Button size="sm" variant="ghost" className="ses-sent-doc" icon={documentMark(doc)} to={'/document/' + doc.id}><span ref={nameRef} className="ses-sent-name">{doc.title}</span></Button>
    </Tooltip>
  )
}

function SentRow({ sent, label, menuLabel, lead = false }) {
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
    </div>
  )
}

export function SentWith({ session, run }) {
  const sent = useSent(session, run)
  if (!sent) return null
  return <SentRow sent={sent} label="Sent with" menuLabel="Files sent with this run" />
}

export function BuildSends({ issueId }) {
  const json = useStore(s => JSON.stringify(buildSends(s, issueId)))
  const sent = useMemo(() => JSON.parse(json), [json])
  if (!sent) return null
  return <SentRow sent={sent} label="Build sends" menuLabel="Files Build sends" lead />
}
