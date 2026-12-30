import { useEffect, useState } from 'react'
import type { BuildAccess } from '../target/mayBuild.ts'
import { accessReason, NOT_KNOWN } from '../target/notOpen.ts'
import type { Target } from '../target/useTarget.ts'

export const CHECKING = 'Legan is still checking your computers. Try again in a moment.'
export const MOVED = 'The page changed, so nothing was built.'

const WAITS_MS = 10_000

type Wait = { checking: boolean; late: string }

type BuildTarget = Pick<Target, 'checking' | 'mayWait' | 'ready'> & { state: Pick<Target['state'], 'blocked'> }

export function buildGate({ mayBuild, failed }: Pick<BuildAccess, 'mayBuild' | 'failed'>, { checking, mayWait, ready, state }: BuildTarget): Wait & { closed: string | null; waits: boolean; reason: string | null } {
  const pending = mayBuild === null && !failed
  const closed = pending ? null : accessReason(mayBuild)
  const waits = !closed && (mayWait || (pending && ready))
  const reason = closed ?? (ready || waits ? null : state.blocked?.says ?? 'Legan is still checking your computers.')
  return { closed, waits, reason, checking: checking || pending, late: checking ? CHECKING : NOT_KNOWN }
}

type Hold = {
  press(page: string): boolean
  look(page: string, wait: Wait): boolean
  leave(): void
}

export function createHold(ended: (says: string | null) => void, waitsMs = WAITS_MS): Hold {
  let held: { page: string; late: string; timer: ReturnType<typeof setTimeout> } | null = null
  const end = (says: string | null) => {
    clearTimeout(held?.timer)
    held = null
    ended(says)
  }
  return {
    press(page) {
      if (held) return false
      held = { page, late: CHECKING, timer: setTimeout(() => end(held?.late ?? CHECKING), waitsMs) }
      return true
    },
    look(page, { checking, late }) {
      if (!held) return false
      if (held.page !== page) end(MOVED)
      else if (!checking) {
        end(null)
        return true
      } else held.late = late
      return false
    },
    leave() {
      if (held) end(MOVED)
    },
  }
}

export function useHold(page: string, wait: Wait, go: () => void, say: (text: string) => void): { held: boolean; press: () => void } {
  const [held, setHeld] = useState(false)
  const [hold] = useState(() => createHold(says => {
    setHeld(false)
    if (says) say(says)
  }))
  useEffect(() => () => hold.leave(), [hold])
  useEffect(() => {
    if (hold.look(page, wait)) go()
  })
  return { held, press: () => { if (hold.press(page)) setHeld(true) } }
}
