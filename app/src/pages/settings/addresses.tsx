import { useCallback, useEffect, useState } from 'react'
import type { AddressState } from '../../../../shared/index.ts'
import { recentText } from '../../lib/when.ts'
import { Button, toast } from '../../design-system/index.ts'
import { addressCalls } from './addressCalls.ts'
import { useDates } from './dates.ts'
import { failureOf } from './remoteChannels.ts'

const AGAIN_MS = 1000

export type Addresses = { of: (source: string) => AddressState | undefined; check: (source: string) => Promise<void> }

export function useAddresses(machine: string, changed: string): Addresses {
  const [known, setKnown] = useState<{ machine: string; states: AddressState[] }>({ machine, states: [] })
  const [turn] = useState(() => ({ now: 0 }))
  const states = known.machine === machine ? known.states : []
  const waiting = states.some(({ check }) => check?.state === 'checking')
  const read = useCallback(async () => {
    const mine = ++turn.now
    const next = await addressCalls.read(machine).catch(() => null)
    if (next && mine === turn.now) setKnown({ machine, states: next })
  }, [machine, turn])
  useEffect(() => {
    if (changed) void read()
    return () => { turn.now++ }
  }, [read, changed, turn])
  useEffect(() => {
    if (!changed) return
    const look = () => { if (!document.hidden) void read() }
    const timer = waiting ? setInterval(look, AGAIN_MS) : undefined
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', look)
      document.removeEventListener('visibilitychange', look)
    }
  }, [read, changed, waiting])
  const check = async (source: string) => {
    try {
      await addressCalls.check(machine, source)
    } catch (error) {
      toast(failureOf(error)?.message ?? 'Couldn’t check it. Try again.', { tone: 'error' })
    }
    await read()
  }
  return { of: source => states.find(state => state.source === source), check }
}

export function AddressLines({ name, state, onCheck }: { name: string; state: AddressState; onCheck: () => Promise<void> }) {
  const d = useDates()
  const [asking, setAsking] = useState(false)
  const { text, warning, mayCheck, check } = state
  const busy = asking || check?.state === 'checking'
  const press = async () => {
    setAsking(true)
    await onCheck()
    setAsking(false)
  }
  return (
    <>
      {text && <span className="pc-line">{text}</span>}
      {warning && <span className="pc-line pc-problem">{warning}</span>}
      <span className="pc-line" role="status">{check && <>{check.text}{check.at && ` Checked ${recentText(check.at) ?? d.when(check.at)}.`}</>}</span>
      {mayCheck && <span className="pc-run"><Button size="sm" disabled={busy} aria-label={`Check the address of ${name}`} onClick={press}>{busy ? 'Checking…' : 'Check address'}</Button></span>}
    </>
  )
}
