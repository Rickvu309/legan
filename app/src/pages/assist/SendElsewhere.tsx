import type { SourcePick } from '../../../../shared/index.ts'
import { Button, Menu, usePopover } from '../../design-system/index.ts'
import { choicesFor, useAccounts } from '../../lib/accounts/accounts.ts'
import { beforePick } from '../../lib/firstPick/firstPick.ts'
import { useStore } from '../../lib/store.ts'
import { pendingOf, runAgain } from './sessions.ts'
import { asksAgent } from './work/sendReason.ts'
import { useWorkTarget } from './workTarget.ts'

function usePlaces(session: string, run: string): { another: boolean; others: ReturnType<typeof choicesFor> } {
  const pick = useStore(s => (pendingOf(s, session)?.input as { pick?: SourcePick } | undefined)?.pick ?? null)
  const { chooses, refused } = useWorkTarget({ kind: 'chat', sessionId: session, pick })
  const another = !asksAgent(refused?.reason)
  const record = useStore(s => s.agentRuns?.find(one => one.id === run))
  const chosen = !another ? null : record?.choice?.source ?? pick?.source
  const accounts = useAccounts()
  if (!chooses || record?.work) return { another, others: [] }
  const others = choicesFor(record?.choice?.kind ?? 'chat', accounts).filter(({ value }) => value !== chosen)
  return { another, others: others.some(({ disabled }) => !disabled) ? others : [] }
}

export const useElsewhere = (session: string, run: string) => usePlaces(session, run).others

export function SendElsewhere({ session, run, onSent }: { session: string; run: string; onSent: (button: HTMLElement) => void }) {
  const { another, others } = usePlaces(session, run)
  const accounts = useAccounts()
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
