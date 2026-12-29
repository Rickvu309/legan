import { useState } from 'react'
import { saveDraft } from '../drafts.ts'
import { getState } from '../store.ts'

type DraftKey = Parameters<typeof saveDraft>[0]
type Typed = { mine: string; base: string }

type KeptField = { text: string; typed: boolean; type: (text: string) => void; forget: () => void }

function typedOver(kept: string | undefined, saved: string): Typed | null {
  try {
    const { mine, base } = JSON.parse(kept ?? 'null') as Partial<Typed>
    return typeof mine === 'string' && base === saved ? { mine, base } : null
  } catch {
    return null
  }
}

export function useKeptField(key: DraftKey, saved: string): KeptField {
  const [typed, setTyped] = useState(() => typedOver(getState().composerDrafts[key], saved))
  const keep = (next: Typed | null) => {
    setTyped(next)
    saveDraft(key, next ? JSON.stringify(next) : '')
  }
  return {
    text: typed?.mine ?? saved,
    typed: typed !== null,
    type: mine => {
      const base = typed?.base ?? saved
      keep(mine === base ? null : { mine, base })
    },
    forget: () => { if (typed) keep(null) },
  }
}
