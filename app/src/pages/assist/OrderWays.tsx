import type { AgentId, AgentRun, QueuedCause, WorkKind } from '../../../../shared/index.ts'
import { Button, Menu, usePopover } from '../../design-system/index.ts'
import { choicesFor, useAccounts } from '../../lib/accounts/accounts.ts'
import { AGENT_NAME } from '../../lib/agent/agentSession.ts'
import { beforePick } from '../../lib/firstPick/firstPick.ts'
import { heldAt, waitsForYes, type WaitsAt } from '../../lib/order/order.ts'
import { CHANGE_ORDER } from '../../lib/order/orderWords.ts'
import { useOrder } from '../../lib/order/useOrder.ts'
import { actions } from '../../shell/actions.ts'
import { byHand, type Touched } from './pick.ts'

type Waits = { cause: QueuedCause | string | null; agent: AgentId | null | undefined; source?: string | null | undefined }

const MAY_ASK: ReadonlySet<string | null> = new Set(['agent_not_ready', 'source_gone'])

export function useWaitsForYes(wait: Waits | null): AgentId | null {
  const { order, accounts } = useOrder(!!wait && MAY_ASK.has(wait.cause))
  return wait?.agent && waitsForYes({ cause: wait.cause, agent: wait.agent, source: wait.source }, order, accounts) ? wait.agent : null
}

export function useHeldAt(run: Pick<AgentRun, 'agent' | 'choice' | 'work'> | null | undefined, asks: boolean): WaitsAt | null {
  const { order, accounts } = useOrder(asks)
  return asks && run?.choice && !run.work ? heldAt({ agent: run.agent, source: run.choice.source, label: run.choice.label }, order, accounts) : null
}

export function ChangeOrder({ agent }: { agent: AgentId | null }) {
  const { known } = useOrder(false)
  if (!agent || !known || !actions.openOrder) return null
  return <Button size="sm" aria-label={`${CHANGE_ORDER}: ${AGENT_NAME[agent]}`} onClick={() => actions.openOrder!(agent)}>{CHANGE_ORDER}</Button>
}

export function OrderWays({ agent, kind = 'chat', onChoose }: { agent: AgentId | null; kind?: WorkKind; onChoose: (pick: Touched & { source: string }) => void }) {
  const accounts = useAccounts()
  const menu = usePopover<HTMLButtonElement>()
  if (!agent) return null
  const choices = choicesFor(kind, accounts).filter(({ disabled }) => !disabled)
  const choose = (source: string) => {
    const to = accounts.find(one => one.source === source)!
    beforePick(to.hub, () => onChoose({ agent: to.agent, source, model: null, ...byHand(to.agent) }), to)
  }
  return (
    <>
      <ChangeOrder agent={agent} />
      {choices.length > 0 && <Button ref={menu.ref} size="sm" aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}>Choose an account</Button>}
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="start" width={340} items={choices.map(({ value, label, description }) => ({ id: value, label, trail: description, onSelect: () => choose(value) }))} />}
    </>
  )
}
