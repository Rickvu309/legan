import type { TestAgentRun, TestCase, TestPlanItem, TestRun, WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import { Button, CodeBlock, Dialog, Icon, openDialog, toast } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { useTime } from '../../../lib/presentation.ts'
import { factoryApi } from '../api.ts'
import { useSend } from '../attempts/useSend.ts'
import { whenText } from '../kit/clock.ts'
import { ReasonButton } from '../kit/ReasonButton.tsx'
import { Section } from '../kit/RecordPage.tsx'
import { useTargetFacts } from '../target/useTarget.ts'
import { refusalOf } from '../kit/refusal.ts'
import { cantRun, isActive, recordedBy, stateText, type Ask } from './agentRun.ts'
import type { Results } from './model.ts'

function useAgentRun({ id, agentRun }: Pick<TestRun, 'id' | 'agentRun'>, act: 'start' | 'stop', removed?: (message: string | null) => void) {
  const { busy, send } = useSend(`${agentRun?.run}:${agentRun?.state}`, removed)
  const press = () => send(`${id}:${act}:${agentRun?.run ?? ''}`, requestId => factoryApi().agentRun(id, { requestId, act }), error => toast(refusalOf(error), { tone: 'error' }))
  return { busy, press }
}

export function RunWithAgent({ run, attempt, order, removed, ask: { count, total, reason } }: { run: TestRun; attempt: WorkAttempt; order: WorkOrder; removed: (message: string | null) => void; ask: Ask }) {
  const facts = useTargetFacts(attempt.repository)
  const setForBuilds = useStore(s => s.computer?.routes?.build?.agent ?? null)
  const { busy, press } = useAgentRun(run, 'start', removed)
  return <ReasonButton icon="agent" loading={busy} reason={reason ?? cantRun(facts, attempt, order, setForBuilds)} onClick={press}>Run with agent <span className="tst-of">{count} of {total}</span></ReasonButton>
}

type AgentStateProps = { run: TestRun; agentRun: TestAgentRun; cases: ReadonlyMap<string, TestCase>; results: Results }

export function AgentState({ run, agentRun, cases, results }: AgentStateProps) {
  const time = useTime()
  const { busy, press } = useAgentRun(run, 'stop')
  const { state, plan, endedAt } = agentRun
  const text = stateText(agentRun, recordedBy(run.id, agentRun, results), endedAt ? time(whenText(endedAt, { mid: true })) : '')
  return (
    <div className="tst-agent" data-state={state}>
      <Icon name={state === 'failed' ? 'alert' : 'agent'} />
      <p role="status">{text}</p>
      {plan && plan.length > 0 && <Button size="sm" onClick={() => openDialog((close: () => void) => <Commands plan={plan} cases={cases} close={close} />)}>Show commands</Button>}
      {isActive(agentRun) && state !== 'stopping' && <Button size="sm" loading={busy} onClick={press}>Stop</Button>}
    </div>
  )
}

function Commands({ plan, cases, close }: { plan: readonly TestPlanItem[]; cases: ReadonlyMap<string, TestCase>; close: () => void }) {
  return (
    <Dialog width={680} title="Commands the agent chose" onClose={close} footer={<Button onClick={close}>Close</Button>}>
      <div className="dialog-body tst-commands">
        <p className="tst-hint">Legan saved this list before the first command ran. It can’t change afterwards.</p>
        {plan.map(item => {
          const testCase = cases.get(item.case)
          return <Section key={item.case} title={testCase ? `${testCase.key} ${testCase.title}` : 'Deleted test case'}><Planned item={item} /></Section>
        })}
      </div>
    </Dialog>
  )
}

export function Planned({ item: { command, expected, why } }: { item: TestPlanItem }) {
  if (!command.trim()) return <p className="tst-text">{`The agent chose no command.${why ? ` ${why}` : ''}`}</p>
  return (
    <div className="tst-ran">
      <div className="fac-rv-log"><CodeBlock code={command} /></div>
      <p className="tst-hint">It expects</p>
      <p className="tst-text">{expected}</p>
    </div>
  )
}
