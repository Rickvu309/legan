import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore, update, getState } from '../../lib/store.js'
import { navigate } from '../../lib/router.js'
import { Select, SettingsSection, SettingsCard, SettingsRow, PrefixInput, Button, Icon, EmptyState, Dialog, openDialog, toast } from '../../design-system'
import { Page, Bar, MetaGap, download, csvCell, nameOf, logAudit, me } from './kit.jsx'

const FIELDS = ['Title', 'Description', 'Owner', 'Team', 'Due date', 'Priority', 'Skip column']
const FINISHED = 'Jan 15, 2027, 9:14 AM ICT'

const MISSING = [[17, 'Confirm arrival date'], [29, 'Share meeting notes'], [54, 'Review Lotus proposal'], [112, 'Get client sign-off'], [190, 'Update contact list'], [203, 'Send monthly report']]

function sampleDraft(source = 'CSV file') {
  const miss = new Map(MISSING)
  const rows = Array.from({ length: 212 }, (_, i) => {
    const n = i + 1
    return [miss.get(n) ?? (n === 1 ? 'Send kickoff notes' : `Client task ${n}`), miss.has(n) ? '' : 'lan@minhcorp.vn', 'Client work', '2027-01-19', `CL-${1041 + n}`]
  })
  return { file: 'clients.csv', source, headers: ['task', 'assignee', 'group', 'deadline', 'internal_id'], rows }
}

function parseCsv(text) {
  const out = []
  let row = [], cur = '', q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++ } else q = false } else cur += c }
    else if (c === '"') q = true
    else if (c === ',') { row.push(cur); cur = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; out.push(row); row = [] }
    else cur += c
  }
  if (cur !== '' || row.length) { row.push(cur); out.push(row) }
  return out.filter(r => r.some(x => x.trim() !== ''))
}

function guess(header) {
  const h = header.toLowerCase()
  if (/title|task|name|subject|summary/.test(h)) return 'Title'
  if (/desc|note|detail/.test(h)) return 'Description'
  if (/owner|assign/.test(h)) return 'Owner'
  if (/team|group/.test(h)) return 'Team'
  if (/due|deadline|date/.test(h)) return 'Due date'
  if (/priority/.test(h)) return 'Priority'
  return 'Skip column'
}
function guessAll(headers) {
  const used = new Set()
  return headers.map(h => { const g = guess(h); if (g !== 'Skip column' && used.has(g)) return 'Skip column'; used.add(g); return g })
}

let ticker = null
function runTicker() {
  clearInterval(ticker)
  ticker = setInterval(() => {
    const job = getState().importJob
    if (!job || job.status !== 'running' || !job.live) { clearInterval(ticker); return }
    const created = Math.min(job.total, job.created + Math.max(4, Math.round(job.total / 22)))
    const done = created >= job.total
    update({ importJob: { ...job, created, status: done ? 'done' : 'running', finished: done ? FINISHED : job.finished } })
    if (done) {
      clearInterval(ticker)
      logAudit(job.startedBy, `Imported ${job.total} issues from ${job.file}`)
      toast(`Import complete: ${job.total} issues created`, { action: 'View results', onAction: () => navigate('/settings/import/results') })
    }
  }, 450)
}
if (getState().importJob?.live && getState().importJob.status === 'running') runTicker()

function Meta({ children }) {
  return <div style={{ fontSize: 13, lineHeight: '16px', fontWeight: 500, color: 'var(--muted)', padding: '0 16px', marginTop: -8, marginBottom: 17 }}>{children}</div>
}

function Step({ icon, title, sub, children, onClick, last }) {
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
  const fileRef = useRef(null)
  const teamName = teams.find(t => t.id === job?.team)?.name ?? 'Client work'

  const onFile = async e => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    const rows = parseCsv(await f.text())
    if (rows.length < 2) { toast('That file has no rows to import'); return }
    update({ importDraft: { file: f.name, source: 'CSV file', headers: rows[0].map(h => h.trim() || 'column'), rows: rows.slice(1) } })
    navigate('/settings/import/map')
  }
  const sheets = () => { update({ importDraft: sampleDraft('Google Sheets') }); toast('Google Sheets connected'); navigate('/settings/import/map') }
  const workspace = () => openDialog(close => <WorkspaceImport close={close} />)
  const cancel = () => { update({ importJob: null }); toast('Import canceled') }
  const running = job?.status === 'running'

  return (
    <Page title="Import" sub={`Bring issues and documents into ${getState().workspace.name}. Imported items stay private until shared.`}>
      {job && (
        <SettingsSection className="s-section" title={running ? 'Import in progress' : 'Last import'}>
          <Meta>{job.file}<MetaGap />{running ? 'Started' : 'Imported'} by {nameOf(job.startedBy)}<MetaGap />{job.started}</Meta>
          <SettingsCard flush>
            <div className="s-steps">
              <Step icon="statusDone" title={`Uploaded ${job.file}`} sub={`${job.rows} rows`} />
              <Step icon="statusDone" title="Matched columns" sub={job.columns.join(', ')} />
              <Step icon={running ? 'statusInProgress' : 'statusDone'} title={`${running ? 'Creating' : 'Created'} issues in ${teamName}`} sub={`${job.created} of ${job.total} ${running ? 'created' : 'issues'}`}>
                {running && <span className="bar"><Bar value={(job.created / job.total) * 100} /></span>}
              </Step>
              {job.skipped.length > 0 && <Step last icon="sSkip" title={<>{job.skipped.length} row{job.skipped.length === 1 ? '' : 's'} skipped because the owner is missing</>} onClick={() => navigate('/settings/import/results')} />}
              <div className="s-stepfoot" style={{ margin: '19px -16px 0', padding: '12px 16px 16px' }}>
                {running
                  ? <><Button style={{ width: 112 }} onClick={cancel}>Cancel import</Button><span>Agents can’t read imported items until they’re linked to work.</span></>
                  : <><Button onClick={() => navigate('/settings/import/results')}>View results</Button><span>Agents can’t read imported items until they’re linked to work.</span></>}
              </div>
            </div>
          </SettingsCard>
        </SettingsSection>
      )}

      <SettingsSection className="s-section" title="Import from" style={job ? { marginTop: 32.5 } : undefined}>
        <SettingsCard flush>
          <SettingsRow label="CSV file" description="Issues with title, owner, team and due date."><Button style={{ width: 100 }} onClick={() => fileRef.current?.click()}>Choose file</Button></SettingsRow>
          <SettingsRow label="Google Sheets" description="Pick a sheet and match columns."><Button style={{ width: 100 }} onClick={sheets}>Connect</Button></SettingsRow>
          <SettingsRow label="Another workspace" description="Move teams, issues and documents between workspaces."><Button style={{ width: 100 }} onClick={workspace}>Start</Button></SettingsRow>
        </SettingsCard>
        <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={onFile} aria-label="Choose a CSV file" data-testid="import-file" />
      </SettingsSection>
    </Page>
  )
}

function WorkspaceImport({ close }) {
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
        <PrefixInput prefix="legan.app/" autoFocus value={url} aria-label="Workspace URL" error={!!err}
          onChange={v => { setUrl(v); setErr('') }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); go() } }} spellCheck={false} />
        {err ? <div className="s-err" style={{ padding: '8px 0 0' }}>{err}</div> : <div className="help">An admin of that workspace approves the move. Imported items stay private until shared.</div>}
      </div>
    </Dialog>
  )
}

export function MapColumns() {
  const stored = useStore(s => s.importDraft)
  const teams = useStore(s => s.teams)
  const draft = useMemo(() => stored ?? sampleDraft(), [stored])
  const [map, setMap] = useState(() => guessAll(draft.headers))
  useEffect(() => { setMap(guessAll(draft.headers)) }, [draft])
  const team = teams.find(t => t.id === 'cl') ?? teams[0]

  const titleAt = map.indexOf('Title'), ownerAt = map.indexOf('Owner')
  const dupes = FIELDS.filter(f => f !== 'Skip column' && map.filter(m => m === f).length > 1)
  const skipped = useMemo(() => ownerAt < 0 || titleAt < 0 ? [] : draft.rows.map((r, i) => ({ row: i + 1, title: r[titleAt] ?? '', owner: (r[ownerAt] ?? '').trim() })).filter(r => !r.owner).map(({ row, title }) => ({ row, title })), [draft, ownerAt, titleAt])
  const total = draft.rows.length - skipped.length
  const problem = titleAt < 0 ? 'Map one column to Title' : dupes.length ? `${dupes[0]} is mapped to more than one column` : ''

  const start = () => {
    if (problem) return
    const m = me()
    update({
      importJob: {
        file: draft.file, startedBy: m.id, started: 'Jan 15, 2027, 9:12 AM', finished: null, team: team?.id, rows: draft.rows.length, total, created: 0,
        status: 'running', live: true, columns: FIELDS.filter(f => f !== 'Skip column' && map.includes(f)), skipped,
      },
      importDraft: null,
    })
    runTicker()
    navigate('/settings/import')
  }

  return (
    <Page title="Map columns" sub={<>{draft.file}<MetaGap />{draft.rows.length} rows<MetaGap />Import to {team?.name}</>}>
      <div className="s-maphead s-mapgrid"><div>CSV column</div><div>First value</div><div>Issue field</div></div>
      {draft.headers.map((h, i) => (
        <div key={i} className="s-maprow s-mapgrid">
          <div>{h}</div>
          <div className="val" style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', paddingRight: 12 }}>{draft.rows[0]?.[i]}</div>
          <div><Select variant="field" value={map[i]} options={FIELDS} onChange={v => setMap(m => m.map((x, j) => j === i ? v : x))} ariaLabel={`Field for ${h}`} style={{ width: 160 }} width={160} /></div>
        </div>
      ))}
      <SettingsCard flush className="s-note-card">
        <Icon name={problem ? 'sSkip' : 'statusInProgress'} />
        <div>
          {problem ? <><div className="a">{problem}</div><div className="b">Pick a field for each column you want to bring in.</div></> :
            skipped.length > 0 ? <><div className="a">{skipped.length} row{skipped.length === 1 ? ' has' : 's have'} no owner</div><div className="b">We’ll import {total} private issue{total === 1 ? '' : 's'} and skip {skipped.length === 1 ? 'this row' : `these ${skipped.length} rows`}.</div></> :
            <><div className="a">Ready to import</div><div className="b">We’ll import {total} private issue{total === 1 ? '' : 's'}{ownerAt < 0 ? ' without owners' : ''}.</div></>}
        </div>
      </SettingsCard>
      <div className="s-actions" style={{ marginTop: 24 }}>
        <Button onClick={() => { update({ importDraft: null }); navigate('/settings/import') }}>Cancel</Button>
        <Button kind="primary" disabled={!!problem} onClick={start}>Start import</Button>
      </div>
    </Page>
  )
}

function CorrectRows({ close, count }) {
  const people = useStore(s => s.people)
  const [owner, setOwner] = useState(me().id)
  const run = () => {
    const job = getState().importJob
    if (!job) return close()
    update({ importJob: { ...job, created: job.created + job.skipped.length, total: job.total + job.skipped.length, skipped: [], columns: job.columns } })
    logAudit(me().id, `Imported ${count} corrected rows from ${job.file}`)
    toast(`${count} corrected row${count === 1 ? '' : 's'} imported`)
    close()
  }
  return (
    <Dialog onClose={close} width={460} title="Import corrected rows" className="s-dlg"
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" onClick={run}>Import {count} row{count === 1 ? '' : 's'}</Button></>}>
      <div className="dialog-body" style={{ paddingTop: 0 }}>
        <div className="fl">Owner for these rows</div>
        <Select variant="field" value={owner} options={people.map(p => ({ value: p.id, label: p.name }))} onChange={setOwner} ariaLabel="Owner" style={{ width: 220 }} width={220} />
        <div className="help">The skipped rows were missing an owner. They’ll be imported as private issues owned by this person.</div>
      </div>
    </Dialog>
  )
}

export function ImportResults() {
  const job = useStore(s => s.importJob)
  const teams = useStore(s => s.teams)
  useEffect(() => {
    if (job && job.status === 'running' && !job.live) update({ importJob: { ...job, created: job.total, status: 'done', finished: FINISHED } })
  }, []) // eslint-disable-line
  if (!job) return <div style={{ height: '100%' }}><EmptyState title="No import yet" text="Import a CSV file to see results here."><Button kind="primary" onClick={() => navigate('/settings/import')}>Go to import</Button></EmptyState></div>
  const done = job.status === 'done' || (job.status === 'running' && !job.live)
  const teamName = teams.find(t => t.id === job.team)?.name ?? 'Client work'
  const n = job.skipped.length
  const created = done ? Math.max(job.created, job.total) : job.created
  const save = () => {
    download('skipped-rows.csv', [['Row', 'Title'], ...job.skipped.map(r => [r.row, r.title])].map(r => r.map(csvCell).join(',')).join('\n'))
    toast('Downloaded skipped-rows.csv')
  }
  return (
    <Page title={done ? 'Import complete' : 'Import in progress'} sub={<>{job.file}<MetaGap />{done ? job.finished : job.started}</>}>
      <div style={{ marginTop: 44.4, display: 'flex', flexDirection: 'column', gap: 14, padding: '0 16px' }}>
        <div className="s-result">
          <Icon name={done ? 'statusDone' : 'statusInProgress'} style={{ marginTop: 1 }} />
          <div><div className="a">{created} private issue{created === 1 ? '' : 's'} created</div><div className="b">{teamName}<MetaGap />No agents were given access.</div></div>
        </div>
        {n > 0 && (
          <div className="s-result">
            <Icon name="sSkip" style={{ marginTop: 1 }} />
            <div><div className="a">{n} row{n === 1 ? '' : 's'} skipped because the owner is missing</div><div className="b">Add an owner and import only the corrected rows.</div></div>
          </div>
        )}
      </div>
      {n > 0 ? (
        <>
          <div className="s-rtable" style={{ marginTop: 19.4 }}>
            <div className="s-rhead"><div>Row</div><div>Title</div></div>
            {job.skipped.map(r => <div key={r.row} className="s-rrow"><div className="n">{r.row}</div><div>{r.title}</div></div>)}
          </div>
          <div className="s-actions" style={{ marginTop: 24 }}>
            <Button onClick={save}>Download skipped rows</Button>
            <Button kind="primary" onClick={() => openDialog(close => <CorrectRows close={close} count={n} />)}>Import corrected rows</Button>
          </div>
        </>
      ) : (
        <div className="s-actions" style={{ marginTop: 28, justifyContent: 'flex-start', paddingLeft: 16 }}>
          <Button onClick={() => navigate('/settings/import')}>Back to import</Button>
        </div>
      )}
    </Page>
  )
}
