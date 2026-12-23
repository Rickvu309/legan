import { useMemo } from 'react'
import type { Project, TestRun } from '../../../../../shared/index.ts'
import { Button, CellText, EmptyState, RecordTable, copyWithToast, type RecordTableColumn } from '../../../design-system/index.ts'
import { pageLink } from '../../../lib/pageLink.ts'
import { navigate } from '../../../lib/router.ts'
import { dayText, recordPath } from '../kit/kinds.ts'
import { editRecord, useRecords } from '../kit/useEdits.ts'
import { ListTools } from './TestTools.tsx'
import { CountsBar, RunTag, doneText } from './marks.tsx'
import { casesIn, countsOf, doneOf, readyAgain, resultIn, runState, totalOf, type Counts, type RunState } from './model.ts'
import { openNewTestRun } from './NewTestRun.tsx'
import { useOrders, useResults } from './store.ts'
import { byText, matches, useListView, type First } from './view.ts'
import { nowISO } from '../kit/clock.ts'

type Row = TestRun & { counts: Counts; state: RunState; again: number }

const STATES: { id: RunState; label: string }[] = [{ id: 'running', label: 'In progress' }, { id: 'failed', label: 'Ended with failures' }, { id: 'passed', label: 'All passed' }, { id: 'ended', label: 'Ended' }]

const progress = (row: Row): number => doneOf(row.counts) / Math.max(1, totalOf(row.counts))

const SORTS: Record<string, (a: Row, b: Row) => number> = {
  name: (a, b) => byText(a.title, b.title),
  state: (a, b) => STATES.findIndex(one => one.id === a.state) - STATES.findIndex(one => one.id === b.state),
  results: (a, b) => progress(a) - progress(b),
  created: (a, b) => a.createdAt.localeCompare(b.createdAt),
  ended: (a, b) => (a.completedAt ?? '').localeCompare(b.completedAt ?? ''),
}

const COLUMNS: RecordTableColumn<Row>[] = [
  { key: 'name', label: 'Name', sortable: true, render: row => <CellText trail={row.key}>{row.title}</CellText> },
  { key: 'state', label: 'Status', width: 170, sortable: true, foldBelow: 620, render: row => <RunTag state={row.state} again={row.again > 0} /> },
  { key: 'results', label: 'Results', width: 230, minWidth: 124, sortable: true, render: row => <span className="tst-progress"><CountsBar counts={row.counts} /><span className="tst-long">{doneText(row.counts)}</span><span className="tst-short">{doneOf(row.counts)} of {totalOf(row.counts)}</span></span> },
  { key: 'created', label: 'Started', width: 96, sortable: true, foldBelow: 760, render: row => <span className="tst-dim">{dayText(row.createdAt)}</span> },
  { key: 'ended', label: 'Ended', width: 96, sortable: true, foldBelow: 860, render: row => <span className="tst-dim">{dayText(row.completedAt)}</span> },
]

const FIRST: First = { group: 'none', sort: { key: 'created', dir: 'desc' } }

export function TestRuns({ project }: { project: Project }) {
  const runs = useRecords('testRuns', project.id)
  const results = useResults()
  const orders = useOrders()
  const control = useListView('testRuns', project.id, FIRST)
  const { view, set, filter, passes } = control
  const rows = useMemo(() => runs.map((run): Row => {
    const counts = countsOf(run, results)
    return { ...run, counts, state: runState(run, counts), again: run.completedAt ? 0 : casesIn(run, results).filter(id => readyAgain(resultIn(results, run.id, id), orders)).length }
  }), [runs, results, orders])
  const shown = rows.filter(row => (!view.search.trim() || matches(view.search, row.title, row.key)) && passes('state', [row.state]))
    .toSorted((a, b) => (SORTS[view.sort.key] ?? SORTS['created']!)(a, b) * (view.sort.dir === 'desc' ? -1 : 1))
  if (!rows.length) {
    return (
      <EmptyState variant="compact" illustration="issues" title="No test runs yet" text="A test run is one session of testing, such as before a release. Pick the test cases, then record what happened.">
        <Button kind="primary" onClick={() => openNewTestRun({ project: project.id })}>New test run</Button>
      </EmptyState>
    )
  }
  return (
    <>
      <ListTools label="Search test runs" control={control}
        display={[{ id: 'sort', label: 'Sort by', icon: 'sortArrows', value: view.sort.key, direction: view.sort.dir, onDirectionChange: dir => set({ sort: { ...view.sort, dir } }), onChange: key => set({ sort: { ...view.sort, key } }),
          options: [{ id: 'created', label: 'Started' }, { id: 'name', label: 'Name' }, { id: 'state', label: 'Status' }, { id: 'results', label: 'Progress' }, { id: 'ended', label: 'Ended' }] }]}
        filters={[filter('state', 'Status', STATES.map(one => ({ ...one, count: rows.filter(row => row.state === one.id).length })), 'facTests')]} />
      <RecordTable<Row> fill label="Test runs" columns={COLUMNS} rows={shown} sort={view.sort} onSort={sort => set({ sort })} onSortClear={() => set({ sort: FIRST.sort })} layout={view.layout} onLayoutChange={layout => set({ layout })}
        onRowClick={row => navigate(recordPath('testRun', row.key))}
        rowActions={row => [
          { id: 'link', label: 'Copy link', icon: 'link', onSelect: () => copyWithToast(pageLink(recordPath('testRun', row.key)), 'Link copied') },
          { id: 'archive', label: 'Archive', icon: 'folder', onSelect: () => editRecord('testRuns', row.id, { archivedAt: nowISO() }) },
        ]}
        empty={<EmptyState variant="inline" title="No test run matches"><Button size="sm" onClick={control.clear}>Clear search and filters</Button></EmptyState>}
        footer={control.filtered ? `${shown.length} of ${rows.length} test runs` : rows.length === 1 ? '1 test run' : `${rows.length} test runs`} />
    </>
  )
}
