import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { Computer, TailscaleOnComputer } from '../../../../shared/index.ts'
import { isWindows } from '../../lib/agent/computer.ts'
import { failedText, hubCalls } from './hubCalls.ts'
import { tailscaleBook, type AllTold, type Followed, type TailscaleBook } from './tailscaleBook.ts'
import { signInView, type SignInView } from './tailscaleSignIn.ts'

const ASKING = { tone: 'pending', label: 'Asking…' } as const

export function useTailscaleBook(hub: string | undefined, computers: readonly Followed[]): TailscaleBook {
  const book = useMemo(() => tailscaleBook((machine, signal) => hubCalls.tailscale(machine, machine === hub ? undefined : hub, signal), () => document.hidden), [hub])
  useEffect(() => book.follow(computers), [book, computers])
  useEffect(() => {
    const stop = book.start()
    window.addEventListener('focus', book.look)
    document.addEventListener('visibilitychange', book.look)
    return () => {
      stop()
      window.removeEventListener('focus', book.look)
      document.removeEventListener('visibilitychange', book.look)
    }
  }, [book])
  return book
}

export const useTold = ({ listen, told }: TailscaleBook): AllTold => useSyncExternalStore(listen, told)

type Asked = { computer: Computer | undefined; machine: string; name: string; hub?: string | undefined; open?: boolean }

export type OnTailscale = { waits: boolean; state: TailscaleOnComputer | null | undefined; view: SignInView | null; trouble: string | null; press: () => Promise<void>; read: () => Promise<void> }

export function useTailscale(book: TailscaleBook, { computer, machine, name, hub, open = true }: Asked): OnTailscale {
  const told = useTold(book)[machine]
  const [trouble, setTrouble] = useState<string | null>(null)
  const [pressing, setPressing] = useState(false)
  const asks = !!computer && !isWindows(computer)
  useEffect(() => open ? book.watch(machine) : undefined, [book, machine, open])
  const read = useMemo(() => async () => { await book.readAnew(machine) }, [book, machine])
  const state = told?.state
  const view = signInView(state, { name, hub, computer })
  const press = async () => {
    setTrouble(null)
    setPressing(true)
    try {
      book.signed(machine, await hubCalls.signIn(machine))
    } catch (error) {
      setTrouble(failedText(error, `Legan couldn’t ask ${name}. Try again.`))
      void read()
    }
    setPressing(false)
  }
  const shown = pressing && view?.act ? { ...view, problem: null, mark: ASKING, act: { ...view.act, wait: ASKING.label } } : view
  return { waits: asks && !told, state, view: shown, trouble, press, read }
}
