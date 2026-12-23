import { useMemo, useState } from 'react'
import { Button, CellText, EmptyState, FilterPanel, ListTools, NothingFound, LabelChip, listCount, Menu, RecordTable, SelectionBar, Sheet, useHotkey, type FilterPanelChecks, type ListNoun, type RecordTableColumn } from '../../../design-system/index.ts'
import { CreateButton } from '../frame/ModulePanel.tsx'
import { Filtered } from '../kit/Filtered.tsx'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { dayText, listPath, recordPath } from '../kit/kinds.ts'
import { recordMenu } from '../kit/recordMenu.ts'
import { useRecords } from '../kit/useEdits.ts'
import { currentItems, archiveItems, setItem } from './actions.ts'
import { openAddFeedback } from './AddFeedback.tsx'
import { arrange, checksFor, groupsOf, shownColumns, type Grouping } from './arrange.ts'
import type { ListProps } from './FeedbackPage.tsx'
import { FeedbackRecord } from './FeedbackRecord.tsx'
import { PlaceTag, TypeTag } from './marks.tsx'
import { placeIcon, themeItems, typeItems, type MenuItem } from './menus.tsx'
import { ITEM_FACETS, ITEM_SORTS, NOTHING, PLACE, PLACES, TYPE, TYPES, counted, itemText, joinItems, type Item, type Place } from './model.ts'
import { SheetActions } from './SheetParts.tsx'
import { useItems, useThemes, useView } from './useFeedback.ts'
import { useTriage } from './useTriage.ts'

const FEEDBACK: ListNoun = { one: 'piece of feedback', many: 'pieces of feedback', mass: 'feedback' }

const COLUMNS = [['title', 'Feedback'], ['from', 'From'], ['source', 'Source'], ['type', 'Type'], ['status', 'Status'], ['theme', 'Theme'], ['labels', 'Labels'], ['received', 'Received']] as const

const GROUPINGS = [['status', 'Status'], ['theme', 'Theme'], ['type', 'Type'], ['source', 'Source'], ['from', 'Person'], ['none', 'No grouping']] as const

const SORTS = [['received', 'Received'], ['title', 'Title'], ['from', 'Person'], ['source', 'Source'], ['type', 'Type'], ['theme', 'Theme']] as const

const optionsOf = (pairs: readonly (readonly [string, string])[]) => pairs.map(([id, label]) => ({ id, label }))

export function Inbox({ project: { id: project }, open }: ListProps) {
  const items = useItems(project)
  const themes = useThemes(project)
  const records = useRecords('feedbackThemes', project)
  const labels = useStore(s => s.labels)
  const { view, set } = useView('feedback', project)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<string[]>([])

  const { rows, filtering } = useMemo(() => arrange(items, { search, view, textOf: itemText, facets: ITEM_FACETS, orders: ITEM_SORTS }), [items, search, view])
  const names = useMemo((): Record<string, Grouping> => ({
    status: { order: PLACES, label: id => PLACE[id as Place].words, glyph: id => placeIcon(id as Place) },
    theme: { order: records.map(one => one.id), label: id => records.find(one => one.id === id)?.title ?? 'No theme' },
    type: { order: TYPES, label: id => TYPE[id as keyof typeof TYPE].words },
    source: { label: id => id === NOTHING ? 'No source' : id },
    from: { label: id => id === NOTHING ? 'No name' : id },
    label: { order: labels.map(one => one.id), label: id => labels.find(one => one.id === id)?.name ?? 'No label' },
  }), [records, labels])
  const groups = useMemo(() => groupsOf(rows, view, ITEM_FACETS, names, set), [rows, view, names, set])
  const flat = useMemo(() => groups ? groups.flatMap(group => group.rows) : rows, [groups, rows])
  const at = flat.findIndex(item => item.key === open)
  const archived = useStore(s => s.feedback?.find(item => item.key === open && item.archivedAt))
  const current = items.find(item => item.key === open) ?? (archived ? joinItems([archived], records)[0]! : null)
  const triage = useTriage({ rows: flat, open: current, selected, clear: () => setSelected([]) })
  const around = { previous: flat[at - 1]?.key ?? null, next: at < 0 ? flat[0]?.key ?? null : flat[at + 1]?.key ?? null }
  const go = (key: string | null) => key && navigate(recordPath('feedback', key), { replace: true })
  useHotkey('j', () => go(around.next), { enabled: !!current })
  useHotkey('k', () => go(around.previous), { enabled: !!current })
  const sources = useMemo(() => [...new Set(items.map(item => item.source))], [items])

  const labelled = items.some(item => item.labels.length)
  const columns = useMemo((): RecordTableColumn<Item>[] => [
    { key: 'title', label: 'Feedback', sortable: true, minWidth: 180, fit: item => [item.title, 48], render: item => <>
      <CellText trail={<span className="type-id">{item.key}</span>}>{item.title}</CellText>
      <span className="fb-under" aria-hidden="true">{[item.from, dayText(item.receivedAt)].filter(Boolean).join(', ')}</span>
    </> },
    { key: 'from', label: 'From', sortable: true, width: 220, foldBelow: 560, fit: item => [item.from], render: item => <CellText>{item.from}</CellText> },
    { key: 'source', label: 'Source', sortable: true, width: 100, foldBelow: 1000, fit: item => [item.source], render: item => <CellText>{item.source}</CellText> },
    { key: 'type', label: 'Type', sortable: true, width: 92, foldBelow: 900, render: item => <TypeTag type={item.type} />, menu: item => ({ label: 'Type', items: typeItems(item.type, type => setItem(item, { type }, `${item.key} has a new type`)) }) },
    { key: 'status', label: 'Status', width: 130, foldBelow: 800, render: item => <PlaceTag place={item.place} /> },
    {
      key: 'theme', label: 'Theme', sortable: true, width: 168, minWidth: 124, foldBelow: 640, fit: item => [item.of?.title ?? 'Add to a theme'], render: item => item.of ? <CellText>{item.of.title}</CellText> : <span className="fb-add">Add to a theme</span>,
      menu: item => ({ label: 'Theme', search: true, placeholder: 'Find or name a theme…', items: themeItems({ project, themes: records, items: () => currentItems([item.id]) }) }),
    },
    ...(labelled ? [{ key: 'labels', label: 'Labels', width: 150, foldBelow: 1140, render: item => <span className="fb-cell-labels">{item.labels.map(id => <LabelChip key={id} id={id} />)}</span> } satisfies RecordTableColumn<Item>] : []),
    { key: 'received', label: 'Received', sortable: true, width: 96, foldBelow: 480, align: 'right', render: item => <span className="fb-date">{dayText(item.receivedAt)}</span> },
  ], [project, records, labelled])

  const facet = (id: string, label: string): FilterPanelChecks => checksFor(id, label, items, view, ITEM_FACETS, names[id]!, set)
  const clear = () => {
    setSearch('')
    set({ filters: {} })
  }
  const add = () => openAddFeedback(project)

  const menuOf = (item: Item, isOpen = false): MenuItem[] => recordMenu({
    kind: 'feedback', record: item, open: isOpen,
    own: [
      { id: 'theme', label: 'Add to a theme…', icon: 'views', shortcut: 'T', onSelect: () => triage.pickTheme(isOpen ? document.querySelector<HTMLElement>('.fb-main') ?? undefined : undefined, [item.id]) },
      ...(item.status === 'dismissed' ? [] : [{ id: 'dismiss', label: 'Dismiss', icon: 'close', shortcut: 'D', onSelect: () => triage.dismiss([item.id]) }]),
    ],
    archive: item.archivedAt ? null : () => {
      archiveItems([item])
      if (isOpen) navigate(listPath('feedback', project))
    },
  })

  const facets = [facet('status', 'Status'), facet('theme', 'Theme'), facet('type', 'Type'), facet('source', 'Source'), facet('from', 'Person'), facet('label', 'Label')]

  return (
    <Sheet id="feedback" label={current ? `${current.key} ${current.title}` : ''} onClose={() => navigate(listPath('feedback', project))} head={current && <span className="type-id">{current.key}</span>}
      record={current && <FeedbackRecord key={current.id} item={current} themes={themes} sources={sources} onTheme={anchor => triage.pickTheme(anchor, [current.id])} onDismiss={() => triage.dismiss([current.id])} />}
      actions={current && <SheetActions kind="feedback" recordKey={current.key} around={around} what="feedback" menu={menuOf(current, true)} />}>
      <ListTools noun={FEEDBACK} search={search} onSearch={setSearch} filtersOn={filtering} end={items.length > 0 && <CreateButton project={project} module="feedback" />} panel={at => (
        <FilterPanel {...at}
          display={[
            { id: 'group', label: 'Group by', options: optionsOf(GROUPINGS), value: view.group, onChange: group => set({ group, closed: [], columns: { ...view.columns, hidden: hiddenFor(view.columns.hidden, group) } }) },
            { id: 'sort', label: 'Sort by', options: optionsOf(SORTS), value: view.sort, onChange: sort => set({ sort }), direction: view.direction, onDirectionChange: direction => set({ direction }) },
            shownColumns(COLUMNS.slice(1), view, set),
          ]}
          filters={facets}
          {...(filtering > 0 && { onClear: () => set({ filters: {} }) })} onReset={() => set({ group: 'status', sort: 'received', direction: 'desc', columns: { hidden: ['status'] }, closed: [] })} />
      )} />
      <Filtered count={rows.length} total={items.length} search={search} filters={facets} onClear={clear} />
      {items.length ? (
        <RecordTable ruled fill className="fb-table" label="Feedback" columns={columns} rows={rows} groups={groups} rowKey="id" openId={current?.id ?? null}
          layout={view.columns} onLayoutChange={next => set({ columns: next })} sort={{ key: view.sort, dir: view.direction }} onSort={({ key, dir }) => set({ sort: key, direction: dir })} onSortClear={() => set({ sort: 'received', direction: 'desc' })}
          selectedIds={selected} onSelect={ids => setSelected(ids.map(String))} onRowClick={item => navigate(recordPath('feedback', item.key), { replace: !!current })}
          rowActions={item => menuOf(item)}
          empty={<NothingFound noun={FEEDBACK} onClear={clear} />} footer={listCount(rows.length, items.length, FEEDBACK)} />
      ) : (
        <EmptyState variant="compact" illustration="inbox" title="No feedback yet" text="Collect what customers say, sort it into themes, then turn a theme into work.">
          <Button kind="primary" onClick={add}>New feedback</Button>
        </EmptyState>
      )}
      <SelectionBar count={selected.length} onClear={() => setSelected([])} actions={[
        { id: 'theme', label: 'Add to a theme', icon: 'views', shortcut: 'T', onClick: event => triage.pickTheme(event.currentTarget, selected) },
        { id: 'dismiss', label: 'Dismiss', icon: 'close', shortcut: 'D', onClick: () => triage.dismiss(selected) },
        { id: 'archive', label: 'Archive', icon: 'folder', onClick: () => { archiveItems(currentItems(selected)); setSelected([]) } },
      ]} />
      {triage.picking && (
        <Menu anchor={triage.picking.anchor} onClose={triage.stopPicking} label="Theme" width={320} search placeholder="Find or name a theme…"
          items={themeItems({ project, themes: records, items: () => currentItems(triage.picking?.ids ?? []), onDone: triage.moveOn })} />
      )}
    </Sheet>
  )
}

const hiddenFor = (hidden: readonly string[] = [], group: string): string[] => group === 'status' ? [...new Set([...hidden, 'status'])] : hidden.filter(id => id !== 'status')
