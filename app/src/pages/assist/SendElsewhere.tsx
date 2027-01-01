import type { SourcePick } from '../../../../shared/index.ts'
import { Button, Menu, usePopover } from '../../design-system/index.ts'
import { choicesFor } from '../../lib/accounts/accounts.ts'
import { beforePick } from '../../lib/firstPick/firstPick.ts'
import { useStore } from '../../lib/store.ts'
import { otherComputers } from './elsewhere.ts'
import { pendingOf, runAgain } from './sessions.ts'
import { modelAfterLeaving } from './leavesModel.ts'
import { useOutsideChoice } from './outsideChoice.tsx'
import { asksAgent } from './work/sendReason.ts'
import { useWorkTarget } from './workTarget.ts'

export function useElsewhere(session: string, run: string, reason?: string | null) {
  const pending = useStore(s => !!pendingOf(s, session))
  const pick = useStore(s => (pendingOf(s, session)?.input as { pick?: SourcePick } | undefined)?.pick ?? null)
  const { chooses, refused, answered, next, noneWith } = useWorkTarget({ kind: 'chat', sessionId: session, pick })
  const record = useStore(s => s.agentRuns?.find(one => one.id === run))
  const last = useStore(s => s.refusedRuns?.[session])
  const kind = record?.choice?.kind ?? 'chat'
  const previous = record?.choice?.source ?? pick?.source
  const { listed, outside } = useOutsideChoice(last?.run === run && last.code === 'not_held' ? last.code : reason ?? refused?.reason, kind, previous)
  const another = !!outside || !asksAgent(refused?.reason)
  const chosen = another ? previous : null
  const accounts = outside?.accounts ?? listed
  const computers = useStore(s => s.computers)
  const agentAccounts = useStore(s => s.agentAccounts)
  const aiSources = useStore(s => s.aiSources)
  const usual = useStore(s => s.computer.models)
  const none = (!chooses && !outside) || !!record?.work
  const others = none ? [] : choicesFor(kind, accounts).filter(({ value }) => value !== chosen)
  const named = others.map(one => {
    const to = accounts.find(({ source }) => source === one.value)
    return { ...one, model: to && !one.disabled ? modelAfterLeaving(record, to, { computers, agentAccounts, aiSources, usual }) : null }
  })
  const own = none || pending ? undefined : accounts.find(one => one.source === chosen && one.offered)
  const there = own ? otherComputers(record, own.source, { computers, agentAccounts, answered }).map(({ id, name }) => ({ value: own.source, label: `${own.name} on ${name}`, description: own.cost ?? undefined, disabled: false, machine: id })) : []
  const usable = named.some(({ disabled }) => !disabled) ? named : []
  return { session, next, noneWith, another, accounts, outside, others: [...there, ...usable], onlyComputers: there.length > 0 && !usable.length }
}

type Place = ReturnType<typeof choicesFor>[number] & { machine?: string; model?: string | null }

const trailOf = ({ description, model }: Place) => (model ? <span className="ses-sends-with">{description && <span>{description}</span>}<span>With {model}</span></span> : description)

type OnSent = (button: HTMLElement) => void

export function SendElsewhere({ session, run, onSent }: { session: string; run: string; onSent: OnSent }) {
  const places = useElsewhere(session, run)
  return <ElsewhereMenu places={places} onSent={onSent} />
}

export function ElsewhereMenu({ places, onSent }: { places: ReturnType<typeof useElsewhere>; onSent: OnSent }) {
  const { session, another, others, accounts, onlyComputers } = places
  const menu = usePopover<HTMLButtonElement>()
  if (!others.length) return null
  const send = (source: string, machine?: string) => {
    const to = accounts.find(one => one.source === source)
    beforePick(to?.hub, () => {
      if (menu.ref.current) onSent(menu.ref.current)
      void runAgain(session, source, machine)
    }, to)
  }
  return (
    <>
      <Button ref={menu.ref} size="sm" aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}>{onlyComputers ? 'Send to another computer' : another ? 'Send to another account' : 'Choose an agent'}</Button>
      {menu.open && (
        <Menu anchor={menu.anchor} onClose={menu.close} align="start" width={340}
          items={others.map((place: Place) => ({ id: place.machine ? `${place.value} ${place.machine}` : place.value, label: place.label, trail: trailOf(place), disabled: place.disabled, onSelect: () => send(place.value, place.machine) }))} />
      )}
    </>
  )
}
