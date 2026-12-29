import { useState } from 'react'
import { saveDraft } from '../drafts.ts'
import { remote } from '../remote/index.ts'
import { getState } from '../store.ts'

type Typed = { mine: string; base: string; stale?: boolean }

function typedOver(kept: string | undefined, saved: string): Typed | null {
  try {
    const { mine, base } = JSON.parse(kept ?? 'null') as Partial<Typed>
    return typeof mine === 'string' && typeof base === 'string' ? { mine, base, stale: base !== saved } : null
  } catch {
    return null
  }
}

export function useKeptField(collection: 'factoryPhases' | 'projects', id: string, field: 'name' | 'summary', saved: string) {
  const key = `factory:field:${collection}:${id}:${field}` as const
  const [typed, setTyped] = useState(() => typedOver(getState().composerDrafts[key], saved))
  const keep = (next: Typed | null) => {
    setTyped(next)
    saveDraft(key, next ? JSON.stringify(next) : '')
  }
  const forget = () => { if (typed) keep(null) }
  return {
    key,
    text: typed && (!typed.stale || typed.base === saved) ? typed.mine : saved,
    typed: typed !== null,
    type: (mine: string) => {
      const base = typed && !typed.stale ? typed.base : saved
      keep(mine === base ? null : { mine, base })
    },
    finish(write: (next: string) => string | null | void) {
      if (!typed) return null
      const next = typed.mine.trim()
      if (next !== typed.base && next !== saved && (next || field === 'summary')) {
        if (typed.base !== saved) {
          if (!remote()?.reviewField(collection, id, field, typed.base, next)) return null
        } else {
          const problem = write(next)
          if (problem) return problem
        }
      }
      forget()
      return null
    },
    forget,
  }
}
