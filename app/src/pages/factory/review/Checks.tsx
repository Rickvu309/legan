import { useState, type Ref } from 'react'
import type { TouchedFile, WithoutChange, WorkAttempt, WorkEvidence } from '../../../../../shared/index.ts'
import { Button, Collapse, Icon } from '../../../design-system/index.ts'
import { addRepository } from '../../../lib/agent/fixes.ts'
import { useStore } from '../../../lib/store.ts'
import { untested } from '../attempts/checks.ts'
import { computersPath } from '../frame/paths.ts'
import { checksOf } from '../gaps.ts'
import { whenText } from '../kit/clock.ts'
import { StepLine } from '../kit/Step.tsx'
import { CLEAN_COPY } from '../kit/repository.ts'
import { VisibleText } from './changes/parts.tsx'
import { Box, clean, Row, Why } from './CheckRow.tsx'
import { Fits } from './Fits.tsx'
import { NotListed } from './NotListed.tsx'
import { Head } from './Head.tsx'
import { OnlineChecks } from './OnlineChecks.tsx'
import { PathLink } from './Place.tsx'
import { useShortList } from '../kit/ShortList.tsx'
import { byWeight, comparison, plural, ranked, TOUCHED } from './words.ts'

const WITHOUT: Record<WithoutChange['result'], { title: string; text?: string; icon: string; look: string }> = {
  fail: { title: 'Without the change, the checks fail', text: 'The tests notice this change. That doesn’t mean they cover all of it.', icon: 'info', look: 'hint' },
  pass: { title: 'Without the change, the checks still pass', text: 'The new tests don’t show that it works.', icon: 'alert', look: 'doubt' },
  none: { title: 'No test was added or changed', icon: 'info', look: 'hint' },
  not_run: { title: 'Legan couldn’t run the checks without the change', text: 'So it isn’t known whether the new tests show that it works.', icon: 'statusBacklog', look: 'not_run' },
}

function Without({ without: { result, log, note } }: { without: WithoutChange }) {
  const { title, text, icon, look } = WITHOUT[result]
  const why = note ?? text
  const under = why && <Why><VisibleText text={why} /></Why>
  if (!log) return <li className="fac-rv-check is-plain" data-check={look}><div className="fac-rv-check-head"><Icon name={icon} className="fac-rv-check-mark" /><span className="fac-rv-check-content"><span className="fac-rv-check-name">{title}</span>{under}</span></div></li>
  return <Box look={look} icon={icon} name={title} under={under} check={{ name: 'the checks without the change', command: '', status: result === 'pass' ? 'passed' : 'failed', exitCode: null, durationMs: null, log }} />
}

const FILES = 8

function Touched({ touched, left = 0 }: { touched: readonly TouchedFile[]; left?: number }) {
  const rows = byWeight(touched)
  const { shown, more } = useShortList(rows, { first: FILES })
  if (!rows.length) return null
  return (
    <section className="fac-rv-touched" aria-label="Tests and checks in this change">
      <h3 className="fac-rv-label">Tests and checks in this change</h3>
      <ul>{shown.map(({ path, how }) => <li key={`${path}:${how}`}><PathLink path={path} /><span>{TOUCHED[how].word}</span></li>)}</ul>
      {more}
      <NotListed n={left} />
    </section>
  )
}

function Unread({ files, more = 0 }: NonNullable<WorkEvidence['unread']>) {
  const { shown, more: button } = useShortList(files, { first: FILES })
  return (
    <section className="fac-rv-touched" aria-label="Tests to look at yourself">
      <h3 className="fac-rv-label">Tests to look at yourself</h3>
      <p className="fac-rv-packages">Legan couldn’t read {files.length + more === 1 ? 'this changed test, so it doesn’t know if any test in it was switched off' : 'these changed tests, so it doesn’t know if any test in them was switched off'}.</p>
      <ul>{shown.map(path => <li key={path}><PathLink path={path} /></li>)}</ul>
      {button}
      <NotListed n={more} />
    </section>
  )
}

function listed(names: readonly string[], left = 0): string {
  const shown = names.length > 3 ? names.slice(0, 2) : names
  const more = names.length - shown.length + left
  return new Intl.ListFormat('en-US').format(more ? [...shown, plural(more, 'more package file', 'more package files')] : shown)
}

export function Checks({ attempt, section, open: undecided }: { attempt: WorkAttempt; section: Ref<HTMLElement>; open: boolean }) {
  const { evidence, target: { machine: id, machineName: machine } } = attempt
  const computer = useStore(s => s.computers?.find(one => one.id === id))
  const now = computer?.repos?.find(repo => repo.key === attempt.repository)?.checks ?? []
  const [open, setOpen] = useState(false)
  const all = checksOf(attempt)
  const shown = ranked(all.filter(check => !clean(check)))
  const passed = all.filter(clean)
  const without = comparison(all, evidence?.without)
  const changed = evidence?.packages?.changed ?? []
  return (
    <section ref={section} tabIndex={-1} className="fac-rv-checks" aria-label="Tests and checks">
      <Head title="Tests and checks" {...(all.length > 0 && { who: `Measured on ${machine}` })} />
      {all.length > 0 && changed.length > 0 && <p className="fac-rv-packages">This build changed <VisibleText text={listed(changed, evidence?.left?.packages)} />. {evidence?.again?.install?.status === 'passed' ? 'The packages were installed again for these checks.' : 'The packages are from before the build.'}</p>}
      {!all.length && <div className="fac-rv-untested"><p>{untested(attempt)}</p>{evidence && (now.length
        ? <p>{machine} has {now.length === 1 ? 'a check' : 'checks'} for this repository now.{!now.some(check => check.online) && ` The next build there runs ${now.length === 1 ? 'it' : 'them'}.`}</p>
        : <p>Add a check on {machine}, with your own commands. The next build there runs it. {CLEAN_COPY} <code>{addRepository(computer)}</code></p>)}</div>}
      {(shown.length > 0 || without) && <ul>{shown.map((check, i) => <Row key={`${check.name}:${i}`} check={check} />)}{without && <Without without={without} />}</ul>}
      {computer && shown.some(check => check.status === 'not_run' && !check.waits) && <Button size="sm" className="fac-rv-fix" to={computersPath(attempt.project, id, `repository:${attempt.repository}`)}>Open {machine} in Settings</Button>}
      {passed.length > 0 && (
        <div className="fac-rv-passed">
          <Button kind="ghost" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>{plural(passed.length, 'check', 'checks')} passed <Icon name="caretDown" className={'chev' + (open ? '' : ' shut')} /></Button>
          <Collapse open={open}><ul>{passed.map((check, i) => <Row key={`${check.name}:${i}`} check={check} />)}</ul></Collapse>
        </div>
      )}
      {undecided && <OnlineChecks key={attempt.id} attempt={attempt} />}
      {!undecided && evidence?.again && <p className="fac-rv-packages">The checks with the internet ran {whenText(evidence.again.at, { mid: true })}.</p>}
      {!undecided && attempt.press?.startedBy && <StepLine does="Checks started by" step={attempt.press.startedBy} />}
      {evidence?.touched && <Touched touched={evidence.touched} {...(evidence.left?.touched && { left: evidence.left.touched })} />}
      {evidence?.unread && <Unread {...evidence.unread} />}
      <Fits attempt={attempt} />
    </section>
  )
}
