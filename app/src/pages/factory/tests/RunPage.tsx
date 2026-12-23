import { useMemo } from 'react'
import type { TestCase, TestResult, TestRun, TestStatus, WorkOrder } from '../../../../../shared/index.ts'
import { Button, Callout, CellText, EmptyState, Icon, IconButton, Menu, RecordTable, Sheet, confirmDialog, copyWithToast, toast, useHotkey, usePopover, type RecordTableColumn } from '../../../design-system/index.ts'
import { pageLink } from '../../../lib/pageLink.ts'
import { useDisplayPeople, useTime } from '../../../lib/presentation.ts'
import { hrefTo, navigate } from '../../../lib/router.ts'
import { getState, useStore } from '../../../lib/store.ts'
import { whenText } from '../../../lib/when.ts'
import { recordPath } from '../kit/kinds.ts'
import { StageMark, stageOf } from '../kit/marks.tsx'
import { Title, archiveRecord } from '../kit/RecordPage.tsx'
import { SaveNote, SaveProblem } from '../kit/SaveNote.tsx'
import { editRecord, useEdits } from '../kit/useEdits.ts'
import { ListTools, Pager } from './ListTools.tsx'
import { AgainTag, CountsBar, RESULT, ResultTag, RunTag, countsText, doneText } from './marks.tsx'
import { STATUSES, casesIn, countsOf, csvOf, nextToTest, readyAgain, resultIn, runState, totalOf } from './model.ts'
import { openAddCases, openNewTestRun } from './NewTestRun.tsx'
import { record, startDraft } from './recording.ts'
import { ResultRecord } from './ResultRecord.tsx'
import { runPath, useCases, useOrders, useResults, useTester } from './store.ts'
import { byText, matches, useView } from './view.ts'

type Row = { id: string; testCase: TestCase; result: TestResult | null; again: boolean; state: TestStatus | 'again'; by: string; at: string; fix: WorkOrder | null }

const ORDER: readonly Row['state'][] = ['again', 'untested', 'failed', 'blocked', 'skipped', 'passed']
const stateLabel = (state: Row['state']): string => state === 'again' ? 'Ready to test again' : RESULT[state].label

const SORTS: Record<string, (a: Row, b: Row) => number> = {
  name: (a, b) => byText(a.testCase.title, b.testCase.title),
  state: (a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state),
  by: (a, b) => byText(a.by, b.by),
  at: (a, b) => (a.result?.recordedAt ?? '').localeCompare(b.result?.recordedAt ?? ''),
}

export function RunPage({ runKey, open }: { runKey: string; open: string | null }) {
  const run = useStore(s => s.testRuns?.find(one => one.key === runKey))
  return run ? <Run run={run} open={open} /> : null
}

function saveCsv(run: TestRun, text: string): void {
  const url = URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `${run.key}.csv`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Run({ run: saved, open }: { run: TestRun; open: string | null }) {
  const edits = useEdits('testRuns', saved)
  const run = edits.value
  const cases = useCases(run.project)
  const results = useResults()
  const orders = useOrders()
  const people = useDisplayPeople()
  const tester = useTester()
  const time = useTime()
  const control = useView(`${run.id}:results`, { group: 'none', sort: { key: 'order', dir: 'asc' } })
  const { view, set, filter, passes } = control
  const counts = countsOf(run, results)
  const total = totalOf(counts)
  const state = runState(run, counts)
  const running = !run.completedAt
  const ids = casesIn(run, results)
  const rows = useMemo(() => casesIn(run, results).flatMap((id): Row[] => {
    const testCase = cases.get(id)
    if (!testCase) return []
    const result = resultIn(results, run.id, id)
    const again = running && readyAgain(result, orders)
    return [{ id, testCase, result, again, state: again ? 'again' : result?.status ?? 'untested', by: result ? tester(result).name : '', at: result ? time(whenText(result.recordedAt)) : '', fix: result?.workOrder ? orders.get(result.workOrder) ?? null : null }]
  }), [run, running, results, cases, orders, tester, time])
  const shown = rows.filter(row => (!view.search.trim() || matches(view.search, row.testCase.title, row.testCase.key, row.result?.note)) && passes('state', [row.state]) && passes('by', [row.result ? tester(row.result).id : null]))
  const sorted = SORTS[view.sort.key] ? shown.toSorted((a, b) => SORTS[view.sort.key]!(a, b) * (view.sort.dir === 'desc' ? -1 : 1)) : shown
  const groups = view.group === 'state' ? ORDER.map(one => ({ id: one, label: stateLabel(one), rows: sorted.filter(row => row.state === one) })).filter(group => group.rows.length) : null
  const inOrder = groups?.flatMap(group => group.rows) ?? sorted
  const current = rows.find(row => row.testCase.key === open) ?? null
  const at = current ? inOrder.findIndex(row => row.id === current.id) : -1
  const go = (row: Row | undefined, replace = true) => { if (row) navigate(runPath(run, row.testCase), { replace }) }
  const step = (by: number) => { if (at >= 0) go(inOrder[at + by]) }
  useHotkey('j', () => step(1), { enabled: !!current })
  useHotkey('k', () => step(-1), { enabled: !!current })
  const next = running ? nextToTest(run, results, orders) : null
  const goNext = () => go(rows.find(row => row.id === next), false)
  useHotkey('t', goNext, { enabled: !current && !!next })
  const menu = usePopover<HTMLButtonElement>()

  const anyFix = rows.some(row => row.fix)
  const anyResult = rows.some(row => row.result)
  const columns = useMemo((): RecordTableColumn<Row>[] => {
    const pick = (row: Row, status: TestStatus) => {
      if (status === 'passed' || status === 'untested') {
        record(run, row.testCase, { status }, orders, { stay: true })
        return
      }
      startDraft(run.id, row.id, status)
      navigate(runPath(run, row.testCase))
    }
    const all: RecordTableColumn<Row>[] = [
      { key: 'name', label: 'Name', sortable: true, render: row => <CellText trail={row.testCase.key}>{row.testCase.title}</CellText> },
      { key: 'state', label: 'Result', width: 170, minWidth: 124, sortable: true, render: row => row.again ? <AgainTag /> : <ResultTag status={row.state as TestStatus} />,
        ...(running && { menu: (row: Row) => ({ label: 'Result', items: STATUSES.filter(status => status !== 'untested' || row.result).map(status => ({ id: status, label: status === 'untested' ? 'Clear result' : RESULT[status].label, icon: RESULT[status].icon, checked: row.result?.status === status, radio: true, onSelect: () => pick(row, status) })) }) }) },
      { key: 'by', label: 'Tested by', width: 130, sortable: true, foldBelow: 780, render: row => row.by ? <CellText>{row.by}</CellText> : null },
      { key: 'at', label: 'When', width: 150, sortable: true, foldBelow: 960, render: row => <span className="tst-dim">{row.at}</span> },
      { key: 'fix', label: 'Fix', width: 160, foldBelow: 700, render: row => row.fix && <span className="tst-fix"><StageMark stage={row.fix.stage} /><CellText>{`${row.fix.key} ${stageOf(row.fix.stage).words}`}</CellText></span> },
    ]
    return all.filter(({ key }) => key === 'fix' ? anyFix : key === 'by' || key === 'at' ? anyResult : true)
  }, [run, orders, running, anyFix, anyResult])

  const end = async () => {
    const left = counts.untested
    const sure = await confirmDialog({
      title: `End ${run.key}?`, confirm: 'End run',
      body: <><p>{countsText(counts)}.</p><p>{left ? `${left === 1 ? '1 test case has' : `${left} test cases have`} no result and will stay untested. ` : ''}Results can’t change after a run ends. You can reopen it from its menu.</p></>,
    })
    if (sure) editRecord('testRuns', run.id, { completedAt: new Date().toISOString(), completedBy: getState().session.me })
  }
  const again = () => openNewTestRun({ project: run.project, cases: rows.filter(row => row.result?.status !== 'passed').map(row => row.id) })
  const nameOf = (id: string) => people.find(one => one.id === id)?.name ?? ''
  const back = () => navigate(runPath(run))

  return (
    <Sheet id="factory-run" label={current ? `${current.testCase.key} ${current.testCase.title}` : 'Result'} onClose={back}
      record={current ? <ResultRecord key={current.id} run={run} testCase={current.testCase} result={current.result} again={current.again} /> : null}
      head={current && <a className="type-id tst-key" href={hrefTo(recordPath('testCase', current.testCase.key))}>{current.testCase.key}</a>}
      actions={current && at >= 0 && <Pager at={at} of={inOrder.length} onStep={step} />}>
      <header className="tst-run">
        <div className="tst-run-top">
          <div className="tst-run-title"><Title className="tst-title" label="Test run title" value={run.title} onChange={title => edits.edit({ title })} /></div>
          <div className="tst-run-acts">
            {next && <Button kind="primary" kbd="T" onClick={goNext}>{counts.untested === total ? 'Start testing' : counts.untested ? 'Continue testing' : 'Test again'}</Button>}
            {running && !next && total > 0 && <Button kind="primary" onClick={() => void end()}>End run</Button>}
            {!running && counts.passed < total && <Button onClick={again}>Test the rest again</Button>}
            <IconButton ref={menu.ref} icon="more" label="Test run options" aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle} />
          </div>
        </div>
        <div className="tst-run-facts">
          <RunTag state={state} again={rows.some(row => row.again)} />
          <CountsBar counts={counts} />
          <span className="tst-run-done">{doneText(counts)}</span>
          <ul className="tst-counts">
            {STATUSES.filter(status => counts[status]).map(status => <li key={status} data-status={status}><Icon name={RESULT[status].icon} />{counts[status]} {RESULT[status].label.toLowerCase()}</li>)}
          </ul>
          {run.completedAt && <span className="tst-dim">Ended {time(whenText(run.completedAt, { mid: true }))}{run.completedBy && nameOf(run.completedBy) ? ` by ${nameOf(run.completedBy)}` : ''}</span>}
          <SaveNote edits={edits} />
        </div>
        <SaveProblem edits={edits} recordKey={run.key} />
        {run.archivedAt && <Callout size="sm" title={`${run.key} is archived`}><p>It’s hidden from the list. Its results are kept.</p><Button size="sm" onClick={() => editRecord('testRuns', run.id, { archivedAt: null })}>Restore</Button></Callout>}
      </header>
      {menu.open && (
        <Menu anchor={menu.anchor} onClose={menu.close} align="end" width={240} label="Test run options" items={[
          ...(running ? [{ id: 'add', label: 'Add test cases…', icon: 'plus', onSelect: () => openAddCases(run, ids) }] : []),
          { id: 'csv', label: 'Export as CSV', icon: 'fileDownload', onSelect: () => saveCsv(run, csvOf(run, results, cases, { status: Object.fromEntries(STATUSES.map(status => [status, RESULT[status].label])) as Record<TestStatus, string>, person: one => tester(one).name })) },
          { id: 'link', label: 'Copy link', icon: 'link', onSelect: () => copyWithToast(pageLink(recordPath('testRun', run.key)), 'Link copied') },
          { separator: true },
          running ? { id: 'end', label: 'End run…', icon: 'check', onSelect: () => void end() } : { id: 'reopen', label: 'Reopen run', icon: 'tstAgain', onSelect: () => { editRecord('testRuns', run.id, { completedAt: null, completedBy: null }); toast(`${run.key} is open again`) } },
          ...(run.archivedAt ? [] : [{ id: 'archive', label: 'Archive', icon: 'folder', onSelect: () => archiveRecord('testRun', run) }]),
        ]} />
      )}
      {total === 0 ? (
        <EmptyState variant="compact" title="No test cases in this run" text="Add the test cases you want to check in this session."><Button kind="primary" onClick={() => openAddCases(run, ids)}>Add test cases</Button></EmptyState>
      ) : <>
        <ListTools label="Search this run" control={control}
          display={[
            { id: 'group', label: 'Group by', icon: 'rows', value: view.group, onChange: group => set({ group }), options: [{ id: 'none', label: 'None' }, { id: 'state', label: 'Result' }] },
            { id: 'sort', label: 'Sort by', icon: 'sortArrows', value: view.sort.key, direction: view.sort.dir, onDirectionChange: dir => set({ sort: { ...view.sort, dir } }), onChange: key => set({ sort: { ...view.sort, key } }),
              options: [{ id: 'order', label: 'Order in the run' }, { id: 'name', label: 'Name' }, { id: 'state', label: 'Result' }, { id: 'by', label: 'Tested by' }, { id: 'at', label: 'When' }] },
          ]}
          filters={[
            filter('state', 'Result', ORDER.map(one => ({ id: one, label: stateLabel(one), count: rows.filter(row => row.state === one).length })), 'facTests'),
            filter('by', 'Tested by', people.filter(one => rows.some(row => row.result && tester(row.result).id === one.id)).map(one => ({ id: one.id, label: one.name })), 'person'),
          ]} />
        <RecordTable<Row> fill label="Results" columns={columns} rows={sorted} groups={groups} sort={view.sort} onSort={sort => set({ sort })} layout={view.layout} onLayoutChange={layout => set({ layout })}
          openId={current?.id ?? null} onRowClick={row => go(row, !!current)}
          empty={<EmptyState variant="inline" title="No result matches"><Button size="sm" onClick={control.clear}>Clear search and filters</Button></EmptyState>}
          footer={control.filtered ? `${shown.length} of ${rows.length} test cases` : rows.length === 1 ? '1 test case' : `${rows.length} test cases`} />
      </>}
    </Sheet>
  )
}
