import type { TestCase, TestResult, TestRun } from '../../../../../shared/index.ts'
import { Button, Callout, PropertyList, PropertyRow, PropertySection, Textarea } from '../../../design-system/index.ts'
import { hrefTo, navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { useFreshPulls } from '../delivery/useFreshPulls.ts'
import { alsoOf, proofOf } from '../caseLinks.ts'
import { dayText } from '../kit/kinds.ts'
import { useCopyKeys } from '../kit/recordMenu.ts'
import { RecordBody, Section, Title } from '../kit/RecordPage.tsx'
import { SaveNote, SaveProblem } from '../kit/SaveNote.tsx'
import { editRecord, useEdits, useRecords } from '../kit/useEdits.ts'
import { CaseActivity } from './CaseActivity.tsx'
import { Awaiting, Standing } from './marks.tsx'
import { asRecorded, readyAgain, resultIn, toConfirmIn, type Orders, waitingFor, whenOf } from './model.ts'
import { openNewTestRun } from './NewTestRun.tsx'
import { Labels, MenuRow, NamedRow, PROOF, criterionItems, criterionText, proofItems, requirementItems, secondItems, useLabelItems } from './pickers.tsx'
import { StepsEditor } from './CaseSteps.tsx'
import { runPath, useLast, useOrders, useResults, useTester } from './store.ts'

const NONE: never[] = []

export function CaseRecord({ testCase: saved }: { testCase: TestCase }) {
  const edits = useEdits('testCases', saved)
  useCopyKeys('testCase', saved.key)
  const { value: testCase, edit } = edits
  const requirements = useRecords('requirements', testCase.project)
  const requirement = requirements.find(one => one.id === testCase.requirement)
  const criterion = criterionText(requirement?.criteria ?? [], testCase.criterion)
  const also = alsoOf(testCase)
  const second = criterionText(requirements.find(one => one.id === also?.requirement)?.criteria ?? [], also?.criterion ?? null)
  const proof = proofOf(testCase)
  const runs = useStore(s => s.testRuns) ?? NONE
  const results = useResults()
  const orders = useOrders()
  const standing = useLast(testCase.project)(testCase)
  const last = standing.result
  const again = readyAgain(last, orders)
  const waiting = waitingFor(last, orders)
  useFreshPulls(last?.status === 'failed' && last.workOrder ? [last.workOrder] : NONE)
  const fix = last?.workOrder ? orders.get(last.workOrder) : null
  const inRuns = runs.filter(run => run.project === testCase.project && (run.cases.includes(testCase.id) || results.run(run.id).has(testCase.id))).toReversed()
  const openRun = inRuns.find(run => !run.completedAt && !run.archivedAt)
  const open = testCase.steps.filter(one => !one.expected.trim()).length
  const past = inRuns.map(run => ({ run, result: resultIn(results, run.id, testCase.id), toConfirm: toConfirmIn(results, run.id, testCase.id) })).filter(one => one.result || one.toConfirm || (!one.run.completedAt && !one.run.archivedAt))
  const test = openRun
    ? <Button kind={again ? 'primary' : 'secondary'} icon="tstRuns" onClick={() => navigate(runPath(openRun, testCase))}>{again ? 'Test again' : `Test in ${openRun.key}`}</Button>
    : <Button kind={again ? 'primary' : 'secondary'} icon="tstRuns" onClick={() => openNewTestRun({ project: testCase.project, cases: [testCase.id] })}>Start a test run</Button>
  const labelItems = useLabelItems(testCase.labels, labels => edit({ labels }))
  return (
    <div className="tst-record"><div className="tst-columns">
      <div className="tst-main">
        <Title className="tst-title" label="Test case title" value={testCase.title} onChange={title => edit({ title })} />
        <PropertyList className="tst-about">
          <MenuRow icon="facRequirements" label="Requirement" placeholder="Add requirement" search width={340} items={requirementItems(requirements, testCase.requirement, link => edit(link))}>{requirement?.title}</MenuRow>
          {!!requirement?.criteria.length && <MenuRow icon="check" label="Criterion" placeholder="Choose a criterion" width={380} tip={criterion ?? undefined} items={criterionItems(requirement, testCase.criterion, id => edit({ criterion: id, ...(!id && { also: null }) }))}>{criterion}</MenuRow>}
          {criterion && (second || requirements.length > 1 || (requirement?.criteria.length ?? 0) > 1) && <MenuRow icon="plus" label="Together with" placeholder="Together with another criterion" search width={380} tip={second ?? undefined} items={secondItems(requirements, testCase, also, link => edit({ also: link }))}>{second}</MenuRow>}
        </PropertyList>
        <SaveProblem edits={edits} recordKey={testCase.key} />
        {testCase.archivedAt && (
          <Callout size="sm" title={`${testCase.key} is archived`}><p>It’s hidden from the list. Its results are kept.</p><Button size="sm" onClick={() => editRecord('testCases', testCase.id, { archivedAt: null })}>Restore</Button></Callout>
        )}
        {again && fix && <Callout size="sm" icon="tstAgain" title="Ready to test again"><p>{fix.key} is merged. The last result stays failed until someone tests it.</p></Callout>}
        {waiting && <Awaiting pull={waiting} />}
        <RecordBody id={testCase.id} value={testCase.body} placeholder="Why this is worth testing" onChange={body => edit({ body })} />
        <Section title="Before you start">
          <Textarea bare autoSize rows={1} className="tst-before" aria-label="Before you start" placeholder="Accounts, data and settings a tester needs" value={testCase.preconditions} onChange={e => edit({ preconditions: e.target.value })} />
        </Section>
        <Section title="Steps" count={testCase.steps.length}><StepsEditor value={testCase.steps} onChange={steps => edit({ steps })} />{open > 0 && <p className="tst-hint">{open === 1 ? '1 step has' : `${open} steps have`} no expected result.</p>}</Section>
        <CaseActivity testCase={saved} />
      </div>
      <aside className="tst-side" aria-label="Test case details">
        <div className="tst-next">{test}<SaveNote edits={edits} /></div>
        <PropertyList>
          <PropertySection>
            <NamedRow label="Last result"><PropertyRow label="Last result"><Standing last={standing} again={again} waiting={waiting} never={results.case(testCase.id).length ? undefined : 'Never tested'} /></PropertyRow></NamedRow>
            <MenuRow named label="Proof" items={proofItems(proof, next => edit({ proof: next }))}>{PROOF[proof]}</MenuRow>
            <MenuRow named {...(!testCase.labels.length && { icon: 'tag' })} label="Labels" placeholder="Add labels" search items={labelItems}>{testCase.labels.length ? <Labels ids={testCase.labels} /> : null}</MenuRow>
          </PropertySection>
        </PropertyList>
      </aside>
      <section className="tst-past" aria-label="Results">
        <h2 className="fac-head">Results {past.length > 0 && <span className="fac-count">{past.length}</span>}</h2>
        {past.length ? <ul className="tst-history">{past.map(({ run, result, toConfirm }) => <RunLine key={run.id} run={run} testCase={testCase} result={result} toConfirm={toConfirm} orders={orders} />)}</ul> : <p className="tst-none">Not tested yet.</p>}
      </section>
    </div></div>
  )
}

function RunLine({ run, testCase, result, toConfirm, orders }: { run: TestRun; testCase: TestCase; result: TestResult | null; toConfirm: TestResult | null; orders: Orders }) {
  const tester = useTester()
  const fix = result?.workOrder ? orders.get(result.workOrder) : null
  const shown = result ?? toConfirm
  return (
    <li>
      <a className="tst-line press-row" href={hrefTo(runPath(run, testCase))}>
        <span className="tst-line-text"><span className="tst-line-name">{run.title}</span><span className="tst-line-end">{[dayText(shown ? whenOf(shown) : run.createdAt), shown && tester(shown).name, fix?.key, run.archivedAt && 'archived, not counted'].filter(Boolean).join(', ')}</span></span>
        <span className="tst-line-tag"><Standing last={asRecorded(result, toConfirm)} again={false} waiting={null} /></span>
      </a>
    </li>
  )
}
