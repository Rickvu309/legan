import { useState } from 'react'
import { saveDraft } from '../drafts.ts'
import { remote } from '../remote/index.ts'
import { getState } from '../store.ts'

type Typed = { mine: string; base: string; stale?: boolean; under?: Typed | null }

function typedIn(kept: unknown, saved: string | null): Typed | null {
  const { mine, base, under } = (kept ?? {}) as Partial<Typed>
  return typeof mine === 'string' && typeof base === 'string' ? { mine, base, stale: base !== saved, under: typedIn(under, null) } : null
}

function typedOver(kept: string | undefined, saved: string): Typed | null {
  try {
    return typedIn(JSON.parse(kept ?? 'null'), saved)
  } catch {
    return null
  }
}

const textOf = ({ mine, base, under }: Typed): object => ({ mine, base, ...(under && { under: textOf(under) }) })

export function useKeptField(collection: 'factoryPhases' | 'projects', id: string, field: 'name' | 'summary', saved: string) {
  const key = `factory:field:${collection}:${id}:${field}` as const
  const [typed, setTyped] = useState(() => typedOver(getState().composerDrafts[key], saved))
  const shown = typed && (!typed.stale || typed.base === saved) ? typed : null
  const under = shown ? shown.under ?? null : typed
  const keep = (next: Typed | null) => {
    setTyped(next)
    saveDraft(key, next ? JSON.stringify(textOf(next)) : '')
  }
  const says = ({ mine, base }: Typed) => mine.trim() !== base && mine.trim() !== saved && (!!mine.trim() || field === 'summary')
  const review = ({ mine, base }: Typed) => !!remote()?.reviewField(collection, id, field, base, mine.trim())
  const askAbout = (hidden: Typed | null | undefined): Typed | null => {
    if (!hidden) return null
    const left = askAbout(hidden.under)
    return !says(hidden) || review(hidden) ? left : { ...hidden, under: left }
  }
  return {
    text: shown ? shown.mine : saved,
    typed: shown !== null,
    type: (mine: string) => {
      const base = shown?.base ?? saved
      const left = askAbout(under)
      keep(mine === base ? left : { mine, base, under: left })
    },
    finish(write: (next: string) => string | null | void) {
      if (!typed) return null
      if (shown && says(shown)) {
        if (shown.base !== saved) {
          if (!review(shown)) return null
        } else {
          const problem = write(shown.mine.trim())
          if (problem) return problem
        }
      }
      keep(askAbout(under))
      return null
    },
    forget: () => { if (shown) keep(under) },
  }
}
