import { useMemo, useState, type ComponentProps } from 'react'
import type { Team } from '../../../../shared/index.ts'
import {
  Button, CellText, EmptyState, Filtered, FilterPanel, findsIn, Icon, IconButton, listCount, ListTools, NothingFound, Panel, RecordTable, Tooltip, toast, useHotkey,
  type FilterPanelChecks, type ListNoun, type RecordTableColumn,
} from '../../design-system/index.ts'
import { available } from '../../lib/available.ts'
import { navigate } from '../../lib/router.ts'
import { useStore } from '../../lib/store.ts'
import { teamRights, teamVisibility } from '../../lib/teamState.ts'
import { whenSort, whenText } from '../../lib/when.ts'
import { downloadCsv } from './common.tsx'
import { PlaceCrumbs } from './PlaceCrumbs.tsx'
import './members.css'

const TEAMS: ListNoun = { one: 'team', many: 'teams' }

type MenuItems = ReturnType<NonNullable<ComponentProps<typeof RecordTable<Team>>['rowActions']>>

type Role = Parameters<typeof teamRights>[2]

type TeamListProps = {
  menuOf: (team: Team, me: string, role: Role, privacy: boolean) => MenuItems
  onJoin: (team: Team, join: boolean) => void
  onNew: () => void
}

const byText = new Intl.Collator('vi', { numeric: true }).compare

const SORTS: Record<string, (a: Team, b: Team) => number> = {
  name: (a, b) => byText(a.name, b.name),
  visibility: (a, b) => byText(teamVisibility(a), teamVisibility(b)),
  members: (a, b) => (a.members?.length ?? -1) - (b.members?.length ?? -1),
  created: (a, b) => byText(String(whenSort(a.created)), String(whenSort(b.created))),
}

const joined = (team: Team) => team.members && team.joined ? 'Joined' : 'Not joined'

const FIRST_SORT = { key: 'name', dir: 'asc' as 'asc' | 'desc' }

export function TeamList({ menuOf, onJoin, onNew }: TeamListProps) {
  const teams = useStore(s => s.teams)
  const me = useStore(s => s.session.me)
  const role = useStore(s => s.workspace.role)
  const privacy = useStore(s => available('privateTeams', s))
  const [search, setSearch] = useState('')
  const [show, setShow] = useState('active')
  const [member, setMember] = useState<string[]>([])
  const [visibility, setVisibility] = useState<string[]>([])
  const [sort, setSort] = useState(FIRST_SORT)
  useHotkey('c', onNew)

  const offered = useMemo(() => teams.filter(team => !!team.archived === (show === 'archived') && teamRights(team, me, role).visible), [teams, show, me, role])
  const rows = useMemo(() => {
    const finds = findsIn(search.trim())
    return offered
      .filter(team => (!member.length || member.includes(joined(team))) && (!visibility.length || visibility.includes(teamVisibility(team))) && (!search.trim() || [team.name, team.key, team.description ?? ''].some(finds)))
      .toSorted((a, b) => (SORTS[sort.key] ?? SORTS['name']!)(a, b) * (sort.dir === 'desc' ? -1 : 1))
  }, [offered, search, member, visibility, sort])

  const columns = useMemo((): RecordTableColumn<Team>[] => [
    { key: 'name', label: 'Name', sortable: true, render: team => <><Icon name={team.icon} color="var(--muted)" /><CellText trail={team.key}>{team.name}</CellText></> },
    { key: 'description', label: 'Description', width: 260, foldBelow: 860, render: team => <CellText>{teamRights(team, me, role).joinNotice ?? team.description}</CellText> },
    { key: 'visibility', label: 'Visibility', sortable: true, width: 116, foldBelow: 620, render: team => teamVisibility(team) },
    { key: 'members', label: 'Members', sortable: true, width: 100, foldBelow: 481, align: 'right', render: team => team.members?.length ?? '' },
    {
      key: 'membership', label: 'You', width: 124, minWidth: 96, render: team => <span title={team.joined ? teamRights(team, me, role).leaveReason ?? undefined : undefined}>{joined(team)}</span>,
      menu: team => !team.archived && teamRights(team, me, role).membership(me)
        ? { label: `Your membership in ${team.name}`, items: [team.joined ? { id: 'leave', label: 'Leave team', icon: 'arrowLeft', danger: true, onSelect: () => onJoin(team, false) } : { id: 'join', label: 'Join team', icon: 'plus', onSelect: () => onJoin(team, true) }] } : null,
    },
    { key: 'created', label: 'Created', sortable: true, width: 116, foldBelow: 980, render: team => whenText(team.created, { day: true }) },
  ], [me, role, onJoin])

  const check = (id: string, label: string, values: string[], onChange: (chosen: string[]) => void, options: string[], valueOf: (team: Team) => string): FilterPanelChecks =>
    ({ id, label, icon: id === 'visibility' ? 'shield' : 'people', values, onChange, options: options.map(one => ({ id: one, label: one, count: offered.filter(team => valueOf(team) === one).length })) })
  const filters = [
    check('member', 'You', member, setMember, ['Joined', 'Not joined'], joined),
    ...(privacy ? [check('visibility', 'Visibility', visibility, setVisibility, ['Workspace', 'Private'], teamVisibility)] : []),
  ]
  const filtersOn = member.length + visibility.length
  const clearFilters = () => { setMember([]); setVisibility([]) }
  const clear = () => { setSearch(''); clearFilters() }
  const open = (team: Team) => navigate('/settings/teams/' + team.id)

  const save = () => {
    downloadCsv('teams.csv', ['Name', 'Identifier', 'Description', 'Visibility', 'Members', 'Created'],
      rows.map(team => [team.name, team.key, team.description, teamVisibility(team), team.members?.length, whenText(team.created, { day: true })]))
    toast('Exported teams.csv')
  }

  const create = <Button kind="primary" icon="plus" className="list-create" aria-label="New team" onClick={onNew}><span className="list-create-label">New team</span></Button>

  return (
    <Panel title={<PlaceCrumbs />} className="account-page" bodyClassName="org-list-body">
      <ListTools noun={TEAMS} search={search} onSearch={setSearch} filtersOn={filtersOn}
        panel={at => (
          <FilterPanel {...at} filters={filters} {...(filtersOn > 0 && { onClear: clearFilters })} display={[
            { id: 'show', label: 'Show', icon: 'rows', options: [{ id: 'active', label: 'Active teams' }, { id: 'archived', label: 'Archived teams' }], value: show, onChange: setShow },
            { id: 'sort', label: 'Sort by', icon: 'sortArrows', options: [{ id: 'name', label: 'Name' }, { id: 'visibility', label: 'Visibility' }, { id: 'members', label: 'Members' }, { id: 'created', label: 'Created' }], value: sort.key, onChange: key => setSort(now => ({ ...now, key })), direction: sort.dir, onDirectionChange: dir => setSort(now => ({ ...now, dir })) },
          ]} />
        )}
        end={<>
          <IconButton kind="secondary" icon="saveDown" label="Export as CSV" disabledReason={rows.length ? undefined : 'There are no teams here to export.'} onClick={save} />
          <Tooltip label="New team" keys="C">{create}</Tooltip>
        </>} />
      <Filtered count={rows.length} total={offered.length} search={search} filters={filters} onClear={clear} />
      {offered.length ? (
        <RecordTable<Team> ruled fill growOnPhone label="Teams" className="mem-list" columns={columns} rows={rows} sort={sort} onSort={setSort} onSortClear={() => setSort(FIRST_SORT)}
          onRowClick={open} rowActions={team => menuOf(team, me, role, privacy)} empty={<NothingFound noun={TEAMS} onClear={clear} />} footer={listCount(rows.length, offered.length, TEAMS)} />
      ) : show === 'archived' ? (
        <EmptyState variant="compact" title="No archived teams"><Button onClick={() => setShow('active')}>Show active teams</Button></EmptyState>
      ) : (
        <EmptyState variant="compact" title="No teams yet" text="A team groups the people who work on the same projects."><Button kind="primary" onClick={onNew}>New team</Button></EmptyState>
      )}
    </Panel>
  )
}
