import { useState } from 'react'
import { update, useStore } from '../../../lib/store.js'
import { isDeck } from './deckModel.js'

export const DECK_NARROW = 520

const VIEWS = new Set(['reading', 'layout'])

export const kindOf = doc => (isDeck(doc) ? 'deck' : 'document')

export function pickView({ kind, stored, linked, width }) {
  if (kind === 'deck' && width != null && width < DECK_NARROW) return 'reading'
  if (VIEWS.has(linked)) return linked
  const kept = stored?.[kind]
  return VIEWS.has(kept) ? kept : undefined
}

export function chooseView(kind, view) {
  if (!VIEWS.has(view)) return
  update(s => (s.documentView?.[kind] === view ? {} : { documentView: { ...s.documentView, [kind]: view } }))
}

export function useSurfaceView(doc, { linked, width } = {}) {
  const stored = useStore(s => s.documentView)
  const [picked, setPicked] = useState(null)
  const kind = kindOf(doc)
  const view = picked && picked.id === doc?.id ? picked.view : pickView({ kind, stored, linked, width })
  const choose = next => {
    setPicked({ id: doc?.id, view: next })
    chooseView(kind, next)
  }
  return [view, choose]
}
