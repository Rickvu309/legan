import type { SourcePick } from '../../../../shared/index.ts'
import { Button, Menu, usePopover } from '../../design-system/index.ts'
import { choicesFor, useAccounts } from '../../lib/accounts/accounts.ts'
import { beforePick } from '../../lib/firstPick/firstPick.ts'
import { useStore } from '../../lib/store.ts'
import { pendingOf, runAgain } from './sessions.ts'
import { useWorkTarget } from './workTarget.ts'

export function useElsewhere(session: string, run: string): ReturnType<typeof choicesFor> {
  const { chooses } = useWorkTarget({ kind: 'chat', sessionId: session })
  const record = useStore(s => s.agentRuns?.find(one => one.id === run))
  const unsent = useStore(s => (pendingOf(s, session)?.input as { pick?: SourcePick } | undefined)?.pick?.source)
  const chosen = record?.choice?.source ?? unsent
  const accounts = useAccounts()
  if (!chooses || record?.work) return []
  const others = choicesFor(record?.choice?.kind ?? 'chat', accounts).filter(({ value }) => value !== chosen)
  return others.some(({ disabled }) => !disabled) ? others : []
}

export function SendElsewhere({ session, run, onSent }: { session: string; run: string; onSent: (button: HTMLElement) => void }) {
  const others = useElsewhere(session, run)
  const accounts = useAccounts()
  const menu = usePopover<HTMLButtonElement>()
  if (!others.length) return null
  const send = (source: string) => beforePick(accounts.find(one => one.source === source)?.hub, () => {
    if (menu.ref.current) onSent(menu.ref.current)
    void runAgain(session, source)
  })
  return (
    <>
      <Button ref={menu.ref} size="sm" aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}>Send to another account</Button>
      {menu.open && (
        <Menu anchor={menu.anchor} onClose={menu.close} align="start" width={340}
          items={others.map(({ value, label, description, disabled }) => ({ id: value, label, trail: description, disabled, onSelect: () => send(value) }))} />
      )}
    </>
  )
}
