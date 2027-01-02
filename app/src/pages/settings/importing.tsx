import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import type { ImportField, Team } from '../../../../shared/index.ts'
import { useStore, update, getState, type AppState } from '../../lib/store.ts'
import { availableTeam } from '../../lib/teamState.ts'
import { available, officeOpen } from '../../lib/available.ts'
import { may } from '../../lib/rights/rights.ts'
import { stamped, whenText } from '../../lib/when.ts'
import { readImport } from '../../lib/importText/importText.ts'
import { readCsv, guessAll, mapRows, importedIssues, needsOwner } from './importRows.ts'
import { navigate } from '../../lib/router.ts'
import { shownHost } from '../../lib/mode.ts'
import { Select, SettingsSection, SettingsCard, SettingsRow, PrefixInput, Button, Icon, CutText, EmptyState, Dialog, openDialog, toast } from '../../design-system/index.ts'
import { FieldError, Page, Bar, MetaGap, download, csvCell, nameOf, logAudit, me } from './kit.tsx'

const IMPORT_FIELDS: ImportField[] = ['Title', 'Description', 'Owner', 'Team', 'Due date', 'Creation date', 'Priority']
const FIELDS: string[] = [...IMPORT_FIELDS, 'Skip column']
const FINISHED = 'Jan 15, 2027, 9:14 AM ICT'
const STARTED = 'Jan 15, 2027, 9:12 AM'

const errorText = (err: unknown): string => (err as Error).message

const MISSING: [number, string][] = [[17, 'Confirm arrival date'], [29, 'Share meeting notes'], [54, 'Review Lotus proposal'], [112, 'Get client sign-off'], [190, 'Update contact list'], [203, 'Send monthly report']]

type ImportDraft = NonNullable<AppState['importDraft']>

function sampleDraft(source = 'CSV file'): ImportDraft {
  const { people, teams } = getState()
  const email = people.find(p => p.id === 'ln')?.email || me().email || ''
  const team = teams.find(t => availableTeam(t) && t.id === 'cl') ?? teams.find(availableTeam)
  const miss = new Map(MISSING)
  const rows = Array.from({ length: 212 }, (_, i) => {
    const n = i + 1, missing = miss.get(n + 1)
    return [missing ?? (n === 1 ? 'Send kickoff notes' : `Client task ${n}`), missing ? '' : email, team?.name || '', '2027-01-19', `CL-${1041 + n}`]
  })
  return { file: 'clients.csv', source, headers: ['task', 'assignee', 'group', 'deadline', 'internal_id'], rows }
}

export function ImportWorker() {
  const job = useStore(s => s.importJob)
  useEffect(() => {
    if (job?.status !== 'running' || !may('importJob')) return
    const timer = setTimeout(() => {
      const state = getState()
      if (state.importJob !== job) return
      const processed = job.processed! + Math.max(4, Math.ceil(job.total / 22))
      if (processed < job.total) {
        update({ importJob: { ...job, processed } })
        return
      }
      const { pending, ...result } = job
      const issues = importedIssues(state, pending!, job.startedBy)
      update({
        issues: [...issues, ...state.issues],
        importJob: { ...result, created: issues.length, status: 'done', finished: stamped(FINISHED) },
      })
      logAudit(job.startedBy, `Imported ${issues.length} ${issues.length === 1 ? 'issue' : 'issues'} from ${job.file}`)
      toast('Import complete', { action: 'View results', onAction: () => navigate('/settings/import/results') })
    }, 350)
    return () => clearTimeout(timer)
  }, [job])
  return null
}

const skippedLabel = (n: number) => `${n} ${n === 1 ? 'row' : 'rows'} skipped`
const undatedNote = (n: number, total: number) => n === 0 ? '' : ` ${total === 1 ? 'The issue' : `${n} of the issues`} will have no creation date, because Legan can’t read the date in the file. Write it as YYYY-MM-DD.`
const teamLabel = (teams: readonly Team[], id: string | null | undefined) => teams.find(t => t.id === id)?.name ?? 'multiple teams'

type StepProps = { icon: string; title: ReactNode; sub?: ReactNode; children?: ReactNode; onClick?: () => void; last?: boolean }

function Step({ icon, title, sub, children, onClick, last }: StepProps) {
  return (
    <div className={'s-step' + (onClick ? ' link' : '') + (last ? ' last' : '')} onClick={onClick} role={onClick ? 'link' : undefined} tabIndex={onClick ? 0 : undefined} onKeyDown={onClick ? e => { if (e.key === 'Enter') onClick() } : undefined}>
      <Icon name={icon} />
      <div><div className="a">{title}</div>{sub && <div className="b">{sub}</div>}</div>
      {children}
    </div>
  )
}

export function ImportPage() {
  const job = useStore(s => s.importJob)
  const teams = useStore(s => s.teams)
  const fileRef = useRef<HTMLInputElement>(null)
  const [fileError, setFileError] = useState('')
  const teamName = teamLabel(teams, job?.team)

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setFileError('')
    const result = await readImport(f)
    if (!fileRef.current?.isConnected) return
    if ('error' in result) return setFileError(result.error)
    let read
    try { read = readCsv(result.text) } catch (err) { toast(errorText(err)); return }
    const { rows, spreadsheetRows } = read
    if (rows.length < 2) { toast('That file has no rows to import'); return }
    update({ importDraft: { file: f.name, source: 'CSV file', headers: rows[0]!.map(h => h.trim() || 'column'), rows: rows.slice(1), spreadsheetRows: spreadsheetRows.slice(1) } })
    navigate('/settings/import/map')
  }
  const sheets = () => { update({ importDraft: sampleDraft('Google Sheets') }); toast('Google Sheets connected'); navigate('/settings/import/map') }
  const workspace = () => openDialog(close => <WorkspaceImport close={close} />)
  const cancel = () => { update({ importJob: null }); toast('Import canceled') }
  const running = job?.status === 'running'
  const office = useStore(officeOpen)
  const workspaceName = useStore(s => s.workspace.name)

  return (
    <Page title="Import" about={`Bring tasks from a CSV file into ${workspaceName}. They wait as private issues until Office opens.`} sub={`Bring issues and documents into ${getState().workspace.name}. Imported issues stay private until you share them with Legan or add them to a project.`}>
      {job && (
        <SettingsSection className="s-section" title={running ? 'Import in progress' : 'Last import'}>
          <SettingsCard flush>
            <div className="s-steps">
              <Step icon="statusDone" title={`Uploaded ${job.file}`} sub={<>{job.rows} rows<MetaGap />{running ? 'Started' : 'Imported'} by {nameOf(job.startedBy)}<MetaGap />{whenText(job.started)}</>} />
              <Step icon="statusDone" title="Matched columns" sub={job.columns.join(', ')} />
              <Step icon={running ? 'statusInProgress' : 'statusDone'} title={`${running ? 'Creating' : 'Created'} issues in ${teamName}`} sub={`${running ? job.processed : job.created} of ${job.total} ${running ? 'processed' : 'issues'}`}>
                {running && <span className="bar"><Bar value={(job.processed! / job.total) * 100} /></span>}
              </Step>
              {job.skipped.length > 0 && <Step last icon="sSkip" title={skippedLabel(job.skipped.length)} onClick={() => navigate('/settings/import/results')} />}
              <div className="s-stepfoot" style={{ margin: '19px -16px 0', padding: '12px 16px 16px' }}>
                {running
                  ? <Button style={{ width: 112 }} onClick={cancel}>Cancel import</Button>
                  : <Button onClick={() => navigate('/settings/import/results')}>View results</Button>}
              </div>
            </div>
          </SettingsCard>
        </SettingsSection>
      )}

      <SettingsSection className="s-section" title="Import from">
        <SettingsCard flush>
          <SettingsRow label="CSV file" description={office ? 'Issues with title, owner, team and due date.' : 'One task in each row, with its title, owner, team and due date.'} style={fileError ? { paddingBottom: 0 } : undefined}>
            <Button style={{ width: 100 }} disabled={running} aria-describedby={fileError ? 'import-file-error' : undefined} onClick={() => fileRef.current?.click()}>Choose file</Button>
          </SettingsRow>
          {fileError && (
            <div style={{ marginInline: 'var(--space-4)', paddingBottom: 'var(--space-4)', overflowWrap: 'anywhere', boxShadow: '0 1px 0 var(--hairline)' }}>
              <FieldError id="import-file-error">{fileError}</FieldError>
            </div>
          )}
          {available('integrations') && <SettingsRow label="Google Sheets" description="Pick a sheet and match columns."><Button style={{ width: 100 }} disabled={running} onClick={sheets}>Connect</Button></SettingsRow>}
          {available('localWorkspace') && <SettingsRow label="Another workspace" description="Move teams, issues and documents between workspaces."><Button style={{ width: 100 }} disabled={running} onClick={workspace}>Start</Button></SettingsRow>}
        </SettingsCard>
        <input ref={fileRef} type="file" accept=".csv,.tsv,.txt,text/csv" hidden onChange={onFile} aria-label="Choose a CSV file" data-testid="import-file" />
      </SettingsSection>
    </Page>
  )
}

function WorkspaceImport({ close }: { close: () => void }) {
  const [url, setUrl] = useState('')
  const [err, setErr] = useState('')
  const go = () => {
    const slug = url.trim().toLowerCase()
    if (!/^[a-z0-9-]{3,}$/.test(slug)) return setErr('Enter the workspace URL, like acme')
    if (slug === getState().workspace.slug) return setErr('That is this workspace')
    toast(`Request sent to the admins of ${slug}`)
    close()
  }
  return (
    <Dialog onClose={close} width={460} title="Import from another workspace" className="s-dlg"
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" onClick={go}>Send request</Button></>}>
      <div className="dialog-body" style={{ paddingTop: 0 }}>
        <div className="fl">Workspace URL</div>
        <PrefixInput prefix={`${shownHost()}/`} autoFocus value={url} aria-label="Workspace URL" error={!!err}
          onChange={v => { setUrl(v); setErr('') }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); go() } }} spellCheck={false} />
        {err ? <div className="s-err" style={{ padding: '8px 0 0' }}>{err}</div> : <div className="help">An admin of that workspace approves the move. Imported issues stay private until you share them with Legan or add them to a project.</div>}
      </div>
    </Dialog>
  )
}

const CRUMBS = { to: '/settings/import', label: 'Import' }

export function MapColumns() {
  const stored = useStore(s => s.importDraft)
  const draft = useMemo(() => stored ?? (available('integrations') ? sampleDraft() : null), [stored])
  useEffect(() => { if (!draft) navigate('/settings/import', { replace: true }) }, [draft])
  return draft ? <MapDraft draft={draft} /> : null
}

function MapDraft({ draft }: { draft: ImportDraft }) {
  const teams = useStore(s => s.teams)
  const people = useStore(s => s.people)
  const running = useStore(s => s.importJob?.status === 'running')
  const office = useStore(officeOpen)
  const [map, setMap] = useState<string[]>(() => guessAll(draft.headers))
  useEffect(() => { setMap(guessAll(draft.headers)) }, [draft])
  const open = useMemo(() => teams.filter(availableTeam), [teams])
  const team = open.find(t => t.id === 'cl') ?? open[0]

  const titleAt = map.indexOf('Title'), ownerAt = map.indexOf('Owner')
  const dupes = IMPORT_FIELDS.filter(f => map.filter(m => m === f).length > 1)
  const { ready, skipped, undated } = useMemo(() => mapRows(draft.rows, map, { teams: open, people, defaultTeam: team, spreadsheetRows: draft.spreadsheetRows }), [draft, map, open, people, team])
  const total = ready.length
  const destinations = new Set([...ready, ...skipped].map(row => row.team).filter(Boolean))
  const destination = destinations.size > 1 ? null : [...destinations][0] ?? team?.id
  const problem = running ? 'An import is already running' : titleAt < 0 ? 'Map one column to Title' : dupes.length ? `${dupes[0]} is mapped to more than one column` : ''

  const start = () => {
    if (problem) return
    const m = me()
    update({
      importJob: {
        file: draft.file, startedBy: m.id, started: stamped(STARTED), finished: total ? null : stamped(FINISHED), team: destination,
        rows: draft.rows.length, total, created: 0, processed: 0, pending: ready,
        status: total ? 'running' : 'done', columns: IMPORT_FIELDS.filter(f => map.includes(f)), skipped,
      },
      importDraft: null,
    })
    navigate(total ? '/settings/import' : '/settings/import/results')
  }

  return (
    <Page crumbs={CRUMBS} title="Map columns" sub={<>{draft.file}<MetaGap />{draft.rows.length} rows<MetaGap />Import to {teamLabel(teams, destination)}</>}>
      <div className="s-maphead s-mapgrid"><div>CSV column</div><div>First value</div><div>{office ? 'Issue field' : 'Field'}</div></div>
      {draft.headers.map((h, i) => (
        <div key={i} className="s-maprow s-mapgrid">
          <div>{h}</div>
          <div className="val"><CutText className="s-clip">{draft.rows[0]?.[i] ?? ''}</CutText></div>
          <div><Select variant="field" value={map[i]} options={FIELDS} onChange={v => setMap(m => m.map((x, j) => j === i ? v : x))} ariaLabel={`Field for ${h}`} style={{ width: 160 }} width={160} /></div>
        </div>
      ))}
      <SettingsCard className="s-note-card">
        <Icon name={problem ? 'sSkip' : 'statusInProgress'} />
        <div>
          {problem ? <><div className="a">{problem}</div>{!running && <div className="b">Pick a field for each column you want to bring in.</div>}</> :
            skipped.length > 0 ? <><div className="a">{skippedLabel(skipped.length)}</div><div className="b">We’ll import {total} private issue{total === 1 ? '' : 's'} and skip {skipped.length === 1 ? 'this row' : `these ${skipped.length} rows`}.{undatedNote(undated, total)}</div></> :
            <><div className="a">Ready to import</div><div className="b">We’ll import {total} private issue{total === 1 ? '' : 's'}{ownerAt < 0 ? ' without owners' : ''}.{undatedNote(undated, total)}</div></>}
        </div>
      </SettingsCard>
      <div className="s-actions" style={{ marginTop: 24 }}>
        <Button onClick={() => { update({ importDraft: null }); navigate('/settings/import') }}>Cancel</Button>
        <Button kind="primary" disabled={!!problem} onClick={start}>{total || problem ? 'Start import' : 'Review skipped rows'}</Button>
      </div>
    </Page>
  )
}

function CorrectRows({ close, count }: { close: () => void; count: number }) {
  const people = useStore(s => s.people)
  const [owner, setOwner] = useState(me().id)
  const run = () => {
    const state = getState()
    const job = state.importJob
    if (job?.status !== 'done' || !state.people.some(p => p.id === owner)) return close()
    const rows = job.skipped.filter(needsOwner).map(row => ({ ...row, assignee: owner }))
    if (!rows.length) return close()
    const issues = importedIssues(state, rows, state.session.me)
    update({
      issues: [...issues, ...state.issues],
      importJob: { ...job, created: job.created + issues.length, total: job.total + issues.length, skipped: job.skipped.filter(row => !needsOwner(row)) },
    })
    const corrected = `${count} corrected row${count === 1 ? '' : 's'}`
    logAudit(me().id, `Imported ${corrected} from ${job.file}`)
    toast(`${corrected} imported`)
    close()
  }
  return (
    <Dialog onClose={close} width={460} title="Import corrected rows" className="s-dlg"
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" onClick={run}>Import {count} row{count === 1 ? '' : 's'}</Button></>}>
      <div className="dialog-body" style={{ paddingTop: 0 }}>
        <div className="fl">Owner for these rows</div>
        <Select variant="field" value={owner} options={people.map(p => ({ value: p.id, label: p.name }))} onChange={setOwner} ariaLabel="Owner" style={{ width: 220 }} width={220} />
        <div className="help">This owner applies only to rows with a missing or unknown owner.</div>
      </div>
    </Dialog>
  )
}

export function ImportResults() {
  const job = useStore(s => s.importJob)
  const teams = useStore(s => s.teams)
  const office = useStore(officeOpen)
  if (!job) return <Page crumbs={CRUMBS}><EmptyState title="No imports yet" /></Page>
  const done = job.status === 'done'
  const teamName = teamLabel(teams, job.team)
  const correctable = job.skipped.filter(needsOwner).length
  const n = job.skipped.length
  const created = job.created
  const openIssues = () => navigate(job.team ? '/team/' + job.team + '/issues?tab=all' : '/issues?tab=created')
  const save = () => {
    download('skipped-rows.csv', [['Row', 'Title', 'Reason'], ...job.skipped.map(r => [r.row, r.title, r.error])].map(r => r.map(csvCell).join(',')).join('\n'))
    toast('Downloaded skipped-rows.csv')
  }
  return (
    <Page crumbs={CRUMBS} title={done ? 'Import complete' : 'Import in progress'} sub={<>{job.file}<MetaGap />{whenText(done ? job.finished : job.started)}</>}>
      <div style={{ marginTop: 44.4, display: 'flex', flexDirection: 'column', gap: 14, padding: '0 16px' }}>
        <div className="s-result">
          <Icon name={done ? 'statusDone' : 'statusInProgress'} style={{ marginTop: 1 }} />
          <div><div className="a">{done ? created + (created === 1 ? ' private issue created' : ' private issues created') : job.processed + ' of ' + job.total + ' rows processed'}</div><div className="b">{teamName}<MetaGap />No agents were given access.</div></div>
        </div>
        {n > 0 && (
          <div className="s-result">
            <Icon name="sSkip" style={{ marginTop: 1 }} />
            <div><div className="a">{skippedLabel(n)}</div><div className="b">{correctable === n ? 'Assign an owner to import these rows.' : 'Fix the indicated fields in the source file.'}</div></div>
          </div>
        )}
      </div>
      {n > 0 ? (
        <>
          <div className="s-rtable" style={{ marginTop: 19.4 }}>
            <div className="s-rhead"><div>Row</div><div>Title</div></div>
            {job.skipped.map(r => <div key={r.row} className="s-rrow"><div className="n">{r.row}</div><div>{r.title || 'Untitled'}<div className="s-skip-reason">{r.error}</div></div></div>)}
          </div>
          <div className="s-actions" style={{ marginTop: 24 }}>
            <Button onClick={save}>Download skipped rows</Button>
            {done && correctable > 0 && <Button kind="primary" onClick={() => openDialog(close => <CorrectRows close={close} count={correctable} />)}>Import corrected rows</Button>}
          </div>
        </>
      ) : null}
      {office && done && created > 0 && (
        <div className="s-actions" style={{ marginTop: 28, justifyContent: 'flex-start' }}>
          <Button onClick={openIssues}>View issues</Button>
        </div>
      )}
    </Page>
  )
}
