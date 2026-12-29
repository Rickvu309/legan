type Typed = { id: string; text?: string; alt?: string; chartKind?: string | undefined; rows?: string[][] }

type Step<B> = { blocks: B[]; typedIn: string | null; typing: boolean; at: number }

export const TYPING_PAUSE_MS = 900
const MOST_STEPS = 200

function onlyChange<B extends Typed>(before: readonly B[], after: readonly B[]): string | null {
  if (before.length !== after.length) return null
  const changed = after.filter((block, i) => block !== before[i])
  const [only] = changed
  return only && changed.length === 1 && before.some(b => b.id === only.id) ? only.id : null
}

function firstChange<B extends Typed>(before: readonly B[], after: readonly B[]): string | null {
  const at = after.findIndex((block, i) => block !== before[i])
  return (at < 0 ? after.at(-1) : after[at])?.id ?? null
}

const shapeOf = ({ text: _text, html: _html, alt: _alt, ...shape }: Typed & { html?: string }): string => JSON.stringify(shape)

function fieldTyped(was: Typed, is: Typed): string | null {
  if ((was.text !== is.text || was.alt !== is.alt) && shapeOf(was) === shapeOf(is)) return was.id
  if (!was.chartKind || was.chartKind !== is.chartKind || was.rows?.length !== is.rows?.length) return null
  const cells = is.rows!.flatMap((row, r) => row.flatMap((cell, c) => (cell === was.rows![r]![c] ? [] : [`${was.id} ${r},${c}`])))
  return cells.length === 1 ? cells[0]! : null
}

export function createEditHistory<B extends Typed>(now: () => number = Date.now) {
  let past: Step<B>[] = []
  let future: B[][] = []

  const step = (from: B[][] | Step<B>[], current: B[]): { blocks: B[]; id: string | null } | null => {
    const last = from.pop()
    if (!last) return null
    const blocks = Array.isArray(last) ? last : last.blocks
    const older = past.at(-1)
    if (older) older.typing = false
    return { blocks, id: firstChange(current, blocks) }
  }

  return {
    get canUndo() { return past.length > 0 },
    get canRedo() { return future.length > 0 },
    clear() {
      past = []
      future = []
    },
    note(before: B[], after: B[]) {
      const id = onlyChange(before, after)
      const was = before.find(b => b.id === id), is = after.find(b => b.id === id)
      const typedIn = was && is ? fieldTyped(was, is) : null
      const typing = typedIn !== null
      const at = now()
      const last = past.at(-1)
      future = []
      if (last && typing && last.typing && last.typedIn === typedIn && at - last.at < TYPING_PAUSE_MS) {
        last.at = at
        return
      }
      past.push({ blocks: before, typedIn, typing, at })
      if (past.length > MOST_STEPS) past.shift()
    },
    undo(current: B[]) {
      const back = step(past, current)
      if (back) future.push(current)
      return back
    },
    redo(current: B[]) {
      const forward = step(future, current)
      if (forward) past.push({ blocks: current, typedIn: null, typing: false, at: now() })
      return forward
    },
  }
}
