type Typed = { id: string; text?: string; alt?: string; rows?: string[][] }

type Step<B> = { blocks: B[]; was: object | null; place: string | null; at: number; composition: number | null; redo: B[][] }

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

const sameBlock = (a: object, b: object): boolean => {
  const was = new Map(Object.entries(a)), is = new Map(Object.entries(b))
  return [...new Set([...was.keys(), ...is.keys()])].every(field => JSON.stringify(was.get(field)) === JSON.stringify(is.get(field)))
}

const sameBlocks = (a: readonly object[], b: readonly object[]): boolean => a.length === b.length && a.every((block, i) => block === b[i] || sameBlock(block, b[i]!))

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
  let pasting: 'started' | 'recorded' | null = null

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
    paste(apply: () => void) {
      const previous = pasting
      pasting = 'started'
      try { apply() } finally { pasting = previous }
    },
    note(before: B[], after: B[], separate = false, composition: number | null = null) {
      if (pasting === 'recorded' || sameBlocks(before, after)) return
      if (pasting) pasting = 'recorded'
      const id = onlyChange(before, after)
      const was = before.find(b => b.id === id), is = after.find(b => b.id === id)
      const place = !pasting && !separate && was && is ? typedPlace(was, is) : null
      const at = now()
      const last = past.at(-1)
      const goesOn = last && (at - last.at < TYPING_PAUSE_MS || (composition !== null && last.composition === composition))
      if (goesOn && place && last.place === place) {
        future = []
        if (last.was && is && sameBlock(last.was, is)) future = past.pop()!.redo
        else Object.assign(last, { at, composition })
        return
      }
      past.push({ blocks: before, was: place && was ? { ...was } : null, place, at, composition, redo: future })
      future = []
      if (past.length > MOST_STEPS) past.shift()
    },
    undo(current: B[]) {
      const back = step(past, current)
      if (back) future.push(current)
      return back
    },
    redo(current: B[]) {
      const forward = step(future, current)
      if (forward) past.push({ blocks: current, was: null, place: null, at: now(), composition: null, redo: [] })
      return forward
    },
  }
}

type HistoryKey = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'keyCode' | 'isComposing' | 'defaultPrevented'>
type HistoryInput = Pick<InputEvent, 'inputType' | 'isComposing' | 'defaultPrevented'>
export type HistoryStep = 'undo' | 'redo'

export function historyAction(event: HistoryKey | HistoryInput, inField: boolean, composing = false, shortcut: HistoryStep | null = null): HistoryStep | 'cancel' | null {
  if (!inField || event.defaultPrevented) return null
  if ('inputType' in event) {
    const step = event.inputType === 'historyUndo' ? 'undo' : event.inputType === 'historyRedo' ? 'redo' : null
    return step && (composing || event.isComposing || step === shortcut) ? 'cancel' : step
  }
  if (event.isComposing || event.keyCode === 229 || !(event.metaKey || event.ctrlKey) || event.altKey) return null
  const key = event.key.toLowerCase()
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo'
  return key === 'y' && !event.shiftKey ? 'redo' : null
}
