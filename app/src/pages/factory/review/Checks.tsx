import { useState } from 'react'
import type { WorkAttempt, WorkCheck } from '../../../../../shared/index.ts'
import { Button, Collapse, Icon } from '../../../design-system/index.ts'
import { leganCommand } from '../../../lib/agent/fixes.ts'
import { checksOf } from '../gaps.ts'
import { useFleet } from '../kit/fleet.ts'
import { VisibleText } from './changes/parts.tsx'
import { CheckLog } from './CheckLog.tsx'
import { CHECK, openChecksTitle, plural, ranked, resultOf } from './words.ts'

const nameless = ({ name, command }: WorkCheck): boolean => name === command || (name.endsWith('…') && command.startsWith(name.slice(0, -1)))
const clean = (check: WorkCheck): boolean => check.status === 'passed' && !check.reason

function Row({ check }: { check: WorkCheck }) {
  const [open, setOpen] = useState(false)
  return (
    <li className="fac-rv-check" data-check={check.status === 'passed' && check.reason ? 'doubt' : check.status}>
      <Button kind="ghost" className="fac-rv-check-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={CHECK[check.status].icon} className="fac-rv-check-mark" />
        <span className="fac-rv-check-name"><VisibleText text={nameless(check) ? check.command : check.name} /></span>
        {!nameless(check) && <code><VisibleText text={check.command} /></code>}
        <span className="fac-rv-check-result">{resultOf(check)}</span>
        <Icon name="caretDown" className={'chev' + (open ? '' : ' shut')} />
      </Button>
      {check.reason && <p className="fac-rv-check-why"><VisibleText text={check.reason} /></p>}
      <Collapse open={open}>
        <div className="fac-rv-check-log">
          <CheckLog check={check} open={open} />
        </div>
      </Collapse>
    </li>
  )
}

const Rows = ({ checks }: { checks: readonly WorkCheck[] }) => <ul>{checks.map((check, i) => <Row key={`${check.name}:${i}`} check={check} />)}</ul>

export function OpenChecks({ attempt }: { attempt: WorkAttempt }) {
  const { evidence, target: { machine: machineId, machineName: machine } } = attempt
  const { computers, demo } = useFleet()
  const all = checksOf(attempt)
  const checks = ranked(all.filter(check => !clean(check)))
  if (all.length > 0 && !checks.length) return null
  const title = openChecksTitle(checks)
  const place = computers.some(one => one.id === machineId) && checks.some(check => check.status === 'not_run') ? demo ? '/settings/agents/computer' : `/settings/computer/${encodeURIComponent(machineId)}` : null
  return (
    <section className="fac-rv-checks" aria-label={title}>
      <div className="fac-rv-checks-head"><h2 className="type-section">{title}</h2>{place && <Button kind="ghost" size="sm" to={place}>Open {machine}</Button>}</div>
      {checks.length > 0 ? <Rows checks={checks} /> : evidence
        ? <div className="fac-rv-untested"><p>This repository has no checks on {machine}, so nothing was tested.</p><p>Add one there: <code>{leganCommand('repo add . --check "npm test"')}</code></p></div>
        : <div className="fac-rv-untested"><p>Legan didn’t get the result of this build.</p></div>}
    </section>
  )
}

export function PassedChecks({ attempt }: { attempt: WorkAttempt }) {
  const checks = checksOf(attempt).filter(clean)
  const [open, setOpen] = useState(false)
  if (!checks.length) return null
  return (
    <section className="fac-rv-checks" aria-label="Checks that passed">
      <h2><Button kind="ghost" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>{plural(checks.length, 'check', 'checks')} passed <Icon name="caretDown" className={'chev' + (open ? '' : ' shut')} /></Button></h2>
      <Collapse open={open}><Rows checks={checks} /></Collapse>
    </section>
  )
}
