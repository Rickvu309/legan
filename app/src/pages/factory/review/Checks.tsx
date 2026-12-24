import { useState } from 'react'
import type { WorkAttempt, WorkCheck } from '../../../../../shared/index.ts'
import { Button, Collapse, Icon } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { computersPath } from '../frame/paths.ts'
import { checksOf } from '../gaps.ts'
import { addRepository, CLEAN_COPY } from '../kit/repository.ts'
import { VisibleText } from './changes/parts.tsx'
import { CheckLog } from './CheckLog.tsx'
import { CHECK, plural, ranked, resultOf } from './words.ts'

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

const titleOf = (checks: readonly WorkCheck[]): string => {
  if (!checks.length) return 'Checks'
  if (checks.every(check => check.status === 'not_run')) return 'Checks that didn’t run'
  return checks.some(check => check.status === 'passed') ? 'Checks to look at' : 'Checks that didn’t pass'
}

export function OpenChecks({ attempt }: { attempt: WorkAttempt }) {
  const { evidence, target: { machine: id, machineName: machine } } = attempt
  const known = useStore(s => !!s.computers?.some(one => one.id === id))
  const all = checksOf(attempt)
  const checks = ranked(all.filter(check => !clean(check)))
  if (all.length > 0 && !checks.length) return null
  const title = titleOf(checks)
  return (
    <section className="fac-rv-checks" aria-label={title}>
      <h2 className="type-section">{title}</h2>
      {checks.length > 0 ? <Rows checks={checks} /> : evidence
        ? <div className="fac-rv-untested"><p>This repository has no checks on {machine}, so nothing was tested.</p><p>Add one there, with your own commands. {CLEAN_COPY} <code>{addRepository()}</code></p></div>
        : <div className="fac-rv-untested"><p>Legan didn’t get the result of this build.</p></div>}
      {known && checks.some(check => check.status === 'not_run') && <Button size="sm" className="fac-rv-fix" to={computersPath(attempt.project, id, `repository:${attempt.repository}`)}>Open {machine} in Settings</Button>}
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
