import { useRef, useState, type KeyboardEvent } from 'react'
import type { TestCase, TestResult, TestRun, TestStatus } from '../../../../../shared/index.ts'
import { ActivityItem, ActivityTimeline, Avatar, Button, Callout, Icon, Kbd, Menu, Textarea, Tooltip, toast, useHotkey, usePopover } from '../../../design-system/index.ts'
import { useDisplayPeople, useTime } from '../../../lib/presentation.ts'
import { hrefTo } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { whenText } from '../../../lib/when.ts'
import { recordPath } from '../kit/kinds.ts'
import { StageMark, stageOf } from '../kit/marks.tsx'
import { RecordBody, RefRow, Section } from '../kit/RecordPage.tsx'
import { useRecords } from '../kit/useEdits.ts'
import { useRepositories } from '../work-orders/repositories.ts'
import { useEvidence } from './evidence.ts'
import { EvidenceFiles, EvidencePicker } from './Evidence.tsx'
import { RESULT, ResultTag } from './marks.tsx'
import { STATUSES, changedSince } from './model.ts'
import { criterionText } from './pickers.tsx'
import { draftKey, record, useResultDraft } from './recording.ts'
import { StepsList } from './Steps.tsx'
import { fixResult, useOrders, useResults } from './store.ts'

const NONE: never[] = []

type ResultRecordProps = { run: TestRun; testCase: TestCase; result: TestResult | null; again: boolean }

export function ResultRecord({ run, testCase, result, again }: ResultRecordProps) {
  const running = !run.completedAt && !run.archivedAt
  const orders = useOrders()
  const people = useDisplayPeople()
  const time = useTime()
  const requirement = useStore(s => s.requirements?.find(one => one.id === testCase.requirement))
  const criterion = criterionText(requirement?.criteria ?? [], testCase.criterion)
  const [draft, setDraft] = useResultDraft(run.id, testCase.id)
  const form = running ? draft : null
  const edited = !!result && changedSince(result, testCase)
  const [then, setThen] = useState(!running)
  const shown = result && edited && then ? result.tested : testCase
  const press = (status: TestStatus) => {
    if (status === 'passed') return void record(run, testCase, { status }, orders)
    if (status === 'untested') {
      if (draft) setDraft(null)
      else if (result) record(run, testCase, { status }, orders)
      return
    }
    setDraft({ step: draft?.step ?? null, note: draft?.note ?? '', status })
  }
  return (
    <div className="tst-record">
      <div className="tst-main">
        <h1 className="tst-title">{testCase.title}</h1>
        {requirement && <a className="tst-proves" href={hrefTo(recordPath('requirement', requirement.key))}><Icon name="facRequirements" /><span>{requirement.title}</span>{criterion && <span className="tst-proves-criterion">{criterion}</span>}</a>}
        {again && <Callout size="sm" icon="tstAgain" title="Ready to test again"><p>The fix is delivered. This result stays failed until someone tests it.</p></Callout>}
        {running && <ResultButtons now={form?.status ?? result?.status ?? 'untested'} onPress={press} />}
        {result && !form && (
          <div className="tst-who">
            {!running && <ResultTag status={result.status} />}
            <Avatar id={result.by} size={18} /><span>{people.find(one => one.id === result.by)?.name ?? 'Someone'}</span><time>{time(whenText(result.at))}</time>
          </div>
        )}
        {!result && !running && <div className="tst-who"><ResultTag status="untested" /><span>The run ended without a result for this test case.</span></div>}
        {form && <ResultForm key={form.status} run={run} testCase={testCase} draft={form} setDraft={setDraft} />}
        {result && !form && <Recorded result={result} testCase={testCase} />}
        {edited && (
          <Callout size="sm" icon="pencil" title={`${testCase.key} was edited after this result`}>
            <p>You’re reading {then ? 'the text that was tested' : 'the newest text'}.</p>
            <Button size="sm" onClick={() => setThen(on => !on)}>{then ? 'Read the newest text' : 'Read what was tested'}</Button>
          </Callout>
        )}
        {testCase.body.length > 0 && <RecordBody id={`${testCase.id}:read`} value={testCase.body} placeholder="" />}
        {shown.preconditions.trim() && <Section title="Before you start"><p className="tst-text">{shown.preconditions}</p></Section>}
        <Section title="Steps" count={shown.steps.length}>
          <StepsList steps={shown.steps} failed={form ? form.step : result?.step ?? null} onFail={form?.status === 'failed' ? step => setDraft({ ...form, step }) : undefined} />
        </Section>
        <History run={run} testCase={testCase} />
      </div>
    </div>
  )
}

function ResultButtons({ now, onPress }: { now: TestStatus; onPress: (status: TestStatus) => void }) {
  useHotkey(STATUSES.map(status => RESULT[status].key), e => {
    const status = STATUSES.find(one => RESULT[one].key === e.key)
    if (status) onPress(status)
  })
  return (
    <div className="tst-results" role="group" aria-label="Result">
      {STATUSES.map(status => {
        const { label, icon, key } = RESULT[status]
        const on = now === status
        if (status === 'untested') return !on && <Button key={status} kind="ghost" aria-keyshortcuts={key} onClick={() => onPress(status)}>Clear<Kbd>{key}</Kbd></Button>
        return <Tooltip key={status} label={status === 'passed' ? 'Saves at once, then opens the next test case' : ''}><Button icon={icon} className="tst-result" data-status={status} aria-pressed={on} aria-keyshortcuts={key} onClick={() => onPress(status)}>{label}<Kbd>{key}</Kbd></Button></Tooltip>
      })}
    </div>
  )
}

const ASK: Record<string, string> = { failed: 'What happened instead?', blocked: 'What stopped you, and what would unblock it?', skipped: 'Why was it skipped?' }

type ResultFormProps = { run: TestRun; testCase: TestCase; draft: NonNullable<ReturnType<typeof useResultDraft>[0]>; setDraft: ReturnType<typeof useResultDraft>[1] }

function ResultForm({ run, testCase, draft, setDraft }: ResultFormProps) {
  const orders = useOrders()
  const evidence = useEvidence(draftKey(run.id, testCase.id))
  const repository = useFixRepository(run.project)
  const note = useRef<HTMLTextAreaElement>(null)
  const [missing, setMissing] = useState(false)
  const [over, setOver] = useState(false)
  const save = (fix: boolean) => {
    if (!draft.note.trim()) {
      setMissing(true)
      note.current?.focus()
      return
    }
    if (evidence.uploading) return void toast('Wait for the evidence to upload', { tone: 'error' })
    if (evidence.failed) return void toast('Remove the file that didn’t upload first', { tone: 'error' })
    const { status, step } = draft
    const result = record(run, testCase, { status, note: draft.note, step: status === 'failed' ? step : null, files: evidence.ready }, orders)
    evidence.clear()
    if (fix) void fixResult(result, { repository })
  }
  const add = (files: FileList) => { if (!evidence.add(files)) toast('10 files is the most for one result', { tone: 'error' }) }
  const keys = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      save(e.shiftKey && draft.status === 'failed')
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setDraft(null)
    }
  }
  const ask = ASK[draft.status] ?? 'What happened?'
  const cancel = () => { setDraft(null); evidence.clear() }
  return (
    <div className="tst-form" data-over={over || undefined} onKeyDown={keys}
      onPaste={e => { if (e.clipboardData.files.length) { e.preventDefault(); add(e.clipboardData.files) } }}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }} onDragLeave={() => setOver(false)}
      onDrop={e => { e.preventDefault(); setOver(false); add(e.dataTransfer.files) }}>
      <Textarea ref={note} autoFocus autoSize bordered rows={3} aria-label={ask} placeholder={ask} invalid={missing} aria-describedby={missing ? 'tst-missing' : undefined} value={draft.note}
        onChange={e => { setMissing(false); setDraft({ ...draft, note: e.target.value }) }} />
      {missing && <p id="tst-missing" className="tst-missing" role="alert">Say what happened, so the next person can act on it.</p>}
      <EvidencePicker evidence={evidence} />
      {draft.status === 'failed' && testCase.steps.length > 0 && <p className="tst-hint">{draft.step ? 'The step that failed is marked below.' : 'Mark the step that failed below, if you know which.'}</p>}
      <div className="tst-form-acts">
        <Button kind="ghost" onClick={cancel}>Cancel</Button>
        <span className="spacer" />
        {draft.status === 'failed' && <Button onClick={() => save(true)}>Save and create a fix</Button>}
        <Button kind="primary" aria-keyshortcuts="Meta+Enter" onClick={() => save(false)}>Save as {RESULT[draft.status].label.toLowerCase()}</Button>
      </div>
    </div>
  )
}

function useFixRepository(project: string): string | null {
  const repositories = useRepositories(null)
  const orders = useRecords('workOrders', project)
  return orders.findLast(one => one.repository)?.repository ?? (repositories.length === 1 ? repositories[0]!.key : null)
}

const CLOSED = new Set(['delivered', 'canceled'])

function Recorded({ result, testCase }: { result: TestResult; testCase: TestCase }) {
  const orders = useOrders()
  const fix = result.workOrder ? orders.get(result.workOrder) : null
  const repository = useFixRepository(testCase.project)
  const open = useRecords('workOrders', testCase.project).filter(one => !CLOSED.has(one.stage)).toReversed()
  const [busy, setBusy] = useState(false)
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
          {fix ? <div className="fac-refs"><RefRow kind="workOrder" record={fix} mark={<StageMark stage={fix.stage} />} end={stageOf(fix.stage).words} /></div> : (
            <div className="tst-make">
              <Button icon="facWorkOrders" loading={busy} onClick={() => void make({ repository })}>Create work order</Button>
              {open.length > 0 && <Button ref={menu.ref} kind="ghost" disabled={busy} aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}>Link existing</Button>}
              {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} label="Work order" search width={360} items={open.map(one => ({ id: one.id, label: one.title, trail: one.key, iconNode: <StageMark stage={one.stage} />, onSelect: () => void make({ workOrder: one.id }) }))} />}
              <p className="tst-hint">It takes the steps, the reason and the names of the evidence files with it.</p>
            </div>
          )}
        </Section>
      )}
    </>
  )
}

function History({ run, testCase }: { run: TestRun; testCase: TestCase }) {
  const time = useTime()
  const people = useDisplayPeople()
  const orders = useOrders()
  const all = useResults().run(run.id).get(testCase.id) ?? NONE
  if (!all.length) return null
  return (
    <ActivityTimeline className="tst-activity">
      {all.toReversed().map(one => {
        const fix = one.workOrder ? orders.get(one.workOrder)?.key : null
        return <ActivityItem key={one.id} actor={one.by} actorName={people.find(person => person.id === one.by)?.name ?? 'Someone'} time={time(whenText(one.at))}
          action={one.status === 'untested' ? 'cleared the result' : `recorded ${RESULT[one.status].label.toLowerCase()}${one.note ? `: ${one.note}` : ''}${fix ? ` (${fix})` : ''}`} />
      })}
    </ActivityTimeline>
  )
}
