import { useMemo, useState } from 'react'
import type { FeedbackStatus, PriorityId } from '../../../../../shared/index.ts'
import {
  Avatar, Button, CellText, EmptyState, FilterPanel, LabelChip, PRIORITIES, PriorityIcon, RecordTable, Sheet, priorityLabel, useHotkey, usePopover, type FilterPanelChecks, type RecordTableColumn,
} from '../../../design-system/index.ts'
import { useDisplayPeople } from '../../../lib/presentation.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { dayText, listPath, recordPath } from '../kit/kinds.ts'
import { StageMark, stageOf } from '../kit/marks.tsx'
import { recordMenu } from '../kit/recordMenu.ts'
import { editRecord, useRecords } from '../kit/useEdits.ts'
import { archiveThemes, setThemeStatus } from './actions.ts'
import { arrange, checksFor, groupsOf, shownColumns, type Grouping } from './arrange.ts'
import { ListTools, NoMatches, type ListProps } from './ListTools.tsx'
import { openMakeWork, openNewTheme } from './MakeWork.tsx'
import { PlaceTag, TypeTag } from './marks.tsx'
import { personItems, placeIcon, priorityItems, statusItems, typeItems, type MenuItem } from './menus.tsx'
import { PLACE, STATUSES, THEME_FACETS, THEME_SORTS, TYPE, TYPES, counted, joinThemes, themeText, type ThemeRow } from './model.ts'
import { SheetActions } from './SheetParts.tsx'
import { ThemesSelection } from './ThemesSelection.tsx'
import { ThemeRecord } from './ThemeRecord.tsx'
import { focusTable } from './useTriage.ts'
import { useThemes, useView } from './useFeedback.ts'

const COLUMNS = [['said', 'Quotes'], ['type', 'Type'], ['priority', 'Priority'], ['status', 'Status'], ['work', 'Work'], ['assignee', 'Assignee'], ['labels', 'Labels'], ['updated', 'Changed']] as const

const GROUPINGS = [['status', 'Status'], ['priority', 'Priority'], ['type', 'Type'], ['assignee', 'Assignee'], ['none', 'No grouping']] as const

const SORTS = [['said', 'Quotes'], ['title', 'Title'], ['priority', 'Priority'], ['type', 'Type'], ['updated', 'Last changed']] as const

const optionsOf = (pairs: readonly (readonly [string, string])[]) => pairs.map(([id, label]) => ({ id, label }))

export function Themes({ project: { id: project }, open }: ListProps) {
  const themes = useThemes(project)
  const orders = useRecords('workOrders', project)
  const labels = useStore(s => s.labels)
  const people = useDisplayPeople()
  const { view, set } = useView('feedbackThemes', project)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const filter = usePopover<HTMLButtonElement>()

  const { rows, filtering } = useMemo(() => arrange(themes, { search, view, textOf: themeText, facets: THEME_FACETS, orders: THEME_SORTS }), [themes, search, view])
  const names = useMemo((): Record<string, Grouping> => ({
    status: { order: STATUSES, label: id => PLACE[id as FeedbackStatus].words, glyph: id => placeIcon(id as FeedbackStatus) },
    type: { order: TYPES, label: id => TYPE[id as keyof typeof TYPE].words },
    priority: { order: PRIORITIES.filter(one => one.id !== 'none').map(one => one.id), label: id => priorityLabel(id as PriorityId), glyph: id => <PriorityIcon priority={id as PriorityId} /> },
    assignee: { label: id => people.find(one => one.id === id)?.name ?? 'No assignee' },
    label: { order: labels.map(one => one.id), label: id => labels.find(one => one.id === id)?.name ?? 'No label' },
  }), [people, labels])
  const groups = useMemo(() => groupsOf(rows, view, THEME_FACETS, names, set)?.map(group => view.group === 'status'
    ? { ...group, addLabel: 'New theme…', onAdd: () => openNewTheme({ project, status: group.id as FeedbackStatus }) } : group) ?? null, [rows, view, names, set, project])
  const flat = useMemo(() => groups ? groups.flatMap(group => group.rows) : rows, [groups, rows])
  const at = flat.findIndex(theme => theme.key === open)
  const archived = useStore(s => s.feedbackThemes?.find(theme => theme.key === open && theme.archivedAt))
  const feedback = useRecords('feedback', project)
  const current = themes.find(theme => theme.key === open) ?? (archived ? joinThemes([archived], feedback)[0]! : null)
  const around = { previous: flat[at - 1]?.key ?? null, next: at < 0 ? flat[0]?.key ?? null : flat[at + 1]?.key ?? null }
  const go = (key: string | null) => key && navigate(recordPath('theme', key), { replace: true })
  useHotkey('j', () => go(around.next), { enabled: !!current })
  useHotkey('k', () => go(around.previous), { enabled: !!current })
  useHotkey('j|k|arrowdown|arrowup', focusTable, { enabled: !current })

  const labelled = themes.some(theme => theme.labels.length)
  const columns = useMemo((): RecordTableColumn<ThemeRow>[] => [
    { key: 'title', label: 'Theme', sortable: true, minWidth: 180, render: theme => <CellText trail={<span className="type-id">{theme.key}</span>}>{theme.title}</CellText> },
    { key: 'said', label: 'Quotes', sortable: true, width: 84, align: 'right', render: theme => <span className="fb-count" data-none={!theme.said.length || undefined}>{theme.said.length}</span> },
    { key: 'type', label: 'Type', sortable: true, width: 100, foldBelow: 620, render: theme => <TypeTag type={theme.type} />, menu: theme => ({ label: 'Type', items: typeItems(theme.type, type => editRecord('feedbackThemes', theme.id, { type })) }) },
    {
      key: 'priority', label: 'Priority', sortable: true, width: 108, foldBelow: 900, render: theme => <span className="fb-inline"><PriorityIcon priority={theme.priority} />{theme.priority !== 'none' && priorityLabel(theme.priority)}</span>,
      menu: theme => ({ label: 'Priority', items: priorityItems(theme.priority, priority => editRecord('feedbackThemes', theme.id, { priority })) }),
    },
    { key: 'status', label: 'Status', width: 130, foldBelow: 800, render: theme => <PlaceTag place={theme.status} />, menu: theme => ({ label: 'Status', items: statusItems(theme.status, status => setThemeStatus([theme], status)) }) },
    {
      key: 'work', label: 'Work', width: 176, foldBelow: 560, render: theme => {
        const linked = orders.filter(order => theme.workOrders.includes(order.id))
        const [first] = linked
        if (!first) return <span className="fb-nowork">No work order</span>
        return <span className="fb-inline"><StageMark stage={first.stage} /><span className="fb-cut">{linked.length > 1 ? counted(linked.length, 'work order') : `${first.key} ${stageOf(first.stage).words}`}</span></span>
      },
    },
    {
      key: 'assignee', label: 'Assignee', width: 150, foldBelow: 1000, render: theme => {
        const person = people.find(one => one.id === theme.assignee)
        return person ? <span className="fb-inline"><Avatar person={person} size={18} /><span className="fb-cut">{person.name}</span></span> : null
      },
      menu: theme => ({ label: 'Assignee', search: true, placeholder: 'Find a person…', items: personItems(people, theme.assignee, assignee => editRecord('feedbackThemes', theme.id, { assignee })) }),
    },
    ...(labelled ? [{ key: 'labels', label: 'Labels', width: 160, foldBelow: 1100, render: theme => <span className="fb-cell-labels">{theme.labels.map(id => <LabelChip key={id} id={id} />)}</span> } satisfies RecordTableColumn<ThemeRow>] : []),
    { key: 'updated', label: 'Changed', sortable: true, width: 96, foldBelow: 1000, align: 'right', render: theme => <span className="fb-date">{dayText(theme.updatedAt ?? theme.createdAt)}</span> },
  ], [orders, people, labelled])

  const facet = (id: string, label: string): FilterPanelChecks => checksFor(id, label, themes, view, THEME_FACETS, names[id]!, set)
  const clear = () => {
    setSearch('')
    set({ filters: {} })
  }
  const add = () => openNewTheme({ project })
  const menuOf = (theme: ThemeRow, isOpen = false): MenuItem[] => {
    const make = (what: 'requirement' | 'workOrder') => () => openMakeWork({ project, from: { kind: 'theme', id: theme.id, key: theme.key }, title: theme.title, make: what, quotes: theme.said })
    return recordMenu({
      kind: 'theme', record: theme, open: isOpen,
      own: [
        { id: 'order', label: 'New work order…', icon: 'facWorkOrders', onSelect: make('workOrder') },
        { id: 'requirement', label: 'New requirement…', icon: 'facRequirements', onSelect: make('requirement') },
      ],
      archive: theme.archivedAt ? null : () => {
        archiveThemes([theme])
        if (isOpen) navigate(listPath('theme', project))
      },
    })
  }

  return (
    <Sheet id="feedback" label={current ? `${current.key} ${current.title}` : ''} onClose={() => navigate(listPath('theme', project))} head={current && <span className="type-id">{current.key}</span>}
      record={current && <ThemeRecord key={current.id} theme={current} />} actions={current && <SheetActions kind="theme" recordKey={current.key} around={around} what="theme" menu={menuOf(current, true)} />}>
      <ListTools what="themes" search={search} onSearch={setSearch} filtering={filtering} filter={filter} />
      {themes.length ? (
        <RecordTable fill className="fb-table" label="Themes" columns={columns} rows={rows} groups={groups} rowKey="id" openId={current?.id ?? null}
          layout={view.columns} onLayoutChange={next => set({ columns: next })} sort={{ key: view.sort, dir: view.direction }} onSort={({ key, dir }) => set({ sort: key, direction: dir })}
          selectedIds={selected} onSelect={ids => setSelected(ids.map(String))} onRowClick={theme => navigate(recordPath('theme', theme.key), { replace: !!current })} rowActions={theme => menuOf(theme)}
          empty={<NoMatches onClear={clear} />} footer={rows.length === themes.length ? counted(themes.length, 'theme') : `${rows.length} of ${themes.length}`} />
      ) : (
        <EmptyState variant="compact" illustration="inbox" title="No themes yet" text="A theme gathers feedback about the same problem, so you see how many people have it.">
          <Button kind="primary" onClick={add}>New theme</Button>
        </EmptyState>
      )}
      <ThemesSelection themes={themes.filter(theme => selected.includes(theme.id))} people={people} onClear={() => setSelected([])} />
      {filter.open && (
        <FilterPanel anchor={filter.anchor} onClose={filter.close}
          display={[
            { id: 'group', label: 'Group by', options: optionsOf(GROUPINGS), value: view.group, onChange: group => set({ group, closed: [] }) },
            { id: 'sort', label: 'Sort by', options: optionsOf(SORTS), value: view.sort, onChange: sort => set({ sort }), direction: view.direction, onDirectionChange: direction => set({ direction }) },
            shownColumns(COLUMNS, view, set),
          ]}
          filters={[facet('status', 'Status'), facet('type', 'Type'), facet('priority', 'Priority'), facet('assignee', 'Assignee'), facet('label', 'Label')]}
          {...(filtering > 0 && { onClear: clear })} onReset={() => set({ group: 'status', sort: 'said', direction: 'desc', columns: { hidden: ['status'] }, closed: [] })} />
      )}
    </Sheet>
  )
}
