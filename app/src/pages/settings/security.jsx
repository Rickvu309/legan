import { useMemo, useState } from 'react'
import { useStore, getState } from '../../lib/store.js'
import { navigate } from '../../lib/router.js'
import { Button, Icon, Avatar, LeganLogo, Dialog, openDialog, toast } from '../../design-system'
import { Page, Section, Card, Row, Go, Val, SToggle, Select, MenuRow, Dot, setIn, logAudit, download, csvCell, nameOf, me, AutoInput } from './kit.jsx'
import { SOURCES } from './agents.jsx'

function DomainsDialog({ close }) {
  const domains = useStore(s => s.settings.security.domains)
  const [v, setV] = useState('')
  const [err, setErr] = useState('')
  const add = () => {
    const d = v.trim().toLowerCase().replace(/^@/, '')
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(d)) return setErr('Enter a domain like acme.com')
    if (domains.includes(d)) return setErr('That domain is already allowed')
    setIn('security', { domains: [...domains, d] })
    logAudit(me().id, `Allowed the domain ${d}`)
    setV(''); setErr('')
  }
  const drop = d => { setIn('security', { domains: domains.filter(x => x !== d) }); logAudit(me().id, `Removed the domain ${d}`) }
  return (
    <Dialog onClose={close} width={460} title="Allowed email domains" className="s-dlg" footer={<Button kind="primary" onClick={close}>Done</Button>}>
      <div className="dialog-body" style={{ paddingTop: 0 }}>
        <div>Anyone with an address on these domains can request to join.</div>
        {domains.map(d => (
          <div key={d} className="s-domain"><span>{d}</span><button type="button" className="icon-btn sm" aria-label={`Remove ${d}`} onClick={() => drop(d)}><Icon name="close" /></button></div>
        ))}
        {domains.length === 0 && <div className="help">No domains yet. Only invited people can join.</div>}
        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          <AutoInput className={'s-input' + (err ? ' error' : '')} placeholder="company.com" value={v} aria-label="Add a domain" onChange={e => { setV(e.target.value); setErr('') }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
          <Button onClick={add}>Add</Button>
        </div>
        {err && <div className="s-err" style={{ padding: '8px 0 0' }}>{err}</div>}
      </div>
    </Dialog>
  )
}

export function Security() {
  const sec = useStore(s => s.settings.security)
  const agent = useStore(s => s.settings.agent)
  const ws = useStore(s => s.workspace)
  const set = c => setIn('security', c)
  const method = (k, v) => {
    const now = getState().settings.security
    if (!v && !(k === 'emailCode' ? now.google : now.emailCode)) { toast('Keep at least one sign-in method on'); return }
    set({ [k]: v })
    logAudit(me().id, `${v ? 'Turned on' : 'Turned off'} ${k === 'emailCode' ? 'email login codes' : 'Google sign-in'}`)
  }
  return (
    <Page title="Security" sub="Control how people sign in and what agents can reach.">
      <Section title="Sign-in">
        <Card>
          <Row label="Email login code" help="Members sign in with a one-time code."><SToggle checked={sec.emailCode} onChange={v => method('emailCode', v)} label="Email login code" /></Row>
          <Row label="Google sign-in" help="Let members use their work Google account."><SToggle checked={sec.google} onChange={v => method('google', v)} label="Google sign-in" /></Row>
          <Row label="Allowed email domains" help="Anyone with this domain can request to join." onClick={() => openDialog(close => <DomainsDialog close={close} />)}>
            <Val>{sec.domains.length ? sec.domains[0] + (sec.domains.length > 1 ? ` +${sec.domains.length - 1}` : '') : 'None'}</Val><Go />
          </Row>
        </Card>
      </Section>
      <Section title="Access">
        <Card>
          <Row label="Who can invite members" help={`Control who can add people to ${ws.name}.`}>
            <Select value={sec.invite} options={['Admins', 'Members']} onChange={v => set({ invite: v })} label="Who can invite members" />
          </Row>
          <Row label="Session length" help="Members sign in again after this period.">
            <Select value={sec.session} options={['7 days', '30 days', '90 days']} onChange={v => set({ session: v })} label="Session length" />
          </Row>
        </Card>
      </Section>
      <Section title="Agent safety">
        <Card>
          <Row label="Approval before send" help="A person approves every email."><Val strong>Always on</Val></Row>
          <MenuRow label="Agent read access" help="Only items linked to the work." value={agent.sources} width={220}
            items={SOURCES.map(v => ({ id: v, label: v, checked: agent.sources === v, onSelect: () => setIn('agent', { sources: v }) }))} />
          <Row to="/settings/audit" label="Audit log" help="Every send shows who approved it."><Val>View</Val><Go /></Row>
        </Card>
      </Section>
    </Page>
  )
}

function Actor({ id }) {
  if (id === 'gmail') return <span className="who"><span className="gi"><Icon name="mail" /></span>Gmail</span>
  if (id === 'legan') return <span className="who"><LeganLogo size={18} />Legan</span>
  return <span className="who"><Avatar id={id} size={18} />{nameOf(id)}</span>
}

export function AuditLog({ query }) {
  const log = useStore(s => s.auditLog)
  const issues = useStore(s => s.issues)
  const people = useStore(s => s.people)
  const ws = useStore(s => s.workspace)
  const [q, setQ] = useState(query.q ?? 'MKT-1')
  const [actor, setActor] = useState('all')

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase()
    return log.filter(e => {
      if (actor !== 'all' && e.actor !== actor) return false
      if (!t) return true
      const title = issues.find(i => i.id === e.issue)?.title ?? ''
      return [e.time, e.date, nameOf(e.actor), e.event, e.issue ?? '', title].some(x => x.toLowerCase().includes(t))
    })
  }, [log, q, actor, issues])
  const actors = useMemo(() => [{ value: 'all', label: 'All actors' }, ...[...new Set(log.map(e => e.actor))].map(a => ({ value: a, label: nameOf(a) }))], [log, people])
  const ids = [...new Set(rows.map(r => r.issue).filter(Boolean))]
  const single = ids.length === 1 && rows.every(r => r.issue === ids[0]) ? ids[0] : null
  const singleIssue = single && issues.find(i => i.id === single)
  const singleTitle = singleIssue && (singleIssue.drafts?.[0]?.name ?? singleIssue.title)
  const stamp = e => e.date === 'Jan 15' ? e.time : `${e.date}, ${e.time}`

  const exportCsv = () => {
    download('audit-log.csv', [['Date', 'Time', 'Actor', 'Event', 'Issue'], ...rows.map(e => [e.date, e.time, nameOf(e.actor), e.event, e.issue ?? ''])].map(r => r.map(csvCell).join(',')).join('\n'))
    toast('Exported audit-log.csv')
  }

  return (
    <Page title="Audit log" sub={<>{ws.name}<Dot />Jan 15, 2027<Dot />All times in ICT</>}>
      <div className="s-audit-tools">
        <label className="s-searchbox">
          <Icon name="search16" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search the log" aria-label="Search the audit log" spellCheck={false} />
          {q && <button type="button" className="icon-btn sm" aria-label="Clear search" style={{ marginRight: -8 }} onClick={() => setQ('')}><Icon name="close" size={12} /></button>}
        </label>
        <Select className="sm" value={actor} options={actors} onChange={setActor} label="Filter by actor" width={120} />
        <div className="grow" />
        <Button onClick={exportCsv}>Export CSV</Button>
      </div>
      <div className="s-audit">
        <div className="s-audit-head"><div>Time</div><div>Actor</div><div>Event</div></div>
        {rows.map(e => (
          <div key={e.id} className="s-audit-row">
            <div className="tm">{stamp(e)}</div>
            <div><Actor id={e.actor} /></div>
            <div>{e.event}</div>
          </div>
        ))}
        {rows.length === 0 && <div className="s-empty">No events match your search</div>}
      </div>
      <div className="s-audit-foot">
        <span>{rows.length} event{rows.length === 1 ? '' : 's'}{singleTitle && <><Dot />{singleTitle}</>}</span>
        {single && <Button onClick={() => navigate(`/review/${single}?view=receipt`)}>View receipt</Button>}
      </div>
    </Page>
  )
}
