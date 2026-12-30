import { useTime } from '../../lib/presentation.ts'
import { AGENT_ICON, Byline, byline } from '../../lib/byline/byline.tsx'
import { useMemo, useState } from 'react'
import type { AuditEntry, SecuritySettings } from '../../../../shared/index.ts'
import { useStore, getState } from '../../lib/store.ts'
import { navigate, hrefTo } from '../../lib/router.ts'
import { IconButton, Input, Toggle, Select, SettingsSection, SettingsCard, SettingsRow, Button, EmptyState, Icon, Avatar, LeganLogo, Dialog, openDialog, toast, findsIn } from '../../design-system/index.ts'
import { Page, Go, Val, MenuRow, MetaGap, setIn, logAudit, download, csvCell, nameOf, me } from './kit.tsx'
import { auditTitles } from './auditTitles.ts'
import { SOURCES } from './agents.tsx'

const asInvite = (v: string) => v as SecuritySettings['invite']
const asSession = (v: string) => v as SecuritySettings['session']

function DomainsDialog({ close }: { close: () => void }) {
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
  const drop = (d: string) => { setIn('security', { domains: domains.filter(x => x !== d) }); logAudit(me().id, `Removed the domain ${d}`) }
  return (
    <Dialog onClose={close} width={460} title="Allowed email domains" className="s-dlg" footer={<Button kind="primary" onClick={close}>Done</Button>}>
      <div className="dialog-body" style={{ paddingTop: 0 }}>
        <div>Anyone with an address on these domains can request to join.</div>
        {domains.map(d => (
          <div key={d} className="s-domain"><span>{d}</span><IconButton icon="close" size="sm" label={`Remove ${d}`} onClick={() => drop(d)} /></div>
        ))}
        {domains.length === 0 && <div className="help">No domains yet. Only invited people can join.</div>}
        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          <Input autoFocus invalid={!!err} placeholder="company.com" value={v} aria-label="Add a domain" onChange={e => { setV(e.target.value); setErr('') }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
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
  const set = (c: Partial<SecuritySettings>) => setIn('security', c)
  const method = (k: 'emailCode' | 'google', v: boolean) => {
    const now = getState().settings.security
    if (!v && !(k === 'emailCode' ? now.google : now.emailCode)) { toast('Keep at least one sign-in method on'); return }
    set({ [k]: v })
    logAudit(me().id, `${v ? 'Turned on' : 'Turned off'} ${k === 'emailCode' ? 'email login codes' : 'Google sign-in'}`)
  }
  return (
    <Page title="Security" sub="Control how people sign in and what agents can reach.">
      <SettingsSection className="s-section" title="Sign-in">
        <SettingsCard flush>
          <SettingsRow label="Email login code" description="Members sign in with a one-time code."><Toggle size="lg" checked={sec.emailCode} onChange={v => method('emailCode', v)} label="Email login code" /></SettingsRow>
          <SettingsRow label="Google sign-in" description="Let members use their work Google account."><Toggle size="lg" checked={sec.google} onChange={v => method('google', v)} label="Google sign-in" /></SettingsRow>
          <SettingsRow label="Allowed email domains" description="Anyone with this domain can request to join." onClick={() => openDialog(close => <DomainsDialog close={close} />)}>
            <Val>{sec.domains.length ? sec.domains[0] + (sec.domains.length > 1 ? ` +${sec.domains.length - 1}` : '') : 'None'}</Val><Go />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
      <SettingsSection className="s-section" title="Access">
        <SettingsCard flush>
          <SettingsRow label="Who can invite members" description={`Control who can add people to ${ws.name}.`}>
            <Select variant="field" value={sec.invite} options={['Admins', 'Members']} onChange={v => set({ invite: asInvite(v) })} ariaLabel="Who can invite members" width={160} />
          </SettingsRow>
          <SettingsRow label="Session length" description="Members sign in again after this period.">
            <Select variant="field" value={sec.session} options={['7 days', '30 days', '90 days']} onChange={v => set({ session: asSession(v) })} ariaLabel="Session length" width={160} />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
      <SettingsSection className="s-section" title="Agent safety">
        <SettingsCard flush>
          <SettingsRow label="Approval before send" description="A person approves every email."><Val strong>Always on</Val></SettingsRow>
          <MenuRow label="Agent read access" help="Only items linked to the work." value={agent.sources} width={220}
            items={SOURCES.map(v => ({ id: v, label: v, checked: agent.sources === v, onSelect: () => setIn('agent', { sources: v }) }))} />
          <SettingsRow href={hrefTo('/settings/audit')} label="Audit log" description="Every send shows who approved it."><Val>View</Val><Go /></SettingsRow>
        </SettingsCard>
      </SettingsSection>
    </Page>
  )
}

const actorKey = ({ actor, agent }: AuditEntry) => JSON.stringify([actor, agent?.name])

function Actor({ e: { actor: id, agent } }: { e: AuditEntry }) {
  if (agent) return <span className="who"><Icon name={AGENT_ICON} size={18} /><span><Byline person={nameOf(id)} agent={agent} /></span></span>
  if (id === 'gmail') return <span className="who"><span className="gi"><Icon name="mail" /></span>Gmail</span>
  if (id === 'legan') return <span className="who"><LeganLogo size={18} />Legan</span>
  return <span className="who"><Avatar id={id} size={18} />{nameOf(id)}</span>
}

export function AuditLog({ query }: { query: Record<string, string> }) {
  const log = useStore(s => s.auditLog)
  const issues = useStore(s => s.issues)
  const people = useStore(s => s.people)
  const ws = useStore(s => s.workspace)
  const [q, setQ] = useState(query['q'] ?? '')
  const [actor, setActor] = useState('all')

  const searching = !!q.trim()
  const titles = useMemo(() => searching ? auditTitles(log, issues) : null, [searching, log, issues])
  const rows = useMemo(() => {
    const t = q.trim(), finds = findsIn(t)
    return log.filter(e => {
      if (actor !== 'all' && actorKey(e) !== actor) return false
      if (!t) return true
      const title = e.issue == null ? '' : titles?.get(e.issue) ?? ''
      return [e.time, e.date, byline(nameOf(e.actor, people), e.agent), e.event, e.issue ?? '', title].some(finds)
    })
  }, [log, q, actor, titles, people])
  const actors = useMemo(() => [{ value: 'all', label: 'All actors' }, ...new Map(log.map(e => [actorKey(e), { value: actorKey(e), label: byline(nameOf(e.actor, people), e.agent) }])).values()], [log, people])
  const ids = [...new Set(rows.map(r => r.issue).filter(Boolean))]
  const single = ids.length === 1 && rows.every(r => r.issue === ids[0]) ? ids[0] : null
  const singleIssue = single && issues.find(i => i.id === single)
  const review = useStore(s => single && s.reviews.find(r => r.issue === single))
  const singleTitle = singleIssue && (singleIssue.drafts?.[0]?.name ?? singleIssue.title)
  const time = useTime()
  const stamp = (e: AuditEntry) => time(e.date === 'Jan 15' ? e.time : `${e.date}, ${e.time}`)

  const exportCsv = () => {
    download('audit-log.csv', [['Date', 'Time', 'Actor', 'Event', 'Issue'], ...rows.map(e => [e.date, e.time, byline(nameOf(e.actor), e.agent), e.event, e.issue ?? ''])].map(r => r.map(csvCell).join(',')).join('\n'))
    toast('Exported audit-log.csv')
  }

  return (
    <Page title="Audit log" sub={<>{ws.name}<MetaGap />Jan 15, 2027<MetaGap />All times in ICT</>}>
      {log.length === 0 ? (
        <EmptyState title="No events yet" text="Sign-ins, invites and role changes show up here." />
      ) : <>
      <div className="s-audit-tools">
        <label className="s-searchbox">
          <Icon name="search16" />
          <Input bare value={q} onChange={e => setQ(e.target.value)} placeholder="Search the log" aria-label="Search the audit log" spellCheck={false} />
          {q && <IconButton type="button" size="sm" label="Clear search" style={{ marginRight: -8 }} onClick={() => setQ('')}><Icon name="close" size={12} /></IconButton>}
        </label>
        <Select variant="field" value={actor} options={actors} onChange={setActor} ariaLabel="Filter by actor" style={{ width: 120 }} width={160} />
        <div className="grow" />
        <Button onClick={exportCsv}>Export CSV</Button>
      </div>
      {rows.length === 0 ? (
        <EmptyState title="No events match" action={<Button onClick={() => { setQ(''); setActor('all') }}>Clear filters</Button>} />
      ) : <>
        <div className="s-audit">
          <div className="s-audit-head"><div>Time</div><div>Actor</div><div>Event</div></div>
          {rows.map(e => (
            <div key={e.id} className="s-audit-row">
              <div className="tm">{stamp(e)}</div>
              <div><Actor e={e} /></div>
              <div>{e.event}</div>
            </div>
          ))}
        </div>
        <div className="s-audit-foot">
          <span>{rows.length} event{rows.length === 1 ? '' : 's'}{singleTitle && <><MetaGap />{singleTitle}</>}</span>
          {review && <Button onClick={() => navigate('/review/' + review.id)}>{review.status === 'sent' ? 'View receipt' : 'View review'}</Button>}
        </div>
      </>}
      </>}
    </Page>
  )
}
