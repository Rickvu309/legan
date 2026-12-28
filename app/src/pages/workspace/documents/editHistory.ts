type Typed = { id: string; text?: string; alt?: string; rows?: string[][] }

type Step<B> = { blocks: B[]; place: string | null; at: number }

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

const shapeOf = ({ text: _text, html: _html, alt: _alt, rows: _rows, cellHtml: _cells, ...shape }: Typed & { html?: string; cellHtml?: unknown }): string => JSON.stringify(shape)

function typedPlace(was: Typed, is: Typed): string | null {
  if (shapeOf(was) !== shapeOf(is)) return null
  const old = was.rows, rows = is.rows
  if (!old || !rows) return was.text !== is.text || was.alt !== is.alt ? is.id : null
  if (rows.length !== old.length || rows.some((row, r) => row.length !== old[r]!.length)) return null
  const cells = rows.flatMap((row, r) => row.flatMap((cell, c) => (cell === old[r]![c] ? [] : [[is.id, r, c].join(' ')])))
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
    if (older) older.place = null
    return { blocks, id: firstChange(current, blocks) }
  }

  return {
    get canUndo() { return past.length > 0 },
    get canRedo() { return future.length > 0 },
    clear() {
      past = []
      future = []
    },
    note(before: B[], after: B[], separate = false) {
      const id = onlyChange(before, after)
      const was = before.find(b => b.id === id), is = after.find(b => b.id === id)
      const place = !separate && was && is ? typedPlace(was, is) : null
      const at = now()
      const last = past.at(-1)
      future = []
      if (last && place && last.place === place && at - last.at < TYPING_PAUSE_MS) {
        last.at = at
        return
      }
      past.push({ blocks: before, place, at })
      if (past.length > MOST_STEPS) past.shift()
    },
    undo(current: B[]) {
      const back = step(past, current)
      if (back) future.push(current)
      return back
    },
    redo(current: B[]) {
      const forward = step(future, current)
      if (forward) past.push({ blocks: current, place: null, at: now() })
      return forward
    },
  }
}
