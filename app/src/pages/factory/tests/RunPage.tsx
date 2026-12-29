import { useMemo, useState } from 'react'
import type { PullRequest, TestCase, TestResult, TestRun, TestStatus, WorkOrder } from '../../../../../shared/index.ts'
import { ActionMenu, Button, Callout, CellText, EmptyState, NothingFound, Icon, RecordTable, Sheet, confirmDialog, toast, useHotkey, listCount, type RecordTableColumn } from '../../../design-system/index.ts'
import { useDisplayPeople, useTime } from '../../../lib/presentation.ts'
import { hrefTo, navigate } from '../../../lib/router.ts'
import { getState, useStore } from '../../../lib/store.ts'
import { newRequestId } from '../../../lib/remote/index.ts'
import { factoryApi } from '../api.ts'
import { byText } from '../kit/byText.ts'
import { recordPath } from '../kit/kinds.ts'
import { StageMark, stageOf, useOrderWords } from '../kit/marks.tsx'
import { recordMenu, useCopyKeys } from '../kit/recordMenu.ts'
import { Title, archiveRecord } from '../kit/RecordPage.tsx'
import { reviewPath } from '../review/paths.ts'
import { SaveNote, SaveProblem } from '../kit/SaveNote.tsx'
import { editRecord, useEdits } from '../kit/useEdits.ts'
import { Pager } from './Pager.tsx'
import { CASES, TestTools } from './TestTools.tsx'
import { CountsBar, RESULT, Standing, RunTag, TO_CONFIRM, confirmText, countsText, doneText, shownLabel, type Shown } from './marks.tsx'
import { useMayTest } from '../target/mayBuild.ts'
import { askOf, isActive } from './agentRun.ts'
import { attemptName } from './attempts.ts'
import { AgentState, RunWithAgent } from './RunWithAgent.tsx'
import { asRecorded, STATUSES, casesIn, countsOf, csvOf, nextToTest, passesToConfirm, readyAgain, resultIn, runState, toConfirmIn, totalOf, waitingFor, whenOf } from './model.ts'
import { openAddCases, openNewTestRun } from './NewTestRun.tsx'
import { record, startDraft } from './recording.ts'
import { ResultRecord } from './ResultRecord.tsx'
import { leftToSend, useRunUnsent } from './sending.ts'
import { AGENT, runPath, useCases, useOrders, useResults, useTester } from './store.ts'
import { matches, useRunView, type First } from './view.ts'
import { nowISO, whenText } from '../kit/clock.ts'

type Row = { id: string; testCase: TestCase; result: TestResult | null; toConfirm: TestResult | null; shown: TestResult | null; again: boolean; waiting: PullRequest | null; state: Shown; by: string; at: string; fix: WorkOrder | null }

const ORDER: readonly Row['state'][] = ['again', 'waiting', 'confirm', 'untested', 'failed', 'blocked', 'skipped', 'passed']

const SORTS: Record<string, (a: Row, b: Row) => number> = {
  name: (a, b) => byText(a.testCase.title, b.testCase.title),
  state: (a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state),
  by: (a, b) => byText(a.by, b.by),
  at: (a, b) => (a.shown ? whenOf(a.shown) : '').localeCompare(b.shown ? whenOf(b.shown) : ''),
}

const KEY = 44
const FIRST: First = { group: 'none', sort: { key: 'order', dir: 'asc' } }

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
  useCopyKeys('testRun', run.key)
  const cases = useCases(run.project)
  const results = useResults()
  const orders = useOrders()
  const people = useDisplayPeople()
  const tester = useTester()
  const time = useTime()
  const { waiting: unsent, refused } = useRunUnsent(run.id)
  const control = useRunView(run.id, FIRST)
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
    const toConfirm = running || !result ? toConfirmIn(results, run.id, id) : null
    const shown = result ?? toConfirm
    const again = running && readyAgain(result, orders)
    const waiting = running ? waitingFor(result, orders) : null
    return [{ id, testCase, result, toConfirm, shown, again, waiting, state: again ? 'again' : waiting ? 'waiting' : result?.status ?? (toConfirm ? 'confirm' : 'untested'), by: shown ? tester(shown).name : '', at: !shown ? '' : unsent.some(one => one.id === shown.id) ? 'Not sent yet' : time(whenText(whenOf(shown))), fix: result?.workOrder ? orders.get(result.workOrder) ?? null : null }]
  }), [run, running, results, cases, orders, tester, time, unsent])
  const shown = rows.filter(row => (!view.search.trim() || matches(view.search, row.testCase.title, row.testCase.key, row.result?.note)) && passes('state', [row.state]) && passes('by', [row.shown ? tester(row.shown).id : null]))
  const sorted = SORTS[view.sort.key] ? shown.toSorted((a, b) => SORTS[view.sort.key]!(a, b) * (view.sort.dir === 'desc' ? -1 : 1)) : shown
  const groups = view.group === 'state' ? ORDER.map(one => ({ id: one, label: shownLabel(one), rows: sorted.filter(row => row.state === one) })).filter(group => group.rows.length) : null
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

  const orderWords = useOrderWords()
  const anyFix = rows.some(row => row.fix)
  const anyResult = rows.some(row => row.shown)
  const unconfirmed = running ? passesToConfirm(run, results).length : 0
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
      { key: 'name', label: 'Name', sortable: true, fit: row => [row.testCase.title, KEY], render: row => <CellText trail={row.testCase.key}>{row.testCase.title}</CellText> },
      { key: 'state', label: 'Result', width: 164, minWidth: 124, sortable: true, render: row => <Standing last={asRecorded(row.result, row.toConfirm)} again={row.again} waiting={row.waiting} />,
        ...(running && { menu: (row: Row) => ({ label: 'Result', items: STATUSES.filter(status => status !== 'untested' || row.result).map(status => ({ id: status, label: status === 'untested' ? 'Clear result' : RESULT[status].label, icon: RESULT[status].icon, checked: row.result?.status === status, radio: true, onSelect: () => pick(row, status) })) }) }) },
      { key: 'by', label: 'Tested by', width: 130, sortable: true, foldBelow: 780, fit: row => [row.by ?? ''], render: row => row.by ? <CellText>{row.by}</CellText> : null },
      { key: 'at', label: 'When', width: 150, sortable: true, foldBelow: 960, fit: row => [row.at ?? ''], render: row => <span className="tst-dim">{row.at}</span> },
      { key: 'fix', label: 'Fix', width: 160, foldBelow: 700, render: row => row.fix && <span className="tst-fix"><StageMark stage={row.fix.stage} /><CellText>{`${row.fix.key} ${orderWords(row.fix, stageOf(row.fix.stage).words)}`}</CellText></span> },
    ]
    return all.filter(({ key }) => key === 'fix' ? anyFix : key === 'by' || key === 'at' ? anyResult : true)
  }, [run, orders, running, anyFix, anyResult, orderWords])

  const end = async () => {
    const kept = await leftToSend(run.id)
    if (kept) return void toast(kept === 1 ? '1 result isn’t sent yet' : `${kept} results aren’t sent yet`, { tone: 'error' })
    const left = counts.untested
    const sure = await confirmDialog({
      title: `End ${run.title}?`, confirm: 'End run',
      body: <><p>{countsText(counts)}.</p><p>{left ? `${left === 1 ? '1 test case has' : `${left} test cases have`} no result and will stay untested. ` : ''}{unconfirmed ? `${unconfirmed === 1 ? '1 pass by the agent isn’t' : `${unconfirmed} passes by the agent aren’t`} confirmed and won’t count. ` : ''}{run.agentRun && isActive(run.agentRun) ? 'The agent stops testing. ' : ''}Results can’t change after a run ends. You can reopen it from its menu.</p></>,
    })
    if (!sure) return
    editRecord('testRuns', run.id, { completedAt: nowISO(), completedBy: getState().session.me })
    const { agentRun } = getState().testRuns?.find(one => one.id === run.id) ?? run
    if (agentRun && isActive(agentRun)) factoryApi().agentRun(run.id, { requestId: newRequestId('agent'), act: 'stop' }).catch(() => {})
  }
  const again = () => openNewTestRun({ project: run.project, attempt: run.attempt, cases: rows.filter(row => row.result?.status !== 'passed').map(row => row.id) })
  const attempt = useStore(s => run.attempt ? s.workAttempts?.find(one => one.id === run.attempt) : undefined)
  const built = attempt && orders.get(attempt.order)
  const mayTest = useMayTest()
  const [gone, setGone] = useState<{ attempt: string; message: string } | null>(null)
  const ask = mayTest && attempt?.evidence?.head && built ? askOf(run, cases, results) : null
  const nameOf = (id: string) => people.find(one => one.id === id)?.name ?? ''
  const back = () => navigate(runPath(run))

  return (
    <Sheet id="factory-run" label={current ? `${current.testCase.key} ${current.testCase.title}` : 'Result'} onClose={back}
      record={current ? <ResultRecord key={current.id} run={run} testCase={current.testCase} result={current.result} toConfirm={current.toConfirm} again={current.again} waiting={current.waiting} /> : null}
      head={current && <a className="type-id tst-key" href={hrefTo(recordPath('testCase', current.testCase.key))}>{current.testCase.key}</a>}
      actions={current && at >= 0 && <Pager at={at} of={inOrder.length} onStep={step} />}>
      <header className="tst-run">
        <div className="tst-run-top">
          <div className="tst-run-title"><Title className="tst-title" label="Test run title" value={run.title} onChange={title => edits.edit({ title })} /></div>
          <div className="tst-run-acts">
            {next && <Button kind="primary" kbd="T" onClick={goNext}>{counts.untested === total ? 'Start testing' : counts.untested ? 'Continue testing' : 'Test again'}</Button>}
            {ask && attempt && built && <RunWithAgent run={run} attempt={attempt} order={built} ask={ask} removed={message => setGone(message ? { attempt: attempt.id, message } : null)} />}
            {running && !next && total > 0 && <Button kind="primary" onClick={() => void end()}>End run</Button>}
            {!running && counts.passed < total && <Button onClick={again}>Test the rest again</Button>}
            <ActionMenu label={`More for ${run.key}`} width={240} items={recordMenu({ kind: 'testRun', record: run, open: true, archive: run.archivedAt ? null : () => archiveRecord('testRun', run), own: [
              ...(running ? [{ id: 'add', label: 'Add test cases…', icon: 'plus', onSelect: () => openAddCases(run, ids) }] : []),
              { id: 'csv', label: 'Export as CSV', icon: 'tstExport', onSelect: () => saveCsv(run, csvOf(run, results, cases, { status: Object.fromEntries(STATUSES.map(status => [status, RESULT[status].label])) as Record<TestStatus, string>, toConfirm: TO_CONFIRM, person: one => tester(one).name })) },
              running ? { id: 'end', label: 'End run…', icon: 'check', onSelect: () => void end() } : { id: 'reopen', label: 'Reopen run', icon: 'tstAgain', onSelect: () => { editRecord('testRuns', run.id, { completedAt: null, completedBy: null }); toast(`${run.key} is open again`) } },
            ] })} />
          </div>
        </div>
        {ask && gone && gone.attempt === attempt?.id && <p className="tst-hint" role="alert">{gone.message}</p>}
        <div className="tst-run-facts">
          <RunTag state={state} again={rows.some(row => row.again)} />
          {attempt && built && <a className="tst-attempt" href={hrefTo(reviewPath(built.key, attempt.n))}>{attemptName({ key: built.key, n: attempt.n })}</a>}
          <CountsBar counts={counts} />
          <span className="tst-run-done">{doneText(counts)}</span>
          <ul className="tst-counts">
            {STATUSES.filter(status => counts[status]).map(status => <li key={status} data-status={status}><Icon name={RESULT[status].icon} />{counts[status]} {RESULT[status].label.toLowerCase()}</li>)}
          </ul>
          {unconfirmed > 0 && <span className="tst-dim">{confirmText(unconfirmed)}</span>}
          {run.completedAt && <span className="tst-dim">Ended {time(whenText(run.completedAt, { mid: true }))}{run.completedBy && nameOf(run.completedBy) ? ` by ${nameOf(run.completedBy)}` : ''}</span>}
          {unsent.length > 0 && <span className="tst-dim">{unsent.length === 1 ? '1 result isn’t sent yet' : `${unsent.length} results aren’t sent yet`}</span>}
          {refused.length > 0 && <a className="tst-unrecorded" href={hrefTo(runPath(run, cases.get(refused[0]!.result.case)))}>{refused.length === 1 ? '1 result wasn’t recorded' : `${refused.length} results weren’t recorded`}</a>}
          <SaveNote edits={edits} />
        </div>
        {run.agentRun && <AgentState run={run} agentRun={run.agentRun} cases={cases} results={results} />}
        <SaveProblem edits={edits} recordKey={run.key} />
        {run.archivedAt && <Callout size="sm" title={`${run.key} is archived`}><p>It’s hidden from the list. Its results are kept.</p><Button size="sm" onClick={() => editRecord('testRuns', run.id, { archivedAt: null })}>Restore</Button></Callout>}
      </header>
      {total === 0 ? (
        <EmptyState variant="compact" title="No test cases in this run" text="Add the test cases you want to check in this session."><Button kind="primary" onClick={() => openAddCases(run, ids)}>Add test cases</Button></EmptyState>
      ) : <>
        <TestTools noun={CASES} control={control} count={shown.length} total={rows.length}
          display={[
            { id: 'group', label: 'Group by', icon: 'rows', value: view.group, onChange: group => set({ group }), options: [{ id: 'none', label: 'None' }, { id: 'state', label: 'Result' }] },
            { id: 'sort', label: 'Sort by', icon: 'sortArrows', value: view.sort.key, direction: view.sort.dir, onDirectionChange: dir => set({ sort: { ...view.sort, dir } }), onChange: key => set({ sort: { ...view.sort, key } }),
              options: [{ id: 'order', label: 'Order in the run' }, { id: 'name', label: 'Name' }, { id: 'state', label: 'Result' }, { id: 'by', label: 'Tested by' }, { id: 'at', label: 'When' }] },
          ]}
          filters={[
            filter('state', 'Result', ORDER.map(one => ({ id: one, label: shownLabel(one), count: rows.filter(row => row.state === one).length })), 'facTests'),
            filter('by', 'Tested by', [...people.filter(one => one.id !== AGENT.id), AGENT].filter(one => rows.some(row => row.shown && tester(row.shown).id === one.id)).map(one => ({ id: one.id, label: one.name })), 'person'),
          ]} />
        <RecordTable<Row> ruled fill label="Results" columns={columns} rows={sorted} groups={groups} sort={view.sort} onSort={sort => set({ sort })} onSortClear={() => set({ sort: FIRST.sort })} layout={view.layout} onLayoutChange={layout => set({ layout })}
          openId={current?.id ?? null} onRowClick={row => go(row, !!current)}
          empty={<NothingFound noun={CASES} onClear={control.clear} />}
          footer={listCount(shown.length, rows.length, CASES)} />
      </>}
    </Sheet>
  )
}
