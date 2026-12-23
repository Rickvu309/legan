import { useMemo, useState } from 'react'
import type { Project, TestCase, TestResult, TestStatus } from '../../../../../shared/index.ts'
import { ActionMenu, Button, CellText, EmptyState, RecordTable, SelectionBar, Sheet, copyWithToast, toast, useHotkey, type RecordTableColumn } from '../../../design-system/index.ts'
import { pageLink } from '../../../lib/pageLink.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { dayText, listPath, recordPath } from '../kit/kinds.ts'
import { archiveRecord } from '../kit/RecordPage.tsx'
import { editRecord, useRecords } from '../kit/useEdits.ts'
import { CaseRecord } from './CaseRecord.tsx'
import { ListTools, Pager } from './TestTools.tsx'
import { AgainTag, RESULT, ResultTag } from './marks.tsx'
import { lastOf, readyAgain, whenOf } from './model.ts'
import { openNewTestCase } from './NewTestCase.tsx'
import { openNewTestRun } from './NewTestRun.tsx'
import { Labels, criterionItems, criterionText, requirementItems } from './pickers.tsx'
import { useOrders, useResults } from './store.ts'
import { byText, matches, useListView, type First } from './view.ts'
import { nowISO } from '../kit/clock.ts'

type Row = TestCase & { requirementTitle: string; criterionText: string; last: TestResult | null; again: boolean; state: TestStatus | 'again' }

const NO_REQUIREMENT = 'No requirement'
const ORDER: readonly Row['state'][] = ['failed', 'again', 'blocked', 'untested', 'skipped', 'passed']
const stateLabel = (state: Row['state']): string => state === 'again' ? 'Ready to test again' : RESULT[state].label

const SORTS: Record<string, (a: Row, b: Row) => number> = {
  name: (a, b) => byText(a.title, b.title),
  key: (a, b) => byText(a.key, b.key),
  requirement: (a, b) => byText(a.requirementTitle, b.requirementTitle) || byText(a.criterionText, b.criterionText),
  criterion: (a, b) => byText(a.criterionText, b.criterionText),
  last: (a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || (b.last ? whenOf(b.last) : '').localeCompare(a.last ? whenOf(a.last) : ''),
  updated: (a, b) => (a.updatedAt ?? a.createdAt).localeCompare(b.updatedAt ?? b.createdAt),
}

const FIRST: First = { group: 'requirement', sort: { key: 'key', dir: 'asc' } }

export function TestCases({ project, open }: { project: Project; open: string | null }) {
  const cases = useRecords('testCases', project.id)
  const requirements = useRecords('requirements', project.id)
  const labels = useStore(s => s.labels)
  const opened = useStore(s => s.testCases?.find(one => one.key === open))
  const results = useResults()
  const orders = useOrders()
  const control = useListView('testCases', project.id, FIRST)
  const { view, set, filter, passes } = control
  const [picked, setPicked] = useState<string[]>([])
  const rows = useMemo(() => cases.map((one): Row => {
    const requirement = requirements.find(each => each.id === one.requirement)
    const last = lastOf(results, one.id)
    const again = readyAgain(last, orders)
    return { ...one, last, again, requirementTitle: requirement?.title ?? '', criterionText: criterionText(requirement?.criteria ?? [], one.criterion) ?? '', state: again ? 'again' : last?.status ?? 'untested' }
  }), [cases, requirements, results, orders])
  const shown = rows
    .filter(row => (!view.search.trim() || matches(view.search, row.title, row.key, row.requirementTitle, row.criterionText)) && passes('last', [row.state]) && passes('requirement', [row.requirement]) && passes('labels', row.labels.length ? row.labels : ['none']))
    .toSorted((a, b) => (SORTS[view.sort.key] ?? SORTS['key']!)(a, b) * (view.sort.dir === 'desc' ? -1 : 1))
  const columns = useMemo(() => ([
    { key: 'name', label: 'Name', sortable: true, render: row => <CellText trail={row.key}>{row.title}</CellText> },
    { key: 'requirement', label: 'Requirement', width: 200, sortable: true, foldBelow: 760, render: row => row.requirementTitle ? <CellText>{row.requirementTitle}</CellText> : <span className="tst-dim">None</span>,
      menu: row => ({ label: 'Requirement', search: true, items: requirementItems(requirements, row.requirement, link => editRecord('testCases', row.id, link)) }) },
    { key: 'criterion', label: 'Criterion', width: 240, sortable: true, foldBelow: 900, render: row => row.criterionText ? <CellText>{row.criterionText}</CellText> : <span className="tst-dim">{row.requirement ? 'All of it' : ''}</span>,
      menu: row => row.requirement ? { label: 'Criterion', items: criterionItems(requirements.find(one => one.id === row.requirement), row.criterion, criterion => editRecord('testCases', row.id, { criterion })) } : null },
    { key: 'labels', label: 'Labels', width: 170, foldBelow: 1040, render: row => <Labels ids={row.labels} /> },
    { key: 'last', label: 'Last result', width: 170, minWidth: 124, sortable: true, render: row => row.again ? <AgainTag /> : row.last ? <ResultTag status={row.last.status} /> : <span className="tst-dim">Never tested</span> },
    { key: 'updated', label: 'Updated', width: 96, sortable: true, foldBelow: 860, render: row => <span className="tst-dim">{dayText(row.updatedAt ?? row.createdAt)}</span> },
  ] satisfies RecordTableColumn<Row>[] as RecordTableColumn<Row>[]).filter(column => column.key !== 'requirement' || view.group !== 'requirement'), [requirements, view.group])

  const groups = view.group === 'requirement'
    ? [...requirements.map(one => ({ id: one.id, label: one.title })), { id: 'none', label: NO_REQUIREMENT }].map(group => ({ ...group, rows: shown.filter(row => (row.requirementTitle ? row.requirement : 'none') === group.id) }))
    : view.group === 'last' ? ORDER.map(state => ({ id: state, label: stateLabel(state), rows: shown.filter(row => row.state === state) })) : null
  const filled = groups?.filter(group => group.rows.length).map(group => ({
    ...group, rows: view.closed.includes(group.id) ? [] : group.rows, count: group.rows.length, keepEmpty: true, open: !view.closed.includes(group.id),
    onToggle: () => set({ closed: view.closed.includes(group.id) ? view.closed.filter(id => id !== group.id) : [...view.closed, group.id] }),
  }))
  const inOrder = (groups?.flatMap(group => group.rows) ?? shown).map(row => row.key)
  const at = open ? inOrder.indexOf(open) : -1
  const back = () => navigate(listPath('testCase', project.id))
  const step = (by: number) => { const next = inOrder[at + by]; if (at >= 0 && next) navigate(recordPath('testCase', next), { replace: true }) }
  useHotkey('j', () => step(1), { enabled: !!open })
  useHotkey('k', () => step(-1), { enabled: !!open })
  const chosen = shown.filter(row => picked.includes(row.id))
  const archive = () => {
    const ids = chosen.map(row => row.id)
    for (const id of ids) editRecord('testCases', id, { archivedAt: nowISO() })
    setPicked([])
    toast(ids.length === 1 ? '1 test case archived' : `${ids.length} test cases archived`, { action: 'Undo', onAction: () => { for (const id of ids) editRecord('testCases', id, { archivedAt: null }) } })
  }

  const list = !rows.length ? (
    <EmptyState variant="compact" illustration="issues" title="No test cases yet" text="A test case says what to do and what should happen, so anyone can check it the same way.">
      <Button kind="primary" onClick={() => openNewTestCase({ project: project.id })}>New test case</Button>
    </EmptyState>
  ) : (
    <>
      <ListTools label="Search test cases" control={control}
        display={[
          { id: 'group', label: 'Group by', icon: 'rows', value: view.group, onChange: group => set({ group }), options: [{ id: 'none', label: 'None' }, { id: 'requirement', label: 'Requirement' }, { id: 'last', label: 'Last result' }] },
          { id: 'sort', label: 'Sort by', icon: 'sortArrows', value: view.sort.key, direction: view.sort.dir, onDirectionChange: dir => set({ sort: { ...view.sort, dir } }), onChange: key => set({ sort: { ...view.sort, key } }),
            options: [{ id: 'key', label: 'ID' }, { id: 'name', label: 'Name' }, { id: 'requirement', label: 'Requirement' }, { id: 'last', label: 'Last result' }, { id: 'updated', label: 'Updated' }] },
        ]}
        filters={[
          filter('last', 'Last result', ORDER.map(state => ({ id: state, label: stateLabel(state), count: rows.filter(row => row.state === state).length })), 'facTests'),
          filter('requirement', 'Requirement', [...requirements.map(one => ({ id: one.id, label: one.title })), { id: 'none', label: NO_REQUIREMENT }], 'facRequirements'),
          filter('labels', 'Labels', [...labels.map(one => ({ id: one.id, label: one.name, iconNode: <span className="tst-dot" style={{ background: one.color }} /> })), { id: 'none', label: 'No label' }], 'tag'),
        ]} />
      <RecordTable<Row> fill label="Test cases" columns={columns} rows={shown} groups={filled ?? null} sort={view.sort} onSort={sort => set({ sort })} onSortClear={() => set({ sort: FIRST.sort })} layout={view.layout} onLayoutChange={layout => set({ layout })}
        openId={opened?.id ?? null} selectedIds={picked} onSelect={ids => setPicked(ids.map(String))} onRowClick={row => navigate(recordPath('testCase', row.key), { replace: !!open })}
        rowActions={row => [
          { id: 'run', label: 'Start a test run', icon: 'tstRuns', onSelect: () => openNewTestRun({ project: project.id, cases: [row.id] }) },
          { id: 'link', label: 'Copy link', icon: 'link', onSelect: () => copyWithToast(pageLink(recordPath('testCase', row.key)), 'Link copied') },
        ]}
        empty={<EmptyState variant="inline" title="No test case matches"><Button size="sm" onClick={control.clear}>Clear search and filters</Button></EmptyState>}
        footer={control.filtered ? `${shown.length} of ${rows.length} test cases` : rows.length === 1 ? '1 test case' : `${rows.length} test cases`} />
      <SelectionBar count={chosen.length} onClear={() => setPicked([])} actions={[
        { id: 'run', label: 'Start a test run', icon: 'tstRuns', onClick: () => { openNewTestRun({ project: project.id, cases: chosen.map(row => row.id) }); setPicked([]) } },
        { id: 'archive', label: 'Archive', icon: 'folder', onClick: archive },
      ]} />
    </>
  )
  return (
    <Sheet id="factory-tests" label={opened ? `${opened.key} ${opened.title}` : 'Test case'} onClose={back}
      record={opened ? <CaseRecord key={opened.id} testCase={opened} /> : null}
      head={<span className="type-id">{opened?.key}</span>}
      actions={opened && <>
        {at >= 0 && <Pager at={at} of={inOrder.length} onStep={step} />}
        <ActionMenu label="Test case options" items={[
          { id: 'link', label: 'Copy link', icon: 'link', onSelect: () => copyWithToast(pageLink(recordPath('testCase', opened.key)), 'Link copied') },
          { id: 'run', label: 'Start a test run', icon: 'tstRuns', onSelect: () => openNewTestRun({ project: project.id, cases: [opened.id] }) },
          ...requirements.filter(one => one.id === opened.requirement).map(one => ({ id: 'requirement', label: `Open ${one.key}`, icon: 'facRequirements', onSelect: () => navigate(recordPath('requirement', one.key)) })),
          ...(opened.archivedAt ? [] : [{ separator: true }, { id: 'archive', label: 'Archive', icon: 'folder', onSelect: () => archiveRecord('testCase', opened) }]),
        ]} />
      </>}>
      {list}
    </Sheet>
  )
}

