import type { TestRun } from '../../../../../shared/index.ts'
import { Button, Callout, toast } from '../../../design-system/index.ts'
import { useTime } from '../../../lib/presentation.ts'
import { whenText } from '../kit/clock.ts'
import { editRecord } from '../kit/useEdits.ts'
import { EvidenceFiles } from './Evidence.tsx'
import { ResultTag } from './marks.tsx'
import { unsent } from './sending.ts'
import type { Unsent } from './unsent.ts'

export function NotRecorded({ run, one }: { run: TestRun; one: Unsent }) {
  const time = useTime()
  const { result, refused } = one
  const [why, act, open] = run.archivedAt
    ? [`${run.key} is archived`, 'Restore run', { archivedAt: null }] as const
    : run.completedAt ? [`${run.key} has ended`, 'Reopen run', { completedAt: null, completedBy: null }] as const : [null, 'Try again', null] as const
  const again = () => {
    if (open) editRecord('testRuns', run.id, open)
    void unsent.retry(run.id)
  }
  const discard = () => {
    unsent.drop(one)
    toast('Result discarded', { action: 'Undo', onAction: () => unsent.put(one) })
  }
  return (
    <Callout size="sm" tone="error" title={why ? `Not recorded: ${why}` : 'Not recorded'}>
      <div className="tst-who"><ResultTag status={result.status} /><time>{time(whenText(result.recordedAt))}</time></div>
      {result.note && <p className="tst-text">{result.note}</p>}
      <EvidenceFiles files={result.files} />
      {!why && <p>{refused?.code.startsWith('run_') ? `${run.key} is open again.` : refused?.code === 'invalid_request' ? 'Legan can’t record this result. Copy what you wrote, discard it, and record it again.' : refused?.message}</p>}
      <div className="tst-form-acts"><Button size="sm" onClick={again}>{act}</Button><Button size="sm" kind="ghost" onClick={discard}>Discard</Button></div>
    </Callout>
  )
}
