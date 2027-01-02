import { useId, useState } from 'react'
import type { WorkAttempt } from '../../../../../shared/index.ts'
import { Button, Collapse, Icon } from '../../../design-system/index.ts'
import { hrefTo } from '../../../lib/router.ts'
import { recordPath } from '../kit/kinds.ts'
import { CheckLog } from '../review/CheckLog.tsx'
import { checkLook } from '../review/words.ts'
import { checkRows, filesOf, linesOf, originLines, untested, type CheckRow } from './checks.ts'

export function Evidence({ attempt, orderKey, accepted }: { attempt: WorkAttempt; orderKey: string; accepted: boolean }) {
  const files = attempt.evidence && filesOf(attempt.evidence)
  const nothing = untested(attempt)
  return (
    <div className="fac-at-evidence">
      {originLines(attempt, accepted).map(line => <p key={line} className="fac-at-quiet">{line}</p>)}
      {files && (
        <a className="fac-ref fac-at-files press-row" href={hrefTo(`${recordPath('workOrder', orderKey)}/review?attempt=${attempt.n}`)}>
          <span className="fac-mark"><Icon name="file" /></span><span className="fac-ref-title">{files.words}</span>
          {!files.part && <span className="fac-at-diff"><span className="sr-only">{linesOf(files.added, files.removed)}</span><span aria-hidden="true">+{files.added.toLocaleString('en-US')} −{files.removed.toLocaleString('en-US')}</span></span>}
        </a>
      )}
      <CheckList attempt={attempt} />
      {nothing && <p className="fac-at-quiet">{nothing}</p>}
    </div>
  )
}

export function CheckList({ attempt }: { attempt: WorkAttempt }) {
  const rows = checkRows(attempt)
  return rows.length > 0 && <ul className="fac-at-checks" aria-label="Checks">{rows.map((row, i) => <Check key={`${row.name}:${i}`} row={row} />)}</ul>
}

function Check({ row }: { row: CheckRow }) {
  const { name, command, status, words, reason, log } = row
  const id = useId()
  const [open, setOpen] = useState(false)
  return (
    <li className="fac-at-check" data-status={status}>
      <div className="fac-at-check-row">
        <span className="fac-mark"><Icon name={checkLook(status).icon} /></span>
        <span className="fac-at-check-name" title={command}>{name}</span>
        <span className="fac-at-check-words">{words}</span>
        {log && status !== 'passed' && <Button size="sm" kind="ghost" aria-expanded={open} aria-controls={id} aria-label={`${open ? 'Hide' : 'Show'} log of ${name}`} onClick={() => setOpen(!open)}>{open ? 'Hide log' : 'Show log'}</Button>}
      </div>
      {reason && <p className="fac-at-why">{reason}</p>}
      {log && <div id={id}><Collapse open={open}><CheckLog check={row} open={open} /></Collapse></div>}
    </li>
  )
}
