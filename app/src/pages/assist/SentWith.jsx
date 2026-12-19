import { useEffect, useMemo, useState } from 'react'
import { Button, Icon, Menu, usePopover } from '../../design-system'
import { useStore } from '../../lib/store.js'
import { api } from '../../lib/remote/index.js'
import { agentDocument, agentIssue } from './access.js'
import { hostedRuns } from './sessions.js'
import { knownFiles, sentDocuments, sentFiles } from './sentWith.js'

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
  return JSON.stringify({ issue: issue && { id: issue.id, title: issue.title }, docs: docs.map(d => ({ id: d.id, title: d.title, deck: d.kind === 'deck' })), files })
}

function useSent(session, run) {
  const wanted = useStore(s => (run ? missing(storedOf(s, run)) : false))
  const got = useRunRecord(run?.id, wanted)
  const sent = useStore(s => (run ? sentOf(s, session, run, got) : ''))
  return useMemo(() => (sent ? JSON.parse(sent) : null), [sent])
}

function FileCount({ files }) {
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
        <Menu anchor={pop.anchor} onClose={pop.close} align="end" width={280} label="Files sent with this run"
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

export function SentWith({ session, run }) {
  const sent = useSent(session, run)
  if (!sent) return null
  return (
    <div className="ses-prompt-row ses-sent" role="group" aria-label="Sent with">
      {sent.issue && (
        <Button size="sm" variant="ghost" icon="issues" to={'/issue/' + sent.issue.id} title={sent.issue.title}>{sent.issue.id}</Button>
      )}
      {sent.docs.map(d => (
        <Button key={d.id} size="sm" variant="ghost" icon={d.deck ? 'deck' : 'docRow'} to={'/document/' + d.id}><span className="ses-sent-name">{d.title}</span></Button>
      ))}
      {sent.files.length > 0 && <FileCount files={sent.files} />}
    </div>
  )
}
