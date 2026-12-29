import { useEffect, useEffectEvent, useState } from 'react'
import { Button, CodeBlock, Dialog, Icon, SettingsCard, SettingsRow, toast } from '../../../design-system/index.ts'
import { api } from '../../../lib/remote/index.ts'
import { recentText, whenText } from '../../../lib/when.ts'
import { useFleet } from '../kit/fleet.ts'
import { waitForLook, type LookFailure } from './look.ts'
import type { BuildAccess } from './mayBuild.ts'
import type { Readiness, ReadyRow, RowFix, RowState } from './readiness.ts'
import type { FixAction } from './target.ts'
import './ready.css'

const MARKS: Record<RowState, { icon: string; words: string }> = {
  good: { icon: 'facTests', words: 'Set up' },
  fix: { icon: 'alert', words: 'To fix' },
  advice: { icon: 'alert', words: 'Not needed to build' },
  unknown: { icon: 'help', words: '' },
  waiting: { icon: 'facHollow', words: '' },
}

export type OnFix = (does: FixAction, machine: string | null, at: string | undefined) => void

type ReadyListProps = Readiness & { access: BuildAccess; checking: boolean; onRetry: () => void; onFix: OnFix; repositories?: string; idle?: readonly FixAction[] }

export function ReadyList({ rows, note, access, checking, onRetry, onFix, repositories, idle = [] }: ReadyListProps) {
  const [opened, setOpened] = useState<ReadyRow['id'] | null>(null)
  const { busy, resume } = useResume()
  const fixing = rows.find(one => one.id === opened)
  const text = fixing?.fix?.text
  useEffect(() => {
    if (!opened || text) return
    setOpened(null)
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`.ft-ready [data-ready=${opened}]`)?.focus())
  }, [opened, text])
  const act = ({ id }: ReadyRow, { does, machine = null, at }: RowFix) => {
    if (!does) return setOpened(id)
    if (does === 'resume') return machine ? resume(machine) : undefined
    onFix(does, machine, at)
  }
  return (
    <>
      <SettingsCard flush className="ft-ready">
        {(access.mayBuild === false || (access.mayBuild === null && access.failed)) && (
          <SettingsRow size="sm" label={<><Icon name="shield" size={16} className="ft-mark" />Build access</>}>
            <span className="ft-value">{access.mayBuild === false ? 'Not open yet' : 'Not known'}</span>
            {access.mayBuild === null && <Button size="sm" loading={access.asking} aria-label="Try again, Build access" onClick={access.retry}>Try again</Button>}
          </SettingsRow>
        )}
        {rows.map(one => {
          const { icon, words } = MARKS[one.state]
          const fix = one.fix && !(one.fix.does && one.fix.does !== 'resume' && idle.includes(one.fix.does)) ? one.fix : null
          return (
            <SettingsRow key={one.id} size="sm" data-ready={one.id} data-state={one.state} tabIndex={-1} label={<><Icon name={icon} size={16} className="ft-mark" />{one.label}{words && <span className="sr-only">, {words.toLowerCase()}</span>}</>}>
              <span className="ft-value">{one.id === 'repository' && one.state === 'good' && repositories ? <Button kind="ghost" size="sm" className="ft-repository" to={repositories}>{one.value}</Button> : one.value}</span>
              {fix && <Button size="sm" loading={busy !== null && busy === fix.machine && fix.does === 'resume'} aria-label={`${fix.verb}, ${one.label}`} onClick={() => act(one, fix)}>{fix.verb}</Button>}
            </SettingsRow>
          )
        })}
      </SettingsCard>
      {note && <p className="ft-ready-note">{note}</p>}
      {fixing?.fix?.text && <HowTo row={fixing} fix={fixing.fix} checking={checking} onRetry={onRetry} onClose={() => setOpened(null)} />}
    </>
  )
}

function useResume() {
  const { computers } = useFleet()
  const [busy, setBusy] = useState<string | null>(null)
  const name = (id: string) => computers.find(one => one.id === id)?.name ?? 'The computer'
  const resume = (id: string) => {
    setBusy(id)
    api().machines.setPaused(id, false).then(
      () => toast(`“${name(id)}” takes new work`),
      () => toast(`Couldn’t resume “${name(id)}”. Try again.`, { tone: 'error' }),
    ).finally(() => setBusy(null))
  }
  return { busy, resume }
}

function useLook(machine: string | null, onRetry: () => void) {
  const { computers, accounts } = useFleet()
  const computer = computers.find(one => one.id === machine)
  const lookedAt = computer?.lookedAt ?? null
  const [from, setFrom] = useState<{ lookedAt: string | null } | null>(null)
  const [ended, setEnded] = useState<'looked' | LookFailure | null>(null)
  const end = useEffectEvent((how: 'looked' | LookFailure) => {
    setFrom(null)
    setEnded(how)
    if (typeof how === 'string') onRetry()
  })
  useEffect(() => {
    if (from && lookedAt !== from.lookedAt) end('looked')
  }, [from, lookedAt])
  useEffect(() => {
    if (!from || !machine) return undefined
    return waitForLook(() => api().machines.look(machine), failure => end(failure))
  }, [from, machine])
  const again = () => {
    setEnded(null)
    if (computer?.status === 'online') return setFrom({ lookedAt })
    setEnded('looked')
    onRetry()
  }
  const last = lookedAt ?? accounts.filter(one => one.machine === machine).map(one => one.checkedAt ?? '').toSorted().at(-1)
  const age = last ? recentText(last) ?? whenText(last, { mid: true }) : null
  return { again, looking: from !== null, ended, silence: `${computer?.name ?? 'The computer'} didn’t answer.${age ? ` Checked ${age}.` : ''}` }
}

function HowTo({ row, fix, checking, onRetry, onClose }: { row: ReadyRow; fix: RowFix; checking: boolean; onRetry: () => void; onClose: () => void }) {
  const { again, looking, ended, silence } = useLook(fix.machine ?? null, onRetry)
  const busy = looking || (ended !== null && checking)
  return (
    <Dialog title={fix.verb} width={480} onClose={onClose} className="ft-how" footer={<Button kind="primary" loading={busy} onClick={again}>Check again</Button>}>
      <div className="dialog-body">
        <p>{fix.text}</p>
        {fix.command && <CodeBlock code={fix.command} filename="Terminal" />}
        <p role="status" className="ft-still">{!ended || busy ? '' : typeof ended === 'object' ? ended.problem : ended === 'silent' ? silence : `Not yet. ${row.label}: ${row.value}.`}</p>
      </div>
    </Dialog>
  )
}
