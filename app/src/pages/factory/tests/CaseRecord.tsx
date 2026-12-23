import type { TestCase, TestResult, TestRun } from '../../../../../shared/index.ts'
import { ActivityItem, ActivityTimeline, Button, Callout, PropertyList, PropertyRow, PropertySection, Textarea } from '../../../design-system/index.ts'
import { useDisplayPeople, useTime } from '../../../lib/presentation.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { whenText } from '../../../lib/when.ts'
import { dayText, recordPath } from '../kit/kinds.ts'
import { RecordBody, Section, Title, archiveRecord } from '../kit/RecordPage.tsx'
import { SaveNote, SaveProblem } from '../kit/SaveNote.tsx'
import { editRecord, useEdits, useRecords } from '../kit/useEdits.ts'
import { AgainTag, RESULT, ResultTag } from './marks.tsx'
import { lastOf, readyAgain, resultIn, type Orders } from './model.ts'
import { openNewTestRun } from './NewTestRun.tsx'
import { Labels, MenuRow, criterionItems, criterionText, requirementItems, useLabelItems } from './pickers.tsx'
import { StepsEditor } from './Steps.tsx'
import { runPath, useOrders, useResults } from './store.ts'

const NONE: never[] = []

export function CaseRecord({ testCase: saved }: { testCase: TestCase }) {
  const edits = useEdits('testCases', saved)
  const { value: testCase, edit } = edits
  const requirements = useRecords('requirements', testCase.project)
  const requirement = requirements.find(one => one.id === testCase.requirement)
  const criterion = criterionText(requirement?.criteria ?? [], testCase.criterion)
  const runs = useStore(s => s.testRuns) ?? NONE
  const results = useResults()
  const orders = useOrders()
  const last = lastOf(results, testCase.id)
  const again = readyAgain(last, orders)
  const fix = last?.workOrder ? orders.get(last.workOrder) : null
  const inRuns = runs.filter(run => run.project === testCase.project && !run.archivedAt && (run.cases.includes(testCase.id) || results.run(run.id).has(testCase.id))).toReversed()
  const openRun = inRuns.find(run => !run.completedAt)
  const test = openRun
    ? <Button kind={again ? 'primary' : 'secondary'} icon="tstRuns" onClick={() => navigate(runPath(openRun, testCase))}>{again ? 'Test again' : `Test in ${openRun.key}`}</Button>
    : <Button kind={again ? 'primary' : 'secondary'} icon="tstRuns" onClick={() => openNewTestRun({ project: testCase.project, cases: [testCase.id] })}>Start a test run</Button>
  const labelItems = useLabelItems(testCase.labels, labels => edit({ labels }))
  return (
    <div className="tst-record">
      <div className="tst-main">
        <Title label="Test case title" value={testCase.title} onChange={title => edit({ title })} />
        <SaveProblem edits={edits} recordKey={testCase.key} />
        {testCase.archivedAt && (
          <Callout size="sm" title={`${testCase.key} is archived`}><p>It’s hidden from the list. Its results are kept.</p><Button size="sm" onClick={() => editRecord('testCases', testCase.id, { archivedAt: null })}>Restore</Button></Callout>
        )}
        {again && fix && <Callout size="sm" icon="tstAgain" title="Ready to test again"><p>{fix.key} is delivered. The last result stays failed until someone tests it.</p></Callout>}
        <RecordBody id={testCase.id} value={testCase.body} placeholder="Why this is worth testing" onChange={body => edit({ body })} />
        <Section title="Before you start">
          <Textarea bare autoSize rows={1} className="tst-before" aria-label="Before you start" placeholder="Accounts, data and settings a tester needs" value={testCase.preconditions} onChange={e => edit({ preconditions: e.target.value })} />
        </Section>
        <Section title="Steps" count={testCase.steps.length}><StepsEditor value={testCase.steps} onChange={steps => edit({ steps })} /></Section>
        <Section title="Results" count={inRuns.length}>
          {!inRuns.length && <p className="tst-none">Not tested yet. Results show here, one line for each test run.</p>}
          <ul className="tst-history">{inRuns.map(run => <RunLine key={run.id} run={run} testCase={testCase} result={resultIn(results, run.id, testCase.id)} orders={orders} />)}</ul>
        </Section>
        <CaseActivity testCase={saved} runs={runs} />
      </div>
      <aside className="tst-side" aria-label="Test case details">
        <div className="tst-next">{test}<SaveNote edits={edits} /></div>
        <PropertyList>
          <PropertySection title="Properties">
            <PropertyRow icon="facTests" label="Last result">{again ? <AgainTag /> : last ? <ResultTag status={last.status} /> : 'Never tested'}</PropertyRow>
            <MenuRow icon="facRequirements" label="Requirement" placeholder="Add requirement" search width={340} items={requirementItems(requirements, testCase.requirement, link => edit(link))}>{requirement?.title}</MenuRow>
            {!!requirement?.criteria.length && <MenuRow icon="check" label="Criterion" placeholder="Choose a criterion" width={380} tip={criterion ?? undefined} items={criterionItems(requirement, testCase.criterion, id => edit({ criterion: id }))}>{criterion}</MenuRow>}
            <MenuRow icon="tag" label="Labels" placeholder="Add labels" search items={labelItems}>{testCase.labels.length ? <Labels ids={testCase.labels} /> : null}</MenuRow>
          </PropertySection>
          <PropertySection>
            {requirement && <PropertyRow icon="arrowRight" onClick={() => navigate(recordPath('requirement', requirement.key))}>Open {requirement.key}</PropertyRow>}
            {!testCase.archivedAt && <PropertyRow icon="folder" onClick={() => archiveRecord('testCase', testCase)}>Archive</PropertyRow>}
          </PropertySection>
        </PropertyList>
      </aside>
    </div>
  )
}

function RunLine({ run, testCase, result, orders }: { run: TestRun; testCase: TestCase; result: TestResult | null; orders: Orders }) {
  const name = useDisplayPeople().find(one => one.id === result?.by)?.name
  const fix = result?.workOrder ? orders.get(result.workOrder) : null
  return (
    <li>
      <button type="button" className="tst-line" onClick={() => navigate(runPath(run, testCase))}>
        <span className="tst-line-tag"><ResultTag status={result?.status ?? 'untested'} /></span>
        <span className="tst-line-name">{run.title}</span>
        <span className="tst-line-end">{[fix?.key, name, dayText(result?.at ?? run.createdAt)].filter(Boolean).join(' · ')}</span>
      </button>
    </li>
  )
}

function CaseActivity({ testCase, runs }: { testCase: TestCase; runs: readonly TestRun[] }) {
  const time = useTime()
  const me = useStore(s => s.session.me)
  const orders = useOrders()
  const results = useResults().case(testCase.id)
  const people = useDisplayPeople()
  const nameOf = (id: string) => people.find(one => one.id === id)?.name ?? 'Someone'
  const said = (one: TestResult): string => {
    const where = runs.find(run => run.id === one.run)?.key ?? 'a deleted run'
    const fix = one.workOrder ? orders.get(one.workOrder)?.key : null
    if (one.status === 'untested') return `cleared the result in ${where}`
    return `recorded ${RESULT[one.status].label.toLowerCase()} in ${where}${fix ? `, fixed by ${fix}` : ''}`
  }
  return (
    <ActivityTimeline className="tst-activity">
      <ActivityItem actor={me} actorName={nameOf(me)} action="created the test case" time={time(whenText(testCase.createdAt))} />
      {results.toReversed().map(one => <ActivityItem key={one.id} actor={one.by} actorName={nameOf(one.by)} action={said(one)} time={time(whenText(one.at))} />)}
    </ActivityTimeline>
  )
}
