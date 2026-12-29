import type { WorkCheck } from '../../../../../shared/index.ts'
import { Button, CodeBlock, Spinner } from '../../../design-system/index.ts'
import { api, remote } from '../../../lib/remote/index.ts'
import { shownLog } from './log.ts'
import { useStoredText, type StoredText } from './storedText.ts'
import './review.css'

export const LOG_BYTES = 4_000_000

export const LogBlock = ({ label, text }: { label: string; text: string }) => <div className="fac-rv-log" role="region" tabIndex={0} aria-label={label}><CodeBlock code={text} /></div>

export function CheckLog({ check, open }: { check: WorkCheck; open: boolean }) {
  return <LogText check={check} log={useStoredText(check.log, LOG_BYTES, open)} />
}

export function LogText({ check, log }: { check: Pick<WorkCheck, 'name' | 'status' | 'log'>; log: StoredText }) {
  if (log.state === 'missing') return <p className="fac-rv-nolog">{check.status === 'not_run' ? 'This check didn’t run, so there is no log and it says nothing about this attempt.' : 'The computer kept no log for this check.'}</p>
  if (log.state === 'loading') return <Spinner size="sm" delayed label={`Loading the log of ${check.name}`} />
  if (log.state === 'failed') return <p className="fac-rv-nolog" role="alert">This log didn’t load. <Button kind="ghost" size="sm" onClick={log.retry}>Try again</Button></p>
  const shown = shownLog(log.text)
  if (!shown.text.trim()) return <p className="fac-rv-nolog">The log is empty.</p>
  return (
    <>
      {(shown.hidden > 0 || shown.overwritten > 0 || log.cut) && check.log && (
        <p className="fac-rv-nolog">{log.cut ? 'This log is very long, so its end isn’t shown here.' : shown.hidden ? `The last ${(shown.text.split('\n').length).toLocaleString('en-US')} lines. ${shown.hidden.toLocaleString('en-US')} more above.` : 'Some lines were overwritten while the check ran.'} {remote() && <a href={api().files.downloadUrl(check.log)} target="_blank" rel="noopener">Download the whole log</a>}</p>
      )}
      <LogBlock label={`Log of ${check.name}`} text={shown.text} />
    </>
  )
}
