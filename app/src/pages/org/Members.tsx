import { FactoryCell, memberItems, revisionOf, roleItems, roleNotice, showsFactory } from './MemberActions.tsx'
import { canInvite, hasMemberAddress, memberAction, memberContact, roleWords } from './membership.ts'
import { InvitePeople, PendingInvitations, showsInvitations, usePendingInvitations } from './Invitations.tsx'
import { canListInvitations, canSeeInvitations } from './invitationAnswers.ts'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ComponentProps, KeyboardEvent } from 'react'
import type { Invite as InviteRecord, InviteRole, Person as PersonRecord, PersonRole, Team as TeamRecord } from '../../../../shared/index.ts'
import { AgentMark, Byline } from '../../lib/byline/byline.tsx'
import { feedTime } from '../../lib/feed.ts'
import { pageLink } from '../../lib/pageLink.ts'
import { confirmDialog, copyWithToast, DataTable, Inline, Stack, Text, Chip, EmptyState, Input, Button, IconButton, Icon, Avatar, LeganLogo, Tabs, Checkbox, Toggle, StatusIcon, statusLabel, Badge, GroupHead, IssueRow, Collapse, PrefixInput, Select, Menu, Dialog, openDialog, toast, usePopover, Panel, Crumbs, findsIn } from '../../design-system/index.ts'
import { navigate, hrefTo } from '../../lib/router.ts'
import { dueFields } from '../../lib/issueFields.ts'
import { availableTeam, personRole, teamRights, teamVisibility } from '../../lib/teamState.ts'
import { available, officeOpen } from '../../lib/available.ts'
import { nameFromAddress } from '../../lib/names/index.ts'
import { getState, useStore, patch, insert, remove, uid, update } from '../../lib/store.ts'
import { teamPath } from './teamPath.ts'
import { actions } from '../../shell/actions.ts'
import { useWait } from '../../shell/wait/useWait.tsx'
import { firstName, useMe, useAutoFocus, downloadCsv } from './common.tsx'
import { invitationWarning, saysWhatTheySee } from './firstInvite.ts'
import { joinedDate, personFacts } from './personFacts.ts'
import { teamMemberships } from './teamMemberships.ts'
import { accessSaved } from './teamChanges.ts'
import { InvitationSettings } from './InvitationSettings.tsx'
import { MemberList } from './MemberList.tsx'
import { PersonSettings } from './PersonSettings.tsx'
import './members.css'

type MemberRow = {
  id: string
  name: string
  detail: string | undefined
  role: string
  email: string
  joined: string
  teamCount?: number
  person?: PersonRecord
  agent?: boolean
  pending?: boolean
  online?: boolean
  lastSeen?: string
}

type MemberTableProps = ComponentProps<typeof DataTable<MemberRow>>

type MemberColumn = MemberTableProps['columns'][number]

type MemberSort = NonNullable<MemberTableProps['sort']>

const ROLES: PersonRole[] = ['Admin', 'Member', 'Guest']
const emailRe = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/

const nameFromEmail = (email: string) => {
  const [first = '', second = ''] = nameFromAddress(email).split(' ')
  return { first, initials: (first.charAt(0) + (second.charAt(0) || first.charAt(1))).toUpperCase() }
}
const joinAnd = (list: readonly (string | undefined)[]) => list.length <= 1 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1]
const inviteAvatar = (email: string) => ({ id: email, name: email, initials: nameFromEmail(email).initials, color: 'var(--external-avatar)' })

const SEEN: Record<string, number> = { Online: 0, 'Today': 0, '2 hours ago': 1, Yesterday: 2 }
const filters = (pending: boolean, shared: boolean) => [
  { value: 'all', label: 'All' },
  ...shared ? [{ value: 'Owner', label: 'Owner' }] : [],
  { value: 'Admin', label: 'Admins' },
  { value: 'Member', label: 'Members' },
  ...available('guests') ? [{ value: 'Guest', label: 'Guests' }] : [],
  { value: 'Agent', label: 'Agents' },
  ...pending ? [{ value: 'Pending', label: 'Pending invitations' }] : [],
]
const plural = (n: number | undefined, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
const linkOf = (item: MemberRow) => item.pending ? '/invitation/' + item.id : item.agent ? '/agent' : '/person/' + item.id

function useMemberTable() {
  const allowInvites = useStore(canInvite)
  const invitations = usePendingInvitations()
  const server = useStore(s => s.workspaceInvites !== undefined)
  const localRoles = useStore(s => available('roles', s) && s.workspaceInvites === undefined)
  const shared = useStore(s => s.workspaceInvites !== undefined && available('roles', s))
  const viewer = useStore(s => s.workspace.role)
  const factory = useStore(showsFactory)
  const people = useStore(s => s.people)
  const agent = useStore(s => s.agent)
  const agentTeams = useStore(s => s.settings.agent.teams)
  const teams = useStore(s => s.teams)
  const invites = useStore(s => s.invites)
  const meta = useStore(s => s.orgPeople)
  const me = useMe()
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<MemberSort>({ key: 'name', dir: 'asc' })
  const [role, setRole] = useState('all')
  const hasPending = Array.isArray(invitations.list) && invitations.list.length > 0
  const showPending = useStore(s => canSeeInvitations(s, hasPending || role === 'Pending'))
  if (role === 'Pending' && !showPending) setRole('all')
  const [closed, setClosed] = useState<Record<string, boolean>>({})
  const t = q.trim()
  const finds = useMemo(() => findsIn(t), [t])
  const { live, teamsOf } = useMemo(() => teamMemberships(teams), [teams])
  const joinedOf = useCallback((p: PersonRecord) => p.joined ?? meta?.[p.id]?.joined ?? (available('demoCalendar') ? 'Jan 2027' : ''), [meta])

  const roleOf = useCallback((p: PersonRecord) => personRole(p, shared), [shared])
  const rows = useMemo(() => {
    if (role === 'Agent' || role === 'Pending') return []
    const val = (p: PersonRecord) => {
      const fields: Record<string, string | number> = { name: p.name, email: p.email ?? '', teams: teamsOf(p), role: roleOf(p), joined: joinedOf(p), seen: SEEN[p.lastSeen] ?? 5 }
      return fields[sort.key]
    }
    return people
      .filter(p => (role === 'all' || roleOf(p) === role) && (!t || [p.name, p.email ?? '', p.username || ''].some(finds)))
      .sort((a, b) => { const x = val(a), y = val(b); return (typeof x === 'number' ? x - Number(y) : String(x).localeCompare(String(y))) * (sort.dir === 'asc' ? 1 : -1) })
  }, [people, teamsOf, t, finds, sort, role, joinedOf, roleOf])
  const pending = useMemo((): (InviteRecord & { joined?: string })[] => server || !showPending ? [] : invites.filter(i => (role === 'all' || role === 'Pending' || i.role === role) && (!t || finds(i.email))), [invites, t, finds, role, showPending, server])
  const agentMatches = (role === 'all' || role === 'Agent') && agent && (!t || finds(agent.name) || finds(agent.handle))
  const agentTeamCount = available('agentAccess') ? agentTeams.filter(id => live.some(x => x.id === id)).length : live.length

  const exportCsv = () => {
    const seen = available('presence')
    downloadCsv('members.csv', ['Name', 'Email', 'Role', 'Teams', 'Joined', ...seen ? ['Last seen'] : []], [
      ...rows.map(p => [p.name, memberContact(p).email, roleOf(p), teamsOf(p), joinedOf(p), ...seen ? [p.online ? 'Online' : p.lastSeen] : []]),
      ...(agentMatches ? [[agent.name, agent.handle, 'Agent', agentTeamCount, agent.joined || 'Oct 2026', ...seen ? ['Today'] : []]] : []),
      ...pending.map(i => [i.email, i.email, i.role, '', '', ...seen ? ['Pending'] : []]),
    ])
    toast('Exported members.csv')
  }

  const section = (id: string, label: string, items: MemberRow[]) => ({ id, label, rows: items, open: !closed[id], onToggle: () => setClosed(c => ({ ...c, [id]: !c[id] })) })
  const sections = [
    section('active', 'Active', rows.map(p => ({ ...p, email: p.email ?? '', detail: memberContact(p).detail, teamCount: teamsOf(p), joined: joinedOf(p), person: p }))),
    section('agents', 'Agents', agentMatches ? [{
      id: agent.id || 'legan', name: agent.name, agent: true, detail: agent.handle, role: 'Agent', email: '', teamCount: agentTeamCount, joined: agent.joined || 'Oct 2026', lastSeen: 'Today',
    }] : []),
    section('pending', 'Pending', pending.map(invite => ({
      ...invite, name: nameFromEmail(invite.email).first, detail: 'Invited', pending: true, joined: invite.joined || '–',
    }))),
  ]
  const columnList: (MemberColumn | false)[] = [
    { key: 'name', label: 'Name', render: (item: MemberRow) => (
      <a className="mem-who" href={hrefTo(linkOf(item))}>
        {item.agent ? <LeganLogo size={24} /> : <Avatar person={item.person || inviteAvatar(item.email)} size={24} />}
        <span><span className="mem-name">{item.name}</span>{item.detail && <span className="mem-sub">{item.detail}</span>}</span>
      </a>
    ) },
    { key: 'email', label: 'Email', width: 'min(168px, 17cqi)' },
    { key: 'role', label: 'Role', width: 'var(--member-role)', render: (item: MemberRow) => item.person
      ? <MemberRole key={viewer} person={item.person} />
      : <span className="mem-muted">{item.role}</span> },
    factory && { key: 'factory', label: 'Factory', width: 'var(--member-factory)', render: (item: MemberRow) => item.person
      ? <FactoryCell key={viewer} person={item.person} />
      : '' },
    { key: 'teams', label: 'Teams', width: 'var(--member-teams)', render: (item: MemberRow) => item.pending ? '' : plural(item.teamCount, 'team') },
    { key: 'joined', label: 'Joined', width: 'var(--member-joined)', render: item => joinedDate(item.joined) },
    available('presence') && { key: 'seen', label: 'Last seen', width: 'var(--member-seen)', render: (item: MemberRow) => item.pending
      ? <Badge>Pending</Badge>
      : <span className="mem-seen">{item.online
        ? <><Badge dot aria-label="Online" />Online</>
        : <span className="mem-muted">{item.lastSeen?.trim() || 'Unknown'}</span>}</span> },
  ]
  const columns = columnList.filter((column): column is MemberColumn => Boolean(column)).map(column => ({ ...column, sortable: column.key !== 'factory' }))

  const tools = <>
    <div className="mem-search"><PrefixInput icon="search16" value={q} onChange={setQ} placeholder="Search by name or email" aria-label="Search by name or email" clearable spellCheck={false} /></div>
    <Select variant="field" value={role} onChange={setRole} options={filters(showPending, shared)} ariaLabel="Filter by role" width={160} />
  </>
  const buttons = <Inline style={{ flexShrink: 0 }}>
    <Button onClick={exportCsv}>Export CSV</Button>
    {allowInvites && <Button kind="primary" onClick={() => openInvite()}>Invite</Button>}
  </Inline>
  const pendingList = server && showPending && role !== 'Agent' && role !== 'Owner' && showsInvitations(invitations.list, t, role) && <PendingInvitations {...invitations} search={t} role={role} />
  const actionsFor = (item: MemberRow) => [
    { id: 'profile', label: item.pending ? 'Open invitation' : 'Open profile', icon: 'user', onSelect: () => navigate(linkOf(item)) },
    ...(item.email && !item.pending ? [{ id: 'copy', label: 'Copy email', icon: 'copy', onSelect: () => copyWithToast(item.email, 'Email copied') }] : []),
    ...(item.person ? server ? memberItems(item.person) : localRoles && me.role === 'Admin' && item.id !== me.id ? [{ id: 'remove', label: 'Remove from workspace', icon: 'trash', danger: true, onSelect: () => removeHere(item.person!) }] : [] : []),
    ...(item.pending && !server ? [{ id: 'revoke', label: 'Revoke invitation', icon: 'trash', danger: true, onSelect: () => { remove('invites', item.id); toast('Invitation revoked') } }] : []),
  ]
  const active = sections.some(s => s.rows.length) ? (
    <DataTable stackOnNarrow compactSort label="Members" minWidth={740} className="mem-table org-table org-people" columns={columns}
      rowKey={item => shared && item.person ? `${item.id}:${revisionOf(item.person)}` : item.id}
      groups={sections} sort={sort} onSort={setSort} showActions={shared} rowActions={actionsFor} onRowClick={item => navigate(linkOf(item))} />
  ) : pendingList ? null : role === 'Pending' && !t ? (
    <EmptyState title="No pending invitations" />
  ) : (
    <EmptyState title={t ? `No members match “${q.trim()}”` : 'No members match this filter'}
      action={<Button onClick={() => { setQ(''); setRole('all') }}>Clear filters</Button>} />
  )
  return { tools, buttons, table: <>{active}{pendingList}</> }
}

export function Members({ query = {} }: { query?: { invite?: string } }) {
  const office = useStore(officeOpen)
  useEffect(() => {
    if (query.invite) { navigate('/members', { replace: true }); openInvite() }
  }, [query.invite])
  return office ? <OfficeMembers /> : <MemberList onInvite={openInvite} />
}

function OfficeMembers() {
  const { tools, buttons, table } = useMemberTable()
  const count = useStore(s => s.people.length)
  const plan = useStore(s => s.settings.billing.plan)
  return (
    <Panel title="Members">
      <div className="omembers" data-presence={available('presence') || undefined}>
        <div className="otools">{tools}<div className="spacer" />{buttons}</div>
        {table}
        {available('billing') && <div className="mem-muted mem-seats">{count} of {plan === 'Free' ? 3 : plan === 'Business' ? 25 : 5} seats used</div>}
      </div>
    </Panel>
  )
}

function removeHere(p: PersonRecord) {
  const { people } = getState()
  if (p.role === 'Admin' && people.filter(x => x.role === 'Admin').length <= 1) return toast('Keep at least one admin')
  return confirmDialog({
    title: `Remove ${p.name}?`, confirm: 'Remove member', tone: 'danger',
    body: `${p.name} loses access to the workspace and its teams. Their issues stay in place.`,
    onConfirm: () => {
      update(s => ({ people: s.people.filter(x => x.id !== p.id), teams: s.teams.map(t => t.members ? { ...t, members: t.members.filter(m => m !== p.id), lead: t.lead === p.id ? s.session.me : t.lead } : t) }))
      toast(`${p.name} was removed`)
    },
  })
}

function MemberRole({ person, profile }: { person: PersonRecord; profile?: boolean }) {
  const pop = usePopover<HTMLButtonElement>()
  const roles = useStore(s => available('roles', s))
  const server = useStore(s => s.workspaceInvites !== undefined)
  const me = useMe()
  const manage = useStore(s => memberAction(s.workspace.role, s.session.me, person.id) === 'manage')
  const role = personRole(person, roles && server)
  const editable = role !== 'Owner' && roles && (server ? manage : me.role === 'Admin')
  if (!editable) return profile ? role : role === 'Owner' || role === 'Admin' ? <Badge tone="accent">{role}</Badge> : <Text tone="muted">{role}</Text>
  return (
    <>
      <Button kind="ghost" ref={pop.ref} className="mem-role" aria-label={`${role}, change role for ${person.name}`}
        aria-haspopup="menu" aria-expanded={pop.open} onClick={pop.toggle}>
        {role}<Icon name="chevronDown" />
      </Button>
      {pop.open && <Menu anchor={pop.anchor} onClose={pop.close} footer={server && roleNotice(person)} items={server ? roleItems(person) : ROLES.map(r => ({
        id: r, label: r, checked: person.role === r,
        onSelect: () => {
          if (person.role === r) return
          if (person.role === 'Admin' && getState().people.filter(x => x.role === 'Admin').length === 1) { toast('Keep at least one admin'); return }
          patch('people', person.id, { role: r })
          toast(`${person.name} is now ${r === 'Admin' ? 'an' : 'a'} ${r.toLowerCase()}`)
        },
      }))} />}
    </>
  )
}

export function Person({ params }: { params: { id: string } }) {
  return useStore(officeOpen) ? <OfficePerson params={params} /> : <PersonSettings key={params.id} id={params.id} onTeam={switchTeam} />
}

function OfficePerson({ params }: { params: { id: string } }) {
  const labels = useStore(s => s.labels)
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const shared = useStore(s => s.workspaceInvites !== undefined && available('roles', s))
  const p = useStore(s => s.people.find(x => x.id === params.id))
  const people = useStore(s => s.people)
  const issues = useStore(s => s.issues)
  const activity = useStore(s => s.activity)
  const automations = useStore(s => s.automations)
  const meta = useStore(s => s.orgPeople)
  const [tab, setTab] = useState('assigned')
  const viewer = useStore(s => s.workspace.role)
  const factory = useStore(showsFactory)
  const menu = usePopover<HTMLButtonElement>()
  const revision = shared && p ? revisionOf(p) : undefined
  const close = menu.close
  useEffect(() => { close() }, [params.id, revision, close])

  useEffect(() => { if (params.id === 'legan') navigate('/agent', { replace: true }) }, [params.id])
  const wait = useWait(params.id, !!p)
  if (params.id === 'legan') return null
  if (!p) {
    return wait ?? (
      <Panel title={<Crumbs items={[{ label: 'Members', to: '/members' }, { label: 'Not found' }]} />}>
        <EmptyState title="Person not found"
          action={<Button kind="primary" onClick={() => navigate('/members')}>Back to members</Button>} />
      </Panel>
    )
  }
  const { joined, reportsTo } = personFacts(p, meta?.[p.id], people)
  const list = tab === 'created' ? issues.filter(i => i.creator === p.id) : issues.filter(i => i.assignee === p.id)
  const groups = ['in-progress', 'in-review', 'todo', 'backlog', 'done', 'canceled'].map(s => ({ id: s, items: list.filter(i => i.status === s && !i.parent) })).filter(g => g.items.length)
  const feed = Object.entries(activity).flatMap(([issueId, a]) => a.filter(x => x.who === p.id).map(x => ({ ...x, issueId })))
  const reviews = automations.filter(a => a.reviewer === p.id)
  const contact = memberContact(p)
  const copy = () => copyWithToast(contact.email, 'Email copied')
  const words = roleWords(personRole(p, shared))
  const lastSeen = p.lastSeen?.trim()
  const localTime = p.localTime?.trim()
  const seen = p.online ? 'Online' : lastSeen && `Last seen ${lastSeen.toLowerCase()}`
  const presence = [seen, localTime && `${localTime} in Ho Chi Minh City`].filter(Boolean).join(', ')
  const accessKey = `${p.id}:${revision}:${viewer}`

  return (
    <Panel
      title={<Crumbs items={[{ label: 'Members', to: '/members' }, { label: p.name }]} />}
      actions={<>
        <IconButton icon="detailsTop" label="Copy link" onClick={() => copyWithToast(pageLink(), 'Link copied')} />
        <IconButton ref={menu.ref} icon="more" label="More" pressed={menu.open} onClick={menu.toggle} />
        {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" items={[
          { id: 'assign', label: 'Assign an issue', icon: 'user', onSelect: () => actions.newIssue?.({ assignee: p.id }) },
          ...(contact.canCopy ? [{ id: 'mail', label: 'Copy email', icon: 'mail', onSelect: copy }] : []),
          ...(shared ? memberItems(p) : []),
          ...(available('localRunner') ? [{ id: 'ask', label: 'Ask Legan about ' + firstName(p), icon: 'agent', onSelect: () => actions.askLegan?.(`What is ${p.name} working on?`) }] : []),
        ]} />}
      </>}>
      <div className="operson">
        <div className="operson-main">
          <Stack gap={4}>
            <Avatar person={p} size={32} />
            <Stack gap={1}>
              <Text as="h1" variant="title" tone="heading">{p.name}</Text>
              {contact.profile && <Text size="md" weight="regular" tone="muted">{contact.profile}</Text>}
            </Stack>
            {available('presence') && presence && <Inline>
              {seen && <Icon name="orgDot" color={p.online ? 'var(--body)' : 'var(--status)'} />}
              <Text tone="muted">{presence}</Text>
            </Inline>}
          </Stack>
          <div className="operson-actions">
            <Button onClick={() => actions.newIssue?.({ assignee: p.id })}>Assign an issue</Button>
            {contact.canCopy && <Button kind="ghost" onClick={copy}>Copy email</Button>}
          </div>
          <>
            <div style={{ marginTop: 'var(--space-9)' }}>
              <Tabs tabs={[{ id: 'assigned', label: 'Assigned' }, { id: 'created', label: 'Created' }, { id: 'activity', label: 'Activity' }]} value={tab} onChange={setTab} />
            </div>

            <Stack gap={3} style={{ marginTop: 'var(--space-4)', marginInlineStart: 'calc(-1 * var(--space-1-5))' }}>
              {tab !== 'activity' && groups.length === 0 && <Text as="p" tone="muted" style={{ padding: 'var(--space-6) var(--space-1-5)' }}>{tab === 'created' ? `${firstName(p)} has not created any issues.` : `Nothing is assigned to ${firstName(p)}.`}</Text>}
              {tab !== 'activity' && groups.map(g => (
                <div key={g.id}>
                  <GroupHead label={statusLabel(g.id)} glyph={<StatusIcon status={g.id} />} count={g.items.length}
                    open={!collapsed[g.id]} onToggle={() => setCollapsed(c => ({ ...c, [g.id]: !c[g.id] }))}
                    addLabel="New issue" onAdd={() => actions.newIssue?.({ status: g.id, assignee: p.id })} />
                  <Collapse open={!collapsed[g.id]}>
                    {g.items.map(i => (
                      <IssueRow key={i.id} id={i.id} href={hrefTo('/issue/' + i.id)} title={i.title} priority={i.priority || 'none'}
                        status={i.status} labels={labels.filter(l => l.id === i.labels?.[0])} assignee={i.assignee} due={dueFields(i).due} />
                    ))}
                  </Collapse>
                </div>
              ))}
              {tab === 'activity' && (feed.length === 0
                ? <Text as="p" tone="muted" style={{ padding: 'var(--space-6) var(--space-1-5)' }}>No recent activity.</Text>
                : feed.map(f => (
                  <a key={f.id} href={hrefTo('/issue/' + f.issueId)} className="skip-offscreen">
                    <Inline align="start" padding={1.5}>
                      {f.agent ? <AgentMark size={18} /> : <Avatar id={f.who ?? undefined} size={18} />}
                      <Stack gap={1}>
                        <Text>{f.agent && <><Byline person={p.name} agent={f.agent} />: </>}{f.text}</Text>
                        <Inline wrap><Text tone="muted" size="xs">{f.issueId}</Text><Text tone="caption" size="xs">{feedTime(f)}</Text></Inline>
                      </Stack>
                    </Inline>
                  </a>)))}
            </Stack>

            {reviews.length > 0 && (
              <Stack gap={4} style={{ marginTop: 'var(--space-10)' }}>
                <Text as="h2" variant="section">Reviews for {firstName(p)}</Text>
                {reviews.map(a => (
                  <a key={a.id} href={hrefTo('/automation/' + a.id)}>
                    <Inline align="start" gap={3}>
                      <Icon name="orgAuto" color="var(--muted)" />
                      <Stack gap={1}>
                        <Text tone="heading">{a.name}{a.paused && <span className="opaused">Paused</span>}</Text>
                        <Text weight="regular" tone="muted">Legan drafts it {a.frequency === 'Weekly' ? 'every Monday' : a.trigger.toLowerCase()}. {firstName(p)} approves before anyone receives it.</Text>
                      </Stack>
                    </Inline>
                  </a>
                ))}
              </Stack>
            )}
          </>
        </div>
        <Stack as="aside" gap={6}>
          <Stack gap={1}>
            <Text as="h2" variant="section">Details</Text>
            <div className="ofact">
              <span className="k">Role</span>
              <span><MemberRole key={accessKey} person={p} profile /></span>
              {words && <Text as="p" size="xs" tone="muted">{words}</Text>}
            </div>
            {shared && factory && <div className="ofact"><span className="k">Factory</span><FactoryCell key={accessKey} person={p} /></div>}
            {joined && <div className="ofact"><span className="k">Joined</span><span>{joined}</span></div>}
            {reportsTo && <div className="ofact"><span className="k">Reports to</span><span>{reportsTo === 'None' ? reportsTo : <a href={hrefTo('/person/' + reportsTo.id)}>{reportsTo.name}</a>}</span></div>}
          </Stack>
          <Stack gap={3}>
            <Text as="h2" variant="section">Teams</Text>
            <PersonTeams person={p} />
          </Stack>
        </Stack>
      </div>
    </Panel>
  )
}

function switchTeam(person: PersonRecord, team: TeamRecord, on: boolean) {
  const isIn = () => !!getState().teams.find(t => t.id === team.id)?.members?.includes(person.id)
  const before = isIn()
  update(s => {
    const current = s.teams.find(t => t.id === team.id)
    if (!current?.members || !teamRights(current, s.session.me, s.workspace.role).membership(person.id)) return {}
    const saved = accessSaved(s, person.id, s.session.me, new Map([[team.id, on]]))
    return s.workspaceInvites === undefined ? saved : { teams: saved.teams }
  })
  if (isIn() !== before) toast(on ? `${firstName(person)} joined ${team.name}` : `${firstName(person)} left ${team.name}`)
}

function PersonTeams({ person }: { person: PersonRecord }) {
  const teams = useStore(s => s.teams)
  const me = useStore(s => s.session.me)
  const role = useStore(s => s.workspace.role)
  const shown = teams.filter(t => !t.archived && t.members && teamRights(t, me, role).visible && (t.members.includes(person.id) || teamRights(t, me, role).membership(person.id)))
  if (!shown.length) return <Text tone="muted">Not in any team.</Text>
  return shown.map(t => {
    const on = !!t.members?.includes(person.id)
    const rights = teamRights(t, me, role)
    return (
      <Inline key={t.id} justify="between">
        <a href={hrefTo(teamPath(getState(), t.id))}>
          <Inline>
            <Icon name={t.icon} color="var(--muted)" />
            <Stack gap={0.5}>
              <Text tone="heading">{t.name}</Text>
              <Text size="xs" tone="muted">{teamVisibility(t) === 'Private' ? 'Private team' : 'Open team'}</Text>
            </Stack>
          </Inline>
        </a>
        <Inline style={{ flexShrink: 0 }}>
          <Text size="xs" tone={on ? 'body' : 'muted'} title={person.id === me && on ? rights.leaveReason ?? undefined : undefined}>{t.lead === person.id ? 'Lead' : on ? 'Member' : 'Not a member'}</Text>
          {rights.membership(person.id) && <Toggle size="sm" checked={on} label={`Member of ${t.name}`} onChange={next => switchTeam(person, t, next)} />}
        </Inline>
      </Inline>
    )
  })
}

function InviteWarning() {
  return (
          <p className="oinvite-sees">
            {invitationWarning} <a href={hrefTo('/teams')} target="_blank" rel="noreferrer">what’s private</a>.
          </p>
  )
}

function Invite({ close, teamId }: { close: () => void; teamId?: string | undefined }) {
  const focus = useAutoFocus<HTMLInputElement>()
  const teams = useStore(s => s.teams).filter(availableTeam)
  const people = useStore(s => s.people)
  const invites = useStore(s => s.invites)
  const me = useStore(s => s.session.me)
  const [chips, setChips] = useState<string[]>([])
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [role, setRole] = useState<InviteRole>('Member')
  const [teamIds, setTeamIds] = useState((): string[] => teamId ? [teamId] : teams.filter(t => t.access !== 'invite' && t.pinned).map(t => t.id).slice(0, 2))

  const addChips = (raw: string) => {
    const parts = raw.split(/[\s,;]+/).filter(Boolean)
    const next = [...chips]
    for (const e of parts) {
      const email = e.toLowerCase()
      if (!emailRe.test(email)) { setError(`“${e}” is not a valid email`); return { ok: false, chips: next, rest: parts.slice(parts.indexOf(e)).join(' ') } }
      if (hasMemberAddress(people, email)) { setError(`${email} is already a member`); return { ok: false, chips: next, rest: parts.slice(parts.indexOf(e)).join(' ') } }
      if (invites.some(i => i.email === email)) { setError(`${email} already has an invitation`); return { ok: false, chips: next, rest: parts.slice(parts.indexOf(e)).join(' ') } }
      if (!next.includes(email)) next.push(email)
    }
    setError('')
    return { ok: true, chips: next, rest: '' }
  }
  const commit = () => {
    if (!text.trim()) return chips
    const r = addChips(text)
    setChips(r.chips); setText(r.rest)
    return r.ok ? r.chips : null
  }
  const send = () => {
    const all = commit()
    if (!all || all.length === 0) { if (!error && all?.length === 0) setError('Add an email to invite'); return }
    const created = all.map(email => ({ id: uid('inv'), email, role, teams: role === 'Guest' ? [] : teamIds, sentAt: 'Jan 13' }))
    created.forEach(i => insert('invites', i))
    close()
    if (created.length === 1) navigate('/invitation/' + created[0]!.id)
    else toast(`${created.length} invitations sent`)
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); if (text.trim()) commit(); else send() }
    else if (e.key === ',' || e.key === ' ' || e.key === ';') { if (text.trim()) { e.preventDefault(); commit() } }
    else if (e.key === 'Backspace' && !text && chips.length) setChips(chips.slice(0, -1))
  }
  const ROLE_TEXT: Record<string, string> = {
    Member: 'Works in the teams you choose below.',
    Guest: 'Sees only projects they are a member of, with their issues, and documents shared with them. Sees no chats or work of others.',
  }
  return (
    <Dialog onClose={close} width={556} top={141} title="Invite people" className="oinvite" footer={<>
      <Button kind="ghost" onClick={close}>Cancel</Button>
      <Button kind="primary" onClick={send}>{chips.length > 1 ? `Send ${chips.length} invitations` : 'Send invitation'}</Button>
    </>}>
      <div className="dialog-body">
        <label className="olabel" htmlFor="invite-email">Email</label>
        <div className="oemail" style={error ? { boxShadow: 'inset 0 0 0 2px var(--error)' } : undefined}>
          {chips.map(c => (
            <Chip key={c} style={{ height: 22 }}><span title={c}>{c}</span><IconButton size="xs" aria-label={`Remove ${c}`} onClick={() => setChips(chips.filter(x => x !== c))}><Icon name="close" size={10} /></IconButton></Chip>
          ))}
          <Input bare id="invite-email" ref={focus} value={text} onChange={e => { setText(e.target.value); setError('') }} onKeyDown={onKey} onBlur={() => { if (text.trim()) commit() }}
            placeholder={chips.length ? '' : 'name@company.com'} aria-label="Email addresses" aria-invalid={!!error} aria-describedby={error ? 'invite-error' : undefined} style={{ paddingLeft: 'var(--space-1-5)' }} />
        </div>
        {error && <div className="operr" role="alert" id="invite-error">{error}</div>}

        <div className="olabel" style={{ marginTop: 22 }}>Role</div>
        {(['Member', 'Guest', 'Admin'] as const).map(r => {
          const off = r === 'Admin'
          return (
            <button key={r} type="button" className="orole" aria-pressed={role === r} disabled={off} onClick={() => { if (r !== 'Admin') setRole(r) }}>
              <b>{r}</b><span>{off ? 'Make them an Admin later in Members.' : ROLE_TEXT[r]}</span>
              {role === r && <Icon name="checkSel" />}
            </button>
          )
        })}

        {saysWhatTheySee({ people, me, role }) && (
          <InviteWarning />
        )}
        {role !== 'Guest' && <>
        <div className="olabel" style={{ marginTop: 24, marginBottom: 14 }}>Teams</div>
        <div className="oteamgrid">
          {teams.map(t => {
            const on = teamIds.includes(t.id)
            const flip = () => setTeamIds(xs => xs.includes(t.id) ? xs.filter(x => x !== t.id) : [...xs, t.id])
            return (
              <label key={t.id} className="oteamopt">
                <Checkbox checked={on} onChange={flip} label={t.name} />
                <span style={{ width: 14, display: 'inline-flex', justifyContent: 'center', marginLeft: 0 }}><Icon name={t.icon} /></span>
                <span style={{ marginLeft: -2, color: t.access === 'invite' && !on ? 'var(--body)' : undefined }}>{t.name}</span>
                {t.access === 'invite' && <span className="tag"><Icon name="shield" />Private</span>}
              </label>
            )
          })}
        </div>
        <div className="oinvite-note">
          <LeganLogo size={18} />Members approve each email Legan drafts for them.
        </div>
        </>}
      </div>
    </Dialog>
  )
}
export function openInvite(teamId?: string): ReturnType<typeof toast> {
  if (!canInvite(getState())) return toast('Ask an Owner or Admin to invite people')
  if (getState().workspaceInvites !== undefined) openDialog(c => <InvitePeople close={c} warning={<InviteWarning />} />)
  else openDialog(c => <Invite close={c} teamId={teamId} />)
  return undefined
}

function InviteMenu({ inv }: { inv: InviteRecord }) {
  const menu = usePopover<HTMLButtonElement>()
  return (
    <>
      <IconButton ref={menu.ref} icon="more" label="More" pressed={menu.open} onClick={menu.toggle} />
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" items={[
        { id: 'revoke', label: 'Revoke invitation', icon: 'trash', danger: true, onSelect: () => { remove('invites', inv.id); toast('Invitation revoked'); navigate('/members') } },
      ]} />}
    </>
  )
}

export function Invitation({ params }: { params: { id: string } }) {
  const shown = useStore(canListInvitations)
  const office = useStore(officeOpen)
  const invitations = usePendingInvitations(params.id)
  const server = useStore(s => s.workspaceInvites !== undefined)
  useEffect(() => { if (!shown) navigate('/members', { replace: true }) }, [shown])
  if (!shown) return null
  if (!office) return <InvitationSettings id={params.id} {...invitations} />
  if (server) return <PendingInvitations {...invitations} id={params.id} />
  return <DemoInvitation id={params.id} />
}

function DemoInvitation({ id }: { id: string }) {
  const inv = useStore(s => s.invites.find(i => i.id === id))
  const teams = useStore(s => s.teams)
  const workspace = useStore(s => s.workspace)
  const crumbs = <Crumbs items={[{ label: 'Members', to: '/members' }, { label: 'Invitations' }]} />
  if (!inv) {
    return (
      <Panel title={crumbs}>
        <EmptyState title="Invitation not found" text="It was revoked or accepted."
          action={<Button kind="primary" onClick={() => navigate('/members')}>View members</Button>} />
      </Panel>
    )
  }
  const { first } = nameFromEmail(inv.email)
  const names = inv.teams.map(id => teams.find(t => t.id === id)?.name).filter(Boolean)
  return (
    <Panel title={crumbs} actions={<InviteMenu inv={inv} />}>
      <div className="ocol">
        <h1>Invitation sent</h1>
        <div className="sub">{first} can join {workspace.name} from the link in their email.</div>
        <div className="ocard" style={{ marginTop: 32 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, height: 56, padding: '0 22px', borderBottom: '.5px solid var(--rule)' }}>
            <Avatar person={inviteAvatar(inv.email)} size={24} />
            <span style={{ fontSize: 14, fontWeight: 500 }}>{inv.email}</span>
            <span className="opill" style={{ marginLeft: 'auto', height: 22, padding: '0 8px', background: 'var(--raised)', boxShadow: 'inset 0 0 0 .5px var(--field)', color: 'var(--muted)' }}>Pending</span>
          </div>
          <div style={{ padding: '0.5px 22px 0', display: 'grid', gridTemplateColumns: '148px 1fr', fontSize: 13, fontWeight: 500 }}>
            <span style={{ color: 'var(--muted)', fontSize: 13, lineHeight: '44px' }}>Role</span><span style={{ lineHeight: '44px' }}>{inv.role}</span>
            <span style={{ color: 'var(--muted)', fontSize: 13, lineHeight: '44px' }}>Teams</span><span style={{ lineHeight: '44px' }}>{names.length ? joinAnd(names) : 'No teams yet'}</span>
          </div>
        </div>
        <p style={{ fontSize: 13, fontWeight: 400, color: 'var(--muted)', marginTop: 15 }}>Access starts when {first} accepts. No private drafts are shared.</p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 24 }}>
          <Button onClick={() => { remove('invites', inv.id); toast('Invitation revoked'); navigate('/members') }}>Revoke invitation</Button>
          <Button kind="primary" onClick={() => navigate('/members')}>View members</Button>
        </div>
      </div>
    </Panel>
  )
}
