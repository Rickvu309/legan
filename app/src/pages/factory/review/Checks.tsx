import { useState } from 'react'
import type { WorkCheck, WorkEvidence } from '../../../../../shared/index.ts'
import { Button, CodeBlock, Collapse, Icon, Spinner } from '../../../design-system/index.ts'
import { api } from '../../../lib/remote/index.ts'
import { shownLog } from './log.ts'
import { useStoredText } from './storedText.ts'
import { CHECK, plural, ranked, resultOf } from './words.ts'

const LOG_BYTES = 4_000_000

function Log({ check, open }: { check: WorkCheck; open: boolean }) {
  const log = useStoredText(check.log, LOG_BYTES, open)
  if (log.state === 'missing') return check.reason ? null : <p className="fac-rv-nolog">{check.status === 'not_run' ? 'This check didn’t run, so it says nothing about this attempt.' : 'The computer kept no log for this check.'}</p>
  if (log.state === 'loading') return <Spinner size="sm" delayed label={`Loading the log of ${check.name}`} />
  if (log.state === 'failed') return <p className="fac-rv-nolog" role="alert">This log didn’t load. <Button kind="ghost" size="sm" onClick={log.retry}>Try again</Button></p>
  const shown = shownLog(log.text)
  if (!shown.text.trim()) return <p className="fac-rv-nolog">The log is empty.</p>
  return (
    <>
      {(shown.hidden > 0 || log.cut) && check.log && (
        <p className="fac-rv-nolog">{log.cut ? 'This log is very long, so its end isn’t shown here.' : `The last ${(shown.text.split('\n').length).toLocaleString('en-US')} lines. ${shown.hidden.toLocaleString('en-US')} more above.`} <a href={api().files.downloadUrl(check.log)} target="_blank" rel="noopener">Download the whole log</a></p>
      )}
      <div className="fac-rv-log" role="region" tabIndex={0} aria-label={`Log of ${check.name}`}><CodeBlock code={shown.text} /></div>
    </>
  )
}

function Row({ check }: { check: WorkCheck }) {
  const [open, setOpen] = useState(check.status !== 'passed')
  return (
    <li className="fac-rv-check" data-check={check.status}>
      <Button kind="ghost" className="fac-rv-check-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={CHECK[check.status].icon} className="fac-rv-check-mark" />
        <span className="fac-rv-check-name">{check.name}</span>
        <code>{check.command}</code>
        <span className="fac-rv-check-result">{resultOf(check)}</span>
        <Icon name="caretDown" className={'chev' + (open ? '' : ' shut')} />
      </Button>
      <Collapse open={open}>
        <div className="fac-rv-check-log">
          {check.reason && <p className="fac-rv-check-why">{check.reason}</p>}
          <Log check={check} open={open} />
        </div>
      </Collapse>
    </li>
  )
}

const Rows = ({ checks }: { checks: readonly WorkCheck[] }) => <ul>{checks.map((check, i) => <Row key={`${check.name}:${i}`} check={check} />)}</ul>

export function OpenChecks({ evidence, machine }: { evidence: WorkEvidence | null; machine: string }) {
  const checks = ranked((evidence?.checks ?? []).filter(check => check.status !== 'passed'))
  if (evidence && evidence.checks.length > 0 && !checks.length) return null
  return (
    <section className="fac-rv-checks" aria-label="Checks that didn’t pass">
      <h2 className="type-section">{checks.length ? 'Checks that didn’t pass' : 'Checks'}</h2>
      {checks.length > 0 ? <Rows checks={checks} /> : evidence
        ? <div className="fac-rv-untested"><p>This repository has no checks on {machine}, so nothing was tested.</p><p>Add one there: <code>legan repo add . --check &quot;npm test&quot;</code></p></div>
        : <div className="fac-rv-untested"><p>Legan didn’t get the result of this build.</p></div>}
    </section>
  )
}

export function PassedChecks({ evidence }: { evidence: WorkEvidence | null }) {
  const checks = (evidence?.checks ?? []).filter(check => check.status === 'passed')
  const [open, setOpen] = useState(false)
  if (!checks.length) return null
  return (
    <section className="fac-rv-checks" aria-label="Checks that passed">
      <h2><Button kind="ghost" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>{plural(checks.length, 'check', 'checks')} passed <Icon name="caretDown" className={'chev' + (open ? '' : ' shut')} /></Button></h2>
      <Collapse open={open}><Rows checks={checks} /></Collapse>
    </section>
  )
}
