import { useEffect, useRef, useState } from 'react'
import type { AgentId, OrderAccount } from '../../../../../shared/index.ts'
import { Button, Callout, ConfirmDialog, Dialog, IconButton, useFlip } from '../../../design-system/index.ts'
import { keyFor, listFor, notIn, rowsOf, withAccount, withMoved, without, type OrderRow } from '../../../lib/order/order.ts'
import { NEVER_MOVED, kindLine, movedLine, nameIn, noteOf, orderTitle, stateLine, yesTo } from '../../../lib/order/orderWords.ts'
import { askAccountsAgain, changeOrder, forgetProblem, useOrder } from '../../../lib/order/useOrder.ts'
import { useTime } from '../../../lib/presentation.ts'
import { useReorder, type Move } from '../../../lib/reorder/useReorder.ts'
import { useMyComputers } from '../mine.ts'
import './order.css'

type Asks = { account: OrderAccount; name: string; adds: boolean }

const hubOf = ({ source, account }: OrderAccount): string | null => account === undefined ? null : source.split('/')[2] ?? null

export function OrderDialog({ agent, onClose }: { agent: AgentId; onClose: () => void }) {
  const { order, saving, problem, accounts, read, failed, names, at } = useOrder()
  const computers = useMyComputers()
  const time = useTime()
  const [said, setSaid] = useState('')
  const [asks, setAsks] = useState<Asks | null>(null)
  const body = useRef<HTMLDivElement>(null)
  const next = useRef<string | null>(null)
  const saved = listFor(order, agent)
  const rows = rowsOf(saved, accounts)
  const others = notIn(saved, agent, accounts)
  const nameOf = ({ entry }: OrderRow) => nameIn(names, entry) ?? 'Removed account'
  const lineOf = (account: OrderAccount) => {
    const hub = computers.find(({ id }) => id === hubOf(account))?.name ?? null
    return time([kindLine(account, hub), stateLine(account, at)].filter(Boolean).join('. '))
  }

  const place = (key: string, to: number) => {
    const from = rows.findIndex(row => row.key === key)
    const where = Math.max(0, Math.min(rows.length - 1, to))
    if (from < 0 || from === where) return
    const held = document.activeElement
    changeOrder(agent, list => withMoved(list, key, to))
    setSaid(movedLine(nameOf(rows[from]!), where, rows.length))
    requestAnimationFrame(() => { if (held instanceof HTMLElement && held.isConnected && document.activeElement === document.body) held.focus() })
  }
  const { list, drag, move } = useReorder(rows.length, place)
  const shown = drag ? rowsOf(withMoved(saved, drag.id, drag.to), accounts) : rows
  useFlip(list, [shown.map(({ key }) => key).join()], { skipOnKey: true })

  useEffect(() => askAccountsAgain(), [])
  useEffect(() => { if (problem) askAccountsAgain() }, [problem])
  useEffect(() => () => forgetProblem(), [])
  useEffect(() => {
    if (!next.current || asks) return
    const target = body.current?.querySelector<HTMLElement>(next.current) ?? body.current
    next.current = null
    requestAnimationFrame(() => target?.focus({ preventScroll: true }))
  })

  const put = (account: OrderAccount, name: string) => {
    next.current = `[data-id="${CSS.escape(keyFor(account))}"] button`
    changeOrder(agent, entries => withAccount(entries, account, new Date()))
    setSaid(`${name} is in your order.`)
  }
  const add = (account: OrderAccount) => {
    const name = nameIn(names, account) ?? account.label
    if (account.costs) setAsks({ account, name, adds: true })
    else put(account, name)
  }
  const take = (row: OrderRow, n: number) => {
    const after = rows[n + 1] ?? rows[n - 1]
    next.current = after ? `[data-id="${CSS.escape(after.key)}"] button` : '[data-add] button'
    changeOrder(agent, entries => without(entries, row.key))
    setSaid(`${nameOf(row)} is not in your order now.`)
  }

  return (
    <Dialog title={orderTitle(agent)} width={560} onClose={onClose}>
      <div ref={body} className="dialog-body order" tabIndex={-1} aria-busy={saving || undefined}>
        <p className="sr-only" role="status">{said}</p>
        <p>When an account reaches its limit, new work goes to the next one here that hasn’t reached its limit. Each change is saved at once.</p>
        {problem && <Callout tone="error" size="sm"><span role="alert">{problem}</span></Callout>}
        {!read && (failed
          ? <Callout tone="error" size="sm"><span role="alert">Legan couldn’t load your accounts.</span> <Button size="sm" onClick={askAccountsAgain}>Try again</Button></Callout>
          : <p role="status">Loading your accounts…</p>)}
        {read && <>
          {rows.length ? (
            <ul className="order-list" ref={list} aria-label="In the order" data-moving={!!drag || undefined}>
              {shown.map((row, n) => (
                <Row key={row.key} row={row} n={n} count={shown.length} name={nameOf(row)} line={row.account && lineOf(row.account)} move={move(row.key, n)}
                  onRemove={() => take(row, n)} onYes={() => setAsks({ account: row.account!, name: nameOf(row), adds: false })} />
              ))}
            </ul>
          ) : <p>No account is in the order yet, so new work waits when its account has reached its limit.</p>}
          {others.length > 0 && <>
            <h3>Not in the order</h3>
            <ul className="order-list" aria-label="Not in the order" data-add>
              {others.map(account => {
                const name = nameIn(names, account) ?? account.label
                return (
                  <li key={keyFor(account)} className="order-row">
                    <div className="order-text"><b>{name}</b><span>{lineOf(account)}</span></div>
                    <Button size="sm" aria-label={`Add ${name}`} onClick={() => add(account)}>Add</Button>
                  </li>
                )
              })}
            </ul>
          </>}
          <p className="order-foot">{NEVER_MOVED}</p>
        </>}
      </div>
      {asks && <CostQuestion {...asks} onAnswer={yes => {
        setAsks(null)
        if (yes) put(asks.account, asks.name)
      }} />}
    </Dialog>
  )
}

function CostQuestion({ name, adds, onAnswer }: Asks & { onAnswer: (yes: boolean) => void }) {
  return <ConfirmDialog {...yesTo(name)} confirm={adds ? `Add ${name}` : `Allow ${name}`} onClose={onAnswer} />
}

type RowProps = { row: OrderRow; n: number; count: number; name: string; line: string | null; move: Move; onRemove: () => void; onYes: () => void }

function Row({ row, n, count, name, line, move, onRemove, onYes }: RowProps) {
  const note = noteOf(row, { last: n === count - 1, name })
  return (
    <li className="order-row" data-id={row.key} data-flip-key={row.key} data-dragging={move.dragging || undefined} onKeyDown={move.keys}>
      <IconButton icon="grip" size="sm" className="order-grip" label={`Reorder ${name}`} tooltip="Drag to reorder" keys="Alt ↑↓" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" onPointerDown={move.grab} />
      <div className="order-text">
        <b>{name}</b>
        {line && <span>{line}</span>}
        {note && <span className="order-note">{note.text}{note.asks && <Button size="sm" aria-label={`Allow the cost of ${name}`} onClick={onYes}>Allow</Button>}</span>}
      </div>
      <div className="order-acts">
        <IconButton icon="chevronUp" size="sm" label={`Move ${name} up`} tooltip="Move up" disabledReason={move.first ? 'It’s first already.' : undefined} onClick={() => move.by(-1)} />
        <IconButton icon="chevronDown" size="sm" label={`Move ${name} down`} tooltip="Move down" disabledReason={move.last ? 'It’s last already.' : undefined} onClick={() => move.by(1)} />
        <IconButton icon="close" size="sm" label={`Remove ${name} from the order`} tooltip="Remove" onClick={onRemove} />
      </div>
    </li>
  )
}
