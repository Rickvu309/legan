import { useMemo, useState } from 'react'
import {
  Avatar, Badge, Button, CellText, copyWithToast, CutText, Filtered, FilterPanel, findsIn, IconButton, listCount, ListTools, NothingFound, Panel, RecordTable, Tooltip, toast, useHotkey, useRowStop,
  type FilterPanelChecks, type ListNoun, type RecordTableColumn,
} from '../../design-system/index.ts'
import { available } from '../../lib/available.ts'
import { navigate } from '../../lib/router.ts'
import { useStore } from '../../lib/store.ts'
import { personRole } from '../../lib/teamState.ts'
import { downloadCsv } from './common.tsx'
import { copyInstructions, endDate, usePendingInvitations, withdrawInvitation } from './Invitations.tsx'
import { FactoryCell, memberItems, revisionOf, roleItems, roleNotice, showsFactory } from './MemberActions.tsx'
import { arrangeMembers, factoryOf, FIRST_VIEW, hasFactory, type MemberRow, type MemberView } from './memberRows.ts'
import { canInvite, memberAction, memberContact } from './membership.ts'
import { joinedDate } from './personFacts.ts'
import { PlaceCrumbs } from './PlaceCrumbs.tsx'
import { teamMemberships } from './teamMemberships.ts'
import './members.css'

const MEMBERS: ListNoun = { one: 'member', many: 'members' }

const SORTS = [['name', 'Name'], ['role', 'Role'], ['teams', 'Teams'], ['joined', 'Joined']] as const

const teamsText = (count: number | null) => count === null ? '' : `${count} ${count === 1 ? 'team' : 'teams'}`

const PHONE = 481

const joinedText = (row: MemberRow) => row.invited ? `Expires ${endDate.format(new Date(row.invited.ends))}` : joinedDate(row.joined)

const pathOf = (row: MemberRow) => row.invited ? '/invitation/' + encodeURIComponent(row.id) : '/person/' + row.id

function useMembers() {
  const people = useStore(s => s.people)
  const teams = useStore(s => s.teams)
  const meta = useStore(s => s.orgPeople)
  const shared = useStore(s => s.workspaceInvites !== undefined && available('roles', s))
  const invitations = usePendingInvitations()
  const members = useMemo(() => {
    const { teamsOf } = teamMemberships(teams)
    return people.map((person): MemberRow => {
      const role = personRole(person, shared)
      return {
        id: person.id, name: person.name, email: memberContact(person).email, username: person.username ?? '', role, person, revision: revisionOf(person),
        factory: factoryOf(role, person.factory), teams: teamsOf(person), joined: person.joined ?? meta?.[person.id]?.joined ?? '',
      }
    })
  }, [people, teams, meta, shared])
  const list = invitations.list
  const invited = useMemo(() => Array.isArray(list) ? list.map((item): MemberRow => ({
    id: item.id, name: item.address, email: item.address, username: '', role: item.role, factory: factoryOf(item.role, item.factory), teams: null, joined: '', invited: item,
  })) : [], [list])
  return { members, invited, failed: list === 'failed', retry: invitations.retry }
}

function FactorySwitch({ row }: { row: MemberRow }) {
  const stop = useRowStop()
  return row.person ? <FactoryCell key={row.revision} person={row.person} tabIndex={stop ? 0 : -1} /> : <span className="mem-muted">{row.factory}</span>
}

export function MemberList({ onInvite }: { onInvite: () => void }) {
  const { members, invited, failed, retry } = useMembers()
  const factory = useStore(showsFactory)
  const invites = useStore(canInvite)
  const viewer = useStore(s => s.workspace.role)
  const me = useStore(s => s.session.me)
  const [view, setView] = useState<MemberView>(FIRST_VIEW)
  const [closed, setClosed] = useState<string[]>([])
  const set = (next: Partial<MemberView>) => setView(now => ({ ...now, ...next }))
  useHotkey('c', onInvite, { enabled: invites })

  const all = useMemo(() => [...members, ...invited], [members, invited])
  const finds = useMemo(() => findsIn(view.search.trim()), [view.search])
  const shown = useMemo(() => arrangeMembers(members, view, finds), [members, view, finds])
  const waiting = useMemo(() => arrangeMembers(invited, view, finds), [invited, view, finds])
  const count = shown.length + waiting.length

  const columns = useMemo((): RecordTableColumn<MemberRow>[] => [
    {
      key: 'name', label: 'Name', sortable: true, fit: row => [`${row.name}  ${row.invited ? '' : row.email}`, 48], render: row => (
        <>
          <span className="mem-face" aria-hidden="true"><Avatar person={row.person ?? { name: row.name, initials: row.name.charAt(0).toUpperCase() }} size={22} /></span>
          <span className="mem-line"><CellText>{row.name}</CellText>{row.email && !row.invited && <CutText className="mem-mail">{row.email}</CutText>}<span className="mem-fold">{row.role}</span></span>
        </>
      ),
    },
    {
      key: 'role', label: 'Role', sortable: true, width: 140, foldBelow: PHONE, render: row => row.role === 'Owner' || row.role === 'Admin' ? <Badge tone="accent">{row.role}</Badge> : <CellText>{row.role}</CellText>,
      menu: ({ person, role }) => person && role !== 'Owner' && memberAction(viewer, me, person.id) === 'manage'
        ? { label: `Role of ${person.name}`, items: [{ header: roleNotice(person) }, ...roleItems(person)] } : null,
    },
    ...(factory ? [{ key: 'factory', label: 'Factory', sortable: true, width: 128, minWidth: 84, render: row => <FactorySwitch row={row} /> } satisfies RecordTableColumn<MemberRow>] : []),
    { key: 'teams', label: 'Teams', sortable: true, width: 80, foldBelow: 700, render: row => teamsText(row.teams) },
    { key: 'joined', label: 'Joined', sortable: true, width: 130, foldBelow: 820, fit: row => [joinedText(row)], render: joinedText },
  ], [factory, viewer, me])

  const counted = (field: (row: MemberRow) => string, id: string) => all.filter(row => field(row) === id).length
  const filters: FilterPanelChecks[] = [
    { id: 'role', label: 'Role', icon: 'people', values: view.roles, onChange: roles => set({ roles }), options: [...new Set(all.map(row => row.role))].map(id => ({ id, label: id, count: counted(row => row.role, id) })) },
    ...(factory ? [{ id: 'factory', label: 'Factory', icon: 'gear', values: view.factory, onChange: (chosen: string[]) => set({ factory: chosen }), options: [{ id: 'on', label: 'Has Factory', count: counted(hasFactory, 'on') }, { id: 'off', label: 'Without Factory', count: counted(hasFactory, 'off') }] }] : []),
  ]
  const filtersOn = view.roles.length + view.factory.length
  const clear = () => set({ search: '', roles: [], factory: [] })

  const save = () => {
    downloadCsv('members.csv', ['Name', 'Email', 'Role', ...factory ? ['Factory'] : [], 'Teams', 'Joined'],
      [...shown, ...waiting].map(row => [row.invited ? '' : row.name, row.email, row.role, ...factory ? [row.factory ?? ''] : [], row.teams ?? '', row.invited ? 'Invited' : joinedDate(row.joined)]))
    toast('Exported members.csv')
  }

  const menuOf = (row: MemberRow) => row.invited ? [
    { id: 'open', label: 'Open invitation', icon: 'arrowRight', onSelect: () => navigate(pathOf(row)) },
    { id: 'copy', label: 'Copy instructions', icon: 'copy', onSelect: () => copyInstructions(row.email) },
    { separator: true },
    { id: 'withdraw', label: 'Withdraw invitation', icon: 'trash', danger: true, onSelect: () => void withdrawInvitation(row.id).then(problem => { if (problem) toast(problem, { tone: 'error' }) }) },
  ] : [
    { id: 'open', label: 'Open profile', icon: 'user', onSelect: () => navigate(pathOf(row)) },
    ...row.email ? [{ id: 'copy', label: 'Copy email', icon: 'copy', onSelect: () => copyWithToast(row.email, 'Email copied') }] : [],
    ...row.person ? memberItems(row.person) : [],
  ]

  const group = (id: string, label: string, rows: MemberRow[]) => ({ id, label, rows, open: !closed.includes(id), onToggle: () => setClosed(now => now.includes(id) ? now.filter(one => one !== id) : [...now, id]) })
  const groups = invited.length ? [group('members', 'Members', shown), group('invited', 'Invited', waiting)] : null

  return (
    <Panel title={<PlaceCrumbs />} className="account-page" bodyClassName="org-list-body">
      <ListTools noun={MEMBERS} searchLabel="Search by name or email" search={view.search} onSearch={search => set({ search })} filtersOn={filtersOn}
        panel={at => (
          <FilterPanel {...at} filters={filters} {...(filtersOn > 0 && { onClear: () => set({ roles: [], factory: [] }) })}
            display={[{ id: 'sort', label: 'Sort by', icon: 'sortArrows', options: SORTS.map(([id, label]) => ({ id, label })), value: view.sort.key, onChange: key => set({ sort: { ...view.sort, key } }), direction: view.sort.dir, onDirectionChange: dir => set({ sort: { ...view.sort, dir } }) }]} />
        )}
        end={<>
          <IconButton kind="secondary" icon="saveDown" label="Export as CSV" disabledReason={count ? undefined : 'Clear the filters to export members.'} onClick={save} />
          {invites && <Tooltip label="Invite people" keys="C"><Button kind="primary" icon="plus" className="list-create" aria-label="Invite" onClick={onInvite}><span className="list-create-label">Invite</span></Button></Tooltip>}
        </>} />
      <Filtered count={count} total={all.length} search={view.search} filters={filters} onClear={clear} />
      {failed && <div className="list-filtered" role="alert"><span>Couldn’t load the invitations.</span><Button kind="ghost" size="sm" onClick={retry}>Try again</Button></div>}
      <RecordTable<MemberRow> ruled fill growOnPhone label="Members" className="mem-list" columns={columns} rows={shown} groups={groups} rowKey="id" sort={view.sort} onSort={sort => set({ sort })} onSortClear={() => set({ sort: FIRST_VIEW.sort })}
        onRowClick={row => navigate(pathOf(row))} rowActions={menuOf} empty={<NothingFound noun={MEMBERS} onClear={clear} />}
        footer={[listCount(shown.length, members.length, MEMBERS), invited.length > 0 && `${invited.length} invited`].filter(Boolean).join(', ')} />
    </Panel>
  )
}
