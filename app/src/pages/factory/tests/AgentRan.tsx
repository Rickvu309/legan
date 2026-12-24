import type { TestResult } from '../../../../../shared/index.ts'
import { Button, CodeBlock } from '../../../design-system/index.ts'
import { Section } from '../kit/RecordPage.tsx'
import { LOG_BYTES, LogText } from '../review/CheckLog.tsx'
import { useStoredText } from '../review/storedText.ts'
import { duration } from '../review/words.ts'
import { TO_CONFIRM } from './marks.tsx'

export function AgentRan({ result: { agent, status }, waits, onConfirm }: { result: TestResult; waits: boolean; onConfirm?: () => void }) {
  const log = useStoredText(agent?.log ?? null, LOG_BYTES)
  if (!agent) return null
  const { command, expected, exitCode, durationMs } = agent
  const gone = log.state === 'missing' || log.state === 'failed'
  return (
    <Section title={waits ? TO_CONFIRM : 'What the agent ran'}>
      <div className="tst-ran">
        {command && <><p className="tst-hint">It ran</p><div className="fac-rv-log"><CodeBlock code={command} /></div></>}
        {expected && <><p className="tst-hint">and expected</p><p className="tst-text">{expected}</p></>}
        {command && <><p className="tst-hint">{['It printed', exitCode !== null && `exit code ${exitCode}`, durationMs !== null && duration(durationMs)].filter(Boolean).join(', ')}</p><LogText check={{ name: 'the command', status: status === 'passed' ? 'passed' : 'failed', log: agent.log }} log={log} /></>}
        {onConfirm && (
          <div className="tst-form-acts">
            <p className="tst-hint">{gone ? 'You can confirm this pass only when you can read what it printed. You can still test it yourself.' : 'It counts as passed when you confirm it.'}</p>
            <span className="spacer" />
            <Button kind="primary" disabled={log.state !== 'ready'} onClick={onConfirm}>Confirm pass</Button>
          </div>
        )}
      </div>
    </Section>
  )
}
