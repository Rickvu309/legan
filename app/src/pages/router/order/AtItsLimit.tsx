import type { AgentId } from '../../../../../shared/index.ts'
import { AGENT_NAME } from '../../../lib/agent/agentSession.ts'
import { Button, SettingsRow, SettingsSection, openDialog } from '../../../design-system/index.ts'
import { accountFor, listFor, needsYes, nextFor, restOf, rowsOf, type Named } from '../../../lib/order/order.ts'
import { CHANGE_ORDER, atLimitLine, goesInOrder, nameIn, noteOf, orderTitle, waitsLine } from '../../../lib/order/orderWords.ts'
import { useOrder } from '../../../lib/order/useOrder.ts'
import { OrderDialog } from './OrderDialog.tsx'

export const openOrder = (agent: AgentId): void => openDialog(close => <OrderDialog agent={agent} onClose={close} />)

export function AtItsLimit({ agent, one, name }: { agent: AgentId; one: Named; name: string }) {
  const { order, accounts, names, at } = useOrder()
  const account = accountFor(accounts.filter(found => found.agent === agent), one)
  if (!account) return null
  const list = listFor(order, agent)
  const next = nextFor(account, list, accounts, at)
  const entry = accountFor(list, account)
  const skipped = entry && needsYes(account, entry) ? noteOf({ key: '', entry, account }, { last: true, name })!.text : null
  return (
    <SettingsSection size="sm" title="At its limit" actions={<Button size="sm" aria-label={`${CHANGE_ORDER}: ${AGENT_NAME[agent]}`} onClick={() => openOrder(agent)}>{CHANGE_ORDER}</Button>}>
      <p>{atLimitLine(agent, { name, rests: !!restOf(account, at), costs: account.costs, inOrder: !!entry, skipped, any: list.length > 0, next: next && { name: nameIn(names, next) ?? next.label, state: next.state } })}</p>
    </SettingsSection>
  )
}

export function useNextAtLimit(): (source: string | null) => { work: string; name: string; waits: string | null } | null {
  const { order, accounts, names, at } = useOrder()
  return source => {
    const account = accountFor(accounts, { source })
    const list = account ? listFor(order, account.agent) : []
    const next = account && restOf(account, at) && accountFor(list, account) ? nextFor(account, list, accounts, at) : null
    if (!next) return null
    const name = nameIn(names, next) ?? next.label
    return { work: `new work for ${AGENT_NAME[next.agent]}`, name, waits: waitsLine(name, next.state) }
  }
}

const NONE = 'No order yet. New work waits when its account has reached its limit.'

export function OrderRows() {
  const { order, accounts, names } = useOrder()
  const agents = [...new Set(accounts.map(({ agent }) => agent))].filter(agent => listFor(order, agent).length > 0 || accounts.filter(one => one.agent === agent).length > 1)
  return agents.map(agent => (
      <SettingsRow key={agent} className="pc-goes" data-part={`order:${agent}`} label={orderTitle(agent)} description={goesInOrder(rowsOf(listFor(order, agent), accounts), names) ?? NONE}>
        <Button size="sm" aria-label={`${CHANGE_ORDER}: ${AGENT_NAME[agent]}`} onClick={() => openOrder(agent)}>{CHANGE_ORDER}</Button>
      </SettingsRow>
  ))
}
