import { useRef, useState, type KeyboardEvent } from 'react'
import type { PullRequest, TestCase, TestResult, TestRun, TestStatus, WorkOrderStage } from '../../../../../shared/index.ts'
import { Avatar, Button, Callout, Checkbox, Kbd, Menu, Textarea, Tooltip, toast, useHotkey, usePopover } from '../../../design-system/index.ts'
import { useTime } from '../../../lib/presentation.ts'
import { useStore } from '../../../lib/store.ts'
import { useFreshPulls } from '../delivery/useFreshPulls.ts'
import { comesToNothing } from '../fix.ts'
import { StageMark, stageOf, useOrderWords } from '../kit/marks.tsx'
import { RecordBody, RefRow, Section } from '../kit/RecordPage.tsx'
import { stageIs } from '../kit/stages.ts'
import { noteTooLong } from '../kit/limits.ts'
import { useRecords } from '../kit/useEdits.ts'
import { useRepositories } from '../work-orders/repositories.ts'
import { CaseActivity } from './CaseActivity.tsx'
import { useEvidence } from './evidence.ts'
import { EvidenceFiles, EvidencePicker } from './Evidence.tsx'
import { Awaiting, RESULT, ResultTag } from './marks.tsx'
import { AgentRan } from './AgentRan.tsx'
import { plannedFor } from './agentRun.ts'
import { Planned } from './RunWithAgent.tsx'
import { STATUSES, changedSince, criteriaMoved, isUnfixed, whenOf } from './model.ts'
import { criterionText } from './pickers.tsx'
import { Proves } from './Proves.tsx'
import { alsoOf } from '../caseLinks.ts'
import { hasSteps } from '../fix.ts'
import { draftKey, record, useResultDraft, type ResultDraft } from './recording.ts'
import { StepsList } from './CaseSteps.tsx'
import { BuilderKnew } from './KnownCases.tsx'
import { NotRecorded } from './NotRecorded.tsx'
import { useOffline, useRunUnsent } from './sending.ts'
import { fixResult, useOrders, useResults, useTester } from './store.ts'
import { whenText } from '../kit/clock.ts'

const NONE: never[] = []

type ResultRecordProps = { run: TestRun; testCase: TestCase; result: TestResult | null; toConfirm: TestResult | null; again: boolean; waiting: PullRequest | null }

export function ResultRecord({ run, testCase, result, toConfirm, again, waiting }: ResultRecordProps) {
  const running = !run.completedAt && !run.archivedAt
  const orders = useOrders()
  const tester = useTester()
  const time = useTime()
  useFreshPulls(result?.status === 'failed' && result.workOrder ? [result.workOrder] : NONE)
  const { waiting: unsent, refused } = useRunUnsent(run.id)
  const requirement = useStore(s => s.requirements?.find(one => one.id === testCase.requirement))
  const criterion = criterionText(requirement?.criteria ?? [], testCase.criterion)
  const second = alsoOf(testCase)
  const other = useStore(s => s.requirements?.find(one => one.id === second?.requirement && one.criteria.some(each => each.id === second.criterion)))
  const read = toConfirm ?? result
  const results = useResults()
  const planned = plannedFor(run, testCase.id, results)
  const confirmed = results.history(testCase.id).find(one => one.id === result?.confirms)
  const ran = toConfirm ?? confirmed ?? (result?.agent ? result : null)
  const moved = read ? criteriaMoved(read, testCase, [requirement, other].filter(one => one !== undefined)) : NONE
  const [draft, setDraft] = useResultDraft(run.id, testCase.id)
  const form = running && !draft?.away ? draft : null
  const kept = running && draft?.away && draft.note.trim() ? draft : null
  const edited = !!read && changedSince(read, testCase)
  const [then, setThen] = useState(!running)
  const shown = read && edited && then ? read.tested : testCase
  const leave = (now: ResultDraft) => setDraft(now.note.trim() ? { ...now, away: true } : null)
  const press = (status: TestStatus) => {
    if (status === 'passed') return void record(run, testCase, { status }, orders)
    if (status === 'untested') {
      if (form) leave(form)
      else if (result) record(run, testCase, { status }, orders)
      return
    }
    setDraft({ step: draft?.step ?? null, note: draft?.note ?? '', status })
  }
  return (
    <div className="tst-record">
      <div className="tst-main tst-single">
        <h1 className="tst-title type-title">{testCase.title}</h1>
        {requirement && <Proves requirement={requirement} criterion={criterion} />}
        {other && <Proves requirement={other} criterion={criterionText(other.criteria, second!.criterion)} />}
        {again && <Callout size="sm" icon="tstAgain" title="Ready to test again"><p>The fix is merged. This result stays failed until someone tests it.</p></Callout>}
        {waiting && <Awaiting pull={waiting} />}
        {running && <ResultButtons now={form?.status ?? result?.status ?? 'untested'} clear={!!result} onPress={press} />}
        {kept && <p className="tst-hint tst-kept">What you wrote for {RESULT[kept.status].label.toLowerCase()} isn’t saved yet. Press {RESULT[kept.status].label} to go on.</p>}
        {result && !form && (
          <div className="tst-who">
            {!running && <ResultTag status={result.status} />}
            <Avatar id={tester(result).id} size={18} /><span>{tester(result).name}</span><time>{time(whenText(whenOf(result)))}</time>
            {unsent.some(one => one.id === result.id) && <span>Not sent yet</span>}
          </div>
        )}
        {unsent.some(one => one.case === testCase.id) && <p className="tst-hint tst-kept">It’s kept in this browser and sent when Legan can be reached.</p>}
        {refused.filter(one => one.result.case === testCase.id).map(one => <NotRecorded key={one.key} run={run} one={one} />)}
        {!read && !running && <div className="tst-who"><ResultTag status="untested" /><span>The run ended without a result for this test case.</span></div>}
        {form && <ResultForm key={form.status} run={run} testCase={testCase} draft={form} setDraft={setDraft} onLeave={() => leave(form)} />}
        {result && !form && <Recorded result={result} testCase={testCase} />}
        {ran && !form && <AgentRan key={ran.id} result={ran} waits={!!toConfirm} stale={!!toConfirm && running && (edited || moved.length > 0)} {...(toConfirm && running && !edited && !moved.length && { onConfirm: () => void record(run, testCase, { status: 'passed', confirms: toConfirm }, orders) })} />}
        {planned && !form && <Section title="What the agent will run"><Planned item={planned} /></Section>}
        {read && moved.length > 0 && (
          <Callout size="sm" icon="pencil" title={`${moved.length > 1 ? 'Both criteria' : moved[0]!.second ? 'The second criterion' : 'The criterion'} changed after this result`}>
            {moved.map(({ second, was }) => <p key={String(second)}>{was ? `It was tested for “${was}”` : 'This result isn’t for the current text.'}</p>)}
          </Callout>
        )}
        {edited && (
          <Callout size="sm" icon="pencil" title={`${testCase.key} was edited after this result`}>
            <p>You’re reading {then ? 'the text that was tested' : 'the newest text'}.</p>
            <Button size="sm" onClick={() => setThen(on => !on)}>{then ? 'Read the newest text' : 'Read what was tested'}</Button>
          </Callout>
        )}
        {testCase.body.length > 0 && <RecordBody id={`${testCase.id}:read`} value={testCase.body} placeholder="" />}
        {shown.preconditions.trim() && <Section title="Before you start"><p className="tst-text">{shown.preconditions}</p></Section>}
        <Section title="Steps" count={shown.steps.length}>
          <BuilderKnew order={run.workOrder} testCase={testCase.id} />
          <StepsList steps={shown.steps} failed={form ? form.step : result?.step ?? null} onFail={form?.status === 'failed' ? step => setDraft({ ...form, step }) : undefined} />
        </Section>
        <CaseActivity run={run} testCase={testCase} />
      </div>
    </div>
  )
}

function ResultButtons({ now, clear, onPress }: { now: TestStatus; clear: boolean; onPress: (status: TestStatus) => void }) {
  useHotkey(STATUSES.map(status => RESULT[status].key), e => {
    const status = STATUSES.find(one => RESULT[one].key === e.key)
    if (status) onPress(status)
  })
  return (
    <div className="tst-results" role="group" aria-label="Result">
      {STATUSES.map(status => {
        const { label, icon, key } = RESULT[status]
        const on = now === status
        if (status === 'untested') return clear && <Button key={status} kind="ghost" aria-keyshortcuts={key} onClick={() => onPress(status)}>Clear<Kbd>{key}</Kbd></Button>
        return <Tooltip key={status} label={status === 'passed' ? 'Saves at once, then opens the next test case' : ''}><Button icon={icon} className="tst-result" data-status={status} aria-pressed={on} aria-keyshortcuts={key} onClick={() => onPress(status)}>{label}<Kbd>{key}</Kbd></Button></Tooltip>
      })}
    </div>
  )
}

const ASK: Record<string, string> = { failed: 'What happened instead?', blocked: 'What stopped you, and what would unblock it?', skipped: 'Why was it skipped?' }

type ResultFormProps = { run: TestRun; testCase: TestCase; draft: NonNullable<ReturnType<typeof useResultDraft>[0]>; setDraft: ReturnType<typeof useResultDraft>[1]; onLeave: () => void }

function ResultForm({ run, testCase, draft, setDraft, onLeave }: ResultFormProps) {
  const orders = useOrders()
  const evidence = useEvidence(draftKey(run.id, testCase.id))
  const repository = useFixRepository(run.project)
  const note = useRef<HTMLTextAreaElement>(null)
  const [missing, setMissing] = useState(false)
  const [over, setOver] = useState(false)
  const problem = noteTooLong(draft.note) ?? (missing ? 'Say what happened, so the next person can act on it.' : null)
  const [steps, setSteps] = useState(false)
  const save = (fix: boolean) => {
    if (problem || !draft.note.trim()) {
      setMissing(!draft.note.trim())
      note.current?.focus()
      return
    }
    if (evidence.uploading) return void toast('Wait for the evidence to upload', { tone: 'error' })
    if (evidence.failed) return void toast('Remove the file that didn’t upload first', { tone: 'error' })
    const { status, step } = draft
    const result = record(run, testCase, { status, note: draft.note, step: status === 'failed' ? step : null, files: evidence.ready }, orders, { undo: !fix })
    if (fix) void fixResult(result, { repository, steps })
  }
  const offline = useOffline()
  const add = (files: FileList) => { if (offline) return; if (!evidence.add(files)) toast('10 files is the most for one result', { tone: 'error' }) }
  const keys = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      save(e.shiftKey && draft.status === 'failed')
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onLeave()
    }
  }
  const ask = ASK[draft.status] ?? 'What happened?'
  return (
    <div className="tst-form" data-over={over || undefined} onKeyDown={keys}
      onPaste={e => { if (e.clipboardData.files.length) { e.preventDefault(); add(e.clipboardData.files) } }}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }} onDragLeave={() => setOver(false)}
      onDrop={e => { e.preventDefault(); setOver(false); add(e.dataTransfer.files) }}>
      <Textarea ref={note} autoFocus autoSize bordered rows={3} aria-label={ask} placeholder={ask} invalid={!!problem} aria-describedby={problem ? 'tst-missing' : undefined} value={draft.note}
        onChange={e => { setMissing(false); setDraft({ ...draft, note: e.target.value }) }} />
      {problem && <p id="tst-missing" className="tst-missing" role="alert">{problem}</p>}
      <EvidencePicker evidence={evidence} offline={offline} />
      {draft.status === 'failed' && testCase.steps.length > 0 && <p className="tst-hint">{draft.step ? 'The step that failed is marked below.' : 'Mark the step that failed below, if you know which.'}</p>}
      {draft.status === 'failed' && hasSteps(testCase) && <IncludeSteps on={steps} onChange={setSteps} />}
      <div className="tst-form-acts">
        <Button kind="ghost" onClick={onLeave}>Cancel</Button>
        <span className="spacer" />
        {draft.status === 'failed' && <Button onClick={() => save(true)}>Save and create a fix</Button>}
        <Button kind="primary" aria-keyshortcuts="Meta+Enter" onClick={() => save(false)}>Save as {RESULT[draft.status].label.toLowerCase()}</Button>
      </div>
    </div>
  )
}

function IncludeSteps({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="tst-include">
      <label><Checkbox label="Include the steps in the fix" checked={on} onChange={onChange} /><span>Include the steps in the fix</span></label>
      {on && <p className="tst-hint">The agent can then write the fix to pass this test.</p>}
    </div>
  )
}

function useFixRepository(project: string): string | null {
  const repositories = useRepositories(null)
  const orders = useRecords('workOrders', project)
  return orders.findLast(one => one.repository)?.repository ?? (repositories.length === 1 ? repositories[0]!.key : null)
}

const ENDED: Partial<Record<WorkOrderStage, string>> = { canceled: 'was canceled', closed: 'was closed without a merge' }

function Recorded({ result, testCase }: { result: TestResult; testCase: TestCase }) {
  const orders = useOrders()
  const orderWords = useOrderWords()
  const fix = result.workOrder ? orders.get(result.workOrder) : null
  const repository = useFixRepository(testCase.project)
  const open = useRecords('workOrders', testCase.project).filter(one => !stageIs(one.stage, 'over') && !comesToNothing(one)).toReversed()
  const [busy, setBusy] = useState(false)
  const [steps, setSteps] = useState(false)
  const menu = usePopover<HTMLButtonElement>()
  const make = async (to: Parameters<typeof fixResult>[1]) => {
    setBusy(true)
    await fixResult(result, to)
    setBusy(false)
  }
  return (
    <>
      {result.note && <Section title="Reason"><p className="tst-text">{result.note}</p></Section>}
      <EvidenceFiles files={result.files} />
      {result.status === 'failed' && (
        <Section title="Fix">
          {fix && <div className="fac-refs"><RefRow kind="workOrder" record={fix} mark={<StageMark stage={fix.stage} />} end={orderWords(fix, stageOf(fix.stage).words)} /></div>}
          {isUnfixed(result, orders) && (
            <div className="tst-make">
              <Button icon="facWorkOrders" loading={busy} onClick={() => void make({ repository, steps })}>{fix ? 'Create a new fix' : 'Create work order'}</Button>
              {open.length > 0 && <Button ref={menu.ref} kind="ghost" disabled={busy} aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}>Link existing</Button>}
              {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} label="Work order" search width={360} items={open.map(one => ({ id: one.id, label: one.title, trail: one.key, iconNode: <StageMark stage={one.stage} />, onSelect: () => void make({ workOrder: one.id }) }))} />}
              <p className="tst-hint">{fix && `${fix.key} ${ENDED[fix.stage] ?? 'was archived'}, so this test needs a new fix. `}It takes the criterion, the reason and the names of the evidence files with it.</p>
              {hasSteps(result.tested) && <IncludeSteps on={steps} onChange={setSteps} />}
            </div>
          )}
        </Section>
      )}
    </>
  )
}
