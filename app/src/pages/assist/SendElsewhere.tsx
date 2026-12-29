import type { SourcePick } from '../../../../shared/index.ts'
import { Button, Menu, usePopover } from '../../design-system/index.ts'
import { choicesFor } from '../../lib/accounts/accounts.ts'
import { beforePick } from '../../lib/firstPick/firstPick.ts'
import { useStore } from '../../lib/store.ts'
import { pendingOf, runAgain } from './sessions.ts'
import { useOutsideChoice } from './outsideChoice.tsx'
import { asksAgent } from './work/sendReason.ts'
import { useWorkTarget } from './workTarget.ts'

export function useElsewhere(session: string, run: string, reason?: string | null) {
  const pick = useStore(s => (pendingOf(s, session)?.input as { pick?: SourcePick } | undefined)?.pick ?? null)
  const { chooses, refused } = useWorkTarget({ kind: 'chat', sessionId: session, pick })
  const record = useStore(s => s.agentRuns?.find(one => one.id === run))
  const last = useStore(s => s.refusedRuns?.[session])
  const kind = record?.choice?.kind ?? 'chat'
  const previous = record?.choice?.source ?? pick?.source
  const { listed, outside } = useOutsideChoice(last?.run === run && last.code === 'not_held' ? last.code : reason ?? refused?.reason, kind, previous)
  const another = !!outside || !asksAgent(refused?.reason)
  const chosen = another ? previous : null
  const accounts = outside?.accounts ?? listed
  const others = (!chooses && !outside) || record?.work ? [] : choicesFor(kind, accounts).filter(({ value }) => value !== chosen)
  return { session, another, accounts, outside, others: others.some(({ disabled }) => !disabled) ? others : [] }
}

type OnSent = (button: HTMLElement) => void

export function SendElsewhere({ session, run, onSent }: { session: string; run: string; onSent: OnSent }) {
  const places = useElsewhere(session, run)
  return <ElsewhereMenu places={places} onSent={onSent} />
}

export function ElsewhereMenu({ places, onSent }: { places: ReturnType<typeof useElsewhere>; onSent: OnSent }) {
  const { session, another, others, accounts } = places
  const menu = usePopover<HTMLButtonElement>()
  if (!others.length) return null
  const send = (source: string) => {
    const to = accounts.find(one => one.source === source)
    beforePick(to?.hub, () => {
      if (menu.ref.current) onSent(menu.ref.current)
      void runAgain(session, source)
    }, to)
  }
  return (
    <>
      <Button ref={menu.ref} size="sm" aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}>{another ? 'Send to another account' : 'Choose an agent'}</Button>
      {menu.open && (
        <Menu anchor={menu.anchor} onClose={menu.close} align="start" width={340}
          items={others.map(({ value, label, description, disabled }) => ({ id: value, label, trail: description, disabled, onSelect: () => send(value) }))} />
      )}
    </>
  )
}
