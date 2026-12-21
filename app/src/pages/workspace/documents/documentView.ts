import { useState } from 'react'
import type { Doc, DocumentKind, DocumentSurfaceView } from '../../../../../shared/index.ts'
import { update, useStore } from '../../../lib/store.ts'
import { isDeck } from './deckModel.ts'

export const DECK_NARROW = 520

const VIEWS: ReadonlySet<unknown> = new Set(['reading', 'layout'])
const isView = (view: unknown): view is DocumentSurfaceView => VIEWS.has(view)

export const kindOf = (doc: Pick<Doc, 'kind'> | null | undefined): DocumentKind => (isDeck(doc) ? 'deck' : 'document')

type Choice = { kind: DocumentKind; stored?: Partial<Record<DocumentKind, string>> | undefined; linked?: string | null | undefined; width?: number | null | undefined }

export function pickView({ kind, stored, linked, width }: Choice) {
  if (kind === 'deck' && width != null && width < DECK_NARROW) return 'reading'
  if (isView(linked)) return linked
  const kept = stored?.[kind]
  return isView(kept) ? kept : undefined
}

export function chooseView(kind: DocumentKind, view: string | undefined) {
  if (!isView(view)) return
  update(s => (s.documentView?.[kind] === view ? {} : { documentView: { ...s.documentView, [kind]: view } }))
}

export function useSurfaceView(doc: Pick<Doc, 'id' | 'kind'> | null | undefined, { linked, width }: Omit<Choice, 'kind' | 'stored'> = {}): [string | undefined, (next: string | undefined) => void] {
  const stored = useStore(s => s.documentView)
  const [picked, setPicked] = useState<{ id: string | undefined; view: string | undefined } | null>(null)
  const kind = kindOf(doc)
  const view = picked && picked.id === doc?.id ? picked.view : pickView({ kind, stored, linked, width })
  const choose = (next: string | undefined) => {
    setPicked({ id: doc?.id, view: next })
    chooseView(kind, next)
  }
  return [view, choose]
}
