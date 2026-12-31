import type { AgentId } from '../../../../../shared/index.ts'
import { AGENT_NAME } from '../../../lib/agent/agentSession.ts'
import { Button, SettingsRow, SettingsSection, openDialog } from '../../../design-system/index.ts'
import { accountFor, listFor, nextFor, restOf, type Named } from '../../../lib/order/order.ts'
import { CHANGE_ORDER, atLimitLine, nameIn, orderTitle } from '../../../lib/order/orderWords.ts'
import { useOrder } from '../../../lib/order/useOrder.ts'
import { OrderDialog } from './OrderDialog.tsx'

export const openOrder = (agent: AgentId): void => openDialog(close => <OrderDialog agent={agent} onClose={close} />)

export function AtItsLimit({ agent, one, name }: { agent: AgentId; one: Named; name: string }) {
  const { order, accounts, names, at } = useOrder()
  const account = accountFor(accounts.filter(found => found.agent === agent), one)
  if (!account) return null
  const list = listFor(order, agent)
  const next = nextFor(account, list, accounts, at)
  return (
    <SettingsSection size="sm" title="At its limit" actions={<Button size="sm" aria-label={`${CHANGE_ORDER}: ${AGENT_NAME[agent]}`} onClick={() => openOrder(agent)}>{CHANGE_ORDER}</Button>}>
      <p>{atLimitLine(agent, { name, rests: !!restOf(account, at), costs: account.costs, inOrder: !!accountFor(list, account), any: list.length > 0, next: next && nameIn(names, next) })}</p>
    </SettingsSection>
  )
}

export function useNextAtLimit(): (source: string | null) => { work: string; name: string } | null {
  const { order, accounts, names, at } = useOrder()
  return source => {
    const account = accountFor(accounts, { source })
    const list = account ? listFor(order, account.agent) : []
    const next = account && restOf(account, at) && accountFor(list, account) ? nextFor(account, list, accounts, at) : null
    return next && { work: `new work for ${AGENT_NAME[next.agent]}`, name: nameIn(names, next) ?? next.label }
  }
}

const NONE = 'No order yet. New work waits when its account has reached its limit.'

export function OrderRows() {
  const { order, accounts, names } = useOrder()
  const agents = [...new Set(accounts.map(({ agent }) => agent))].filter(agent => listFor(order, agent).length > 0 || accounts.filter(one => one.agent === agent).length > 1)
  return agents.map(agent => {
    const said = listFor(order, agent).flatMap(entry => nameIn(names, entry) ?? [])
    return (
      <SettingsRow key={agent} className="pc-goes" data-part={`order:${agent}`} label={orderTitle(agent)} description={said.length ? `${said.join(', then ')}.` : NONE}>
        <Button size="sm" aria-label={`${CHANGE_ORDER}: ${AGENT_NAME[agent]}`} onClick={() => openOrder(agent)}>{CHANGE_ORDER}</Button>
      </SettingsRow>
    )
  })
}
