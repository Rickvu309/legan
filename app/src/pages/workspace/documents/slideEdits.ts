import type { PaintedDeck, SlideEdit, SlideEditResult } from '../../../../../shared/index.ts'
import { cameWithoutWords } from '../../../lib/remote/api.ts'

export type EditStatus = 'open' | 'saving' | 'changed' | 'failed'

export type OpenEdit = { slide: string; edit: SlideEdit; status: EditStatus; reason: string }

export type SendEdit = (edit: SlideEdit, requestId: string, leaving: boolean) => Promise<SlideEditResult>

type Options = {
  send: SendEdit
  newId: () => string
  show: (deck: PaintedDeck) => void
  saved: (edit: SlideEdit, deck: PaintedDeck, undoable: boolean) => void
  stuck: (entry: OpenEdit, left: boolean) => void
}

export const NOT_A_NUMBER = 'Every value needs to be a number, or empty.'

const FALLBACK: Record<SlideEdit['kind'], string> = {
  text: 'Couldn’t save this text. Try again in a moment.',
  chart: 'Couldn’t save this chart. Try again in a moment.',
}

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export const unchanged = (edit: SlideEdit) => (edit.kind === 'text' ? edit.text === edit.was : sameValue(edit.series, edit.was))

export const swapped = (edit: SlideEdit): SlideEdit => (edit.kind === 'text' ? { ...edit, was: edit.text, text: edit.was } : { ...edit, was: edit.series, series: edit.was })

export function editOf(deck: PaintedDeck, kind: SlideEdit['kind'], node: string): SlideEdit | null {
  for (const slide of deck.slides) {
    if (kind === 'text') {
      const found = slide.texts?.find(t => t.node === node)
      if (found) return { kind, node, was: found.text, text: found.text }
    } else {
      const found = slide.charts?.find(c => c.node === node)
      if (found) return { kind, node, categories: found.categories, was: found.series, series: found.series }
    }
  }
  return null
}

export const moved = (categories: readonly string[] | undefined, mine: SlideEdit) => mine.kind === 'chart' && !!categories && !sameValue(categories, mine.categories)

function onto(now: SlideEdit | null, mine: SlideEdit): SlideEdit {
  if (now?.kind === 'text' && mine.kind === 'text') return { ...mine, was: now.was }
  if (now?.kind === 'chart' && mine.kind === 'chart') return moved(now.categories, mine) ? mine : { ...mine, was: now.was }
  return mine
}

const isStored = (edit: SlideEdit, deck: PaintedDeck) => {
  const now = editOf(deck, edit.kind, edit.node)
  return !!now && sameValue(now.was, swapped(edit).was)
}

const reasonOf = (error: unknown, kind: SlideEdit['kind']) => {
  const { message, code } = (error ?? {}) as { message?: unknown; code?: unknown }
  return typeof message === 'string' && message && !cameWithoutWords(code) ? message : FALLBACK[kind]
}

export function createSlideEdits({ send, newId, show, saved, stuck }: Options) {
  const listeners = new Set<() => void>()
  const drafts = new Map<string, SlideEdit | null>()
  const sent = new Map<string, { edit: SlideEdit; id: string }>()
  let entries: readonly OpenEdit[] = []
  let left = false
  let last: Promise<unknown> = Promise.resolve()

  const change = (next: readonly OpenEdit[]) => {
    entries = next
    for (const fn of listeners) fn()
  }
  const find = (node: string) => entries.find(e => e.edit.node === node)
  const set = (node: string, changes: Partial<OpenEdit>) => change(entries.map(e => (e.edit.node === node ? { ...e, ...changes } : e)))
  const close = (node: string) => {
    drafts.delete(node)
    sent.delete(node)
    change(entries.filter(e => e.edit.node !== node))
  }
  const stick = (node: string, changes: Partial<OpenEdit>) => {
    set(node, changes)
    stuck(find(node)!, left)
  }
  const ask = (edit: SlideEdit, id: string, leaving: boolean) => {
    const answer = leaving ? send(edit, id, true) : last.then(() => send(edit, id, false))
    last = answer.catch(() => {})
    return answer
  }

  async function save(node: string, leaving = false): Promise<void> {
    const entry = find(node)
    if (!entry || entry.status === 'saving') return
    const draft = drafts.get(node)
    if (draft === null) return stick(node, { status: 'failed', reason: NOT_A_NUMBER })
    const edit = onto(entry.edit, draft ?? entry.edit)
    if (unchanged(edit)) return close(node)
    const before = sent.get(node)
    const id = before && sameValue(before.edit, edit) ? before.id : newId()
    sent.set(node, { edit, id })
    set(node, { edit, status: 'saving', reason: '' })
    try {
      const { status, deck } = await ask(edit, id, leaving || left)
      show(deck)
      if (status === 'saved') {
        close(node)
        return saved(edit, deck, isStored(edit, deck))
      }
      const mine = onto(editOf(deck, edit.kind, node), edit)
      if (unchanged(mine)) return close(node)
      stick(node, { edit: mine, status: 'changed' })
    } catch (error) {
      stick(node, { status: 'failed', reason: reasonOf(error, edit.kind) })
    }
  }

  const flush = (leaving = false) => {
    for (const { edit, status } of entries) if (status === 'open' || status === 'failed') void save(edit.node, leaving)
  }

  const unsaved = () => entries.some(({ edit, status }) => {
    const draft = drafts.get(edit.node)
    return status === 'saving' || draft === null || !unchanged(onto(edit, draft ?? edit))
  })

  return {
    entries: () => entries,
    unsaved,
    subscribe(fn: () => void) {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
    settled: () => last,
    open(slide: string, edit: SlideEdit) {
      if (!find(edit.node)) change([...entries, { slide, edit, status: 'open', reason: '' }])
    },
    write: (node: string, draft: SlideEdit | null) => { drafts.set(node, draft) },
    draft: (node: string) => drafts.get(node) ?? find(node)?.edit,
    close,
    save,
    flush,
    async undo(edit: SlideEdit, id: string) {
      const { status, deck } = await ask(swapped(edit), id, left)
      show(deck)
      return status
    },
    enter() { left = false },
    leave() {
      left = true
      for (const entry of entries) if (entry.status === 'changed') stuck(entry, true)
      flush(true)
    },
  }
}

export type SlideEdits = ReturnType<typeof createSlideEdits>
