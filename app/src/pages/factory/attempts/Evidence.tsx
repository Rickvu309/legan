import { useEffect, useId, useState } from 'react'
import type { WorkAttempt } from '../../../../../shared/index.ts'
import { Button, CodeBlock, Collapse, Icon, Spinner } from '../../../design-system/index.ts'
import { api, remote } from '../../../lib/remote/index.ts'
import { hrefTo } from '../../../lib/router.ts'
import { recordPath } from '../kit/kinds.ts'
import { checkRows, filesOf, originLines, untested, type CheckRow } from './checks.ts'
import { shownLog, type ShownLog } from './log.ts'

const ICON: Record<CheckRow['status'], string> = { passed: 'check', failed: 'xCircle', timed_out: 'clock', not_run: 'statusBacklog' }

export function Evidence({ attempt, orderKey, accepted }: { attempt: WorkAttempt; orderKey: string; accepted: boolean }) {
  const files = attempt.evidence && filesOf(attempt.evidence)
  const rows = checkRows(attempt)
  const nothing = untested(attempt)
  return (
    <div className="fac-at-evidence">
      {originLines(attempt, accepted).map(line => <p key={line} className="fac-at-quiet">{line}</p>)}
      {files && (
        <a className="fac-ref fac-at-files" href={hrefTo(`${recordPath('workOrder', orderKey)}/review?attempt=${attempt.n}`)}>
          <span className="fac-mark"><Icon name="file" /></span><span className="fac-ref-title">{files.words}</span>
          <span className="fac-at-diff"><span className="sr-only">{files.added} lines added, {files.removed} removed</span><span aria-hidden="true">+{files.added.toLocaleString('en-US')} −{files.removed.toLocaleString('en-US')}</span></span>
        </a>
      )}
      {rows.length > 0 && <ul className="fac-at-checks" aria-label="Checks">{rows.map((row, i) => <Check key={`${row.name}:${i}`} row={row} />)}</ul>}
      {nothing && <p className="fac-at-quiet">{nothing}</p>}
    </div>
  )
}

function Check({ row: { name, command, status, words, reason, log } }: { row: CheckRow }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  return (
    <li className="fac-at-check" data-status={status}>
      <div className="fac-at-check-row">
        <span className="fac-mark"><Icon name={ICON[status]} /></span>
        <span className="fac-at-check-name" title={command}>{name}</span>
        <span className="fac-at-check-words">{words}</span>
        {log && status !== 'passed' && <Button size="sm" kind="ghost" aria-expanded={open} aria-controls={id} aria-label={`${open ? 'Hide' : 'Show'} log of ${name}`} onClick={() => setOpen(!open)}>{open ? 'Hide log' : 'Show log'}</Button>}
      </div>
      {reason && <p className="fac-at-why">{reason}</p>}
      {log && <div id={id}><Collapse open={open}>{open && <Log file={log} name={name} command={command} />}</Collapse></div>}
    </li>
  )
}

type Read = ShownLog | 'loading' | 'failed'

const LOG_BYTES = 1_000_000

const read = async (file: string, signal: AbortSignal): Promise<string> => remote() ? (await api().factory.log(file, { signal })).slice(-LOG_BYTES).text() : file

function Log({ file, name, command }: { file: string; name: string; command: string }) {
  const [log, setLog] = useState<Read>('loading')
  useEffect(() => {
    if (log !== 'loading') return
    const controller = new AbortController()
    read(file, controller.signal).then(text => setLog(shownLog(text)), () => { if (!controller.signal.aborted) setLog('failed') })
    return () => controller.abort()
  }, [file, log])
  if (log === 'loading') return <div className="fac-at-wait"><Spinner size="sm" delayed label={`Loading the log of ${name}`} /></div>
  if (log === 'failed') return <p className="fac-at-problem" role="alert">The log didn’t load. <Button size="sm" onClick={() => setLog('loading')}>Try again</Button></p>
  if (!log.text) return <p className="fac-at-quiet">The log is empty.</p>
  return (
    <>
      {log.hidden > 0 && <p className="fac-at-quiet">The end of the log. {log.hidden.toLocaleString('en-US')} earlier {log.hidden === 1 ? 'line is' : 'lines are'} not shown.{remote() && <> <a href={api().files.downloadUrl(file)} target="_blank" rel="noopener">Download the whole log</a></>}</p>}
      <div className="fac-at-log" role="region" tabIndex={0} aria-label={`Log of ${name}`}><CodeBlock code={log.text} language={command} /></div>
    </>
  )
}
