import { useEffect, useState } from 'react'

export const CHECKING = 'Legan is still checking your computers. Try again in a moment.'
export const MOVED = 'The page changed, so nothing was built.'

const WAITS_MS = 10_000

type Hold = {
  press(page: string): boolean
  look(page: string, checking: boolean): boolean
  leave(): void
}

export function createHold(ended: (says: string | null) => void, waitsMs = WAITS_MS): Hold {
  let held: { page: string; timer: ReturnType<typeof setTimeout> } | null = null
  const end = (says: string | null) => {
    clearTimeout(held?.timer)
    held = null
    ended(says)
  }
  return {
    press(page) {
      if (held) return false
      held = { page, timer: setTimeout(() => end(CHECKING), waitsMs) }
      return true
    },
    look(page, checking) {
      if (!held) return false
      if (held.page !== page) end(MOVED)
      else if (!checking) {
        end(null)
        return true
      }
      return false
    },
    leave() {
      if (held) end(MOVED)
    },
  }
}

export function useHold(page: string, checking: boolean, go: () => void, say: (text: string) => void): { held: boolean; press: () => void } {
  const [held, setHeld] = useState(false)
  const [hold] = useState(() => createHold(says => {
    setHeld(false)
    if (says) say(says)
  }))
  useEffect(() => () => hold.leave(), [hold])
  useEffect(() => {
    if (hold.look(page, checking)) go()
  })
  return { held, press: () => { if (hold.press(page)) setHeld(true) } }
}
