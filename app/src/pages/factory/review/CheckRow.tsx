import { useState, type ReactNode } from 'react'
import type { WorkCheck } from '../../../../../shared/index.ts'
import { Button, Collapse, Icon } from '../../../design-system/index.ts'
import { VisibleText } from './changes/parts.tsx'
import { CheckLog } from './CheckLog.tsx'
import { checkLook, resultOf, sinceOf } from './words.ts'
import './review.css'

const nameless = ({ name, command }: WorkCheck): boolean => name === command || (name.endsWith('…') && command.startsWith(name.slice(0, -1)))
export const clean = (check: WorkCheck): boolean => check.status === 'passed' && !check.reason

export const Why = ({ since, children }: { since?: WorkCheck['before']; children: ReactNode }) => <span className="fac-rv-check-why" data-since={since}>{children}</span>

type BoxProps = { look: string; icon: string; name: ReactNode; command?: string; result?: string; under?: ReactNode; check: WorkCheck }

export function Box({ look, icon, name, command, result, under, check }: BoxProps) {
  const [open, setOpen] = useState(false)
  return (
    <li className="fac-rv-check" data-check={look}>
      <Button kind="ghost" className="fac-rv-check-head press-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={icon} className="fac-rv-check-mark" />
        <span className="fac-rv-check-content">
          <span className="fac-rv-check-task">
            <span className="fac-rv-check-name">{name}</span>
            {command && <code><VisibleText text={command} /></code>}
          </span>
          {result && <span className="fac-rv-check-result">{result}</span>}
          {under}
        </span>
        <Icon name="caretDown" className={'chev' + (open ? '' : ' shut')} />
      </Button>
      <Collapse open={open}><div className="fac-rv-check-log"><CheckLog check={check} open={open} /></div></Collapse>
    </li>
  )
}

export function Row({ check }: { check: WorkCheck }) {
  const since = sinceOf(check)
  return (
    <Box check={check} look={check.status === 'passed' && check.reason ? 'doubt' : check.status} icon={checkLook(check.status).icon} result={resultOf(check)}
      name={<VisibleText text={nameless(check) ? check.command : check.name} />} {...(!nameless(check) && { command: check.command })}
      under={<>{since && <Why since={check.before}><VisibleText text={since} /></Why>}{check.reason && <Why><VisibleText text={check.reason} /></Why>}</>} />
  )
}
