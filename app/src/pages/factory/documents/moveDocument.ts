import type { Doc } from '../../../../../shared/index.ts'
import type { TreeMove } from '../../../design-system/index.ts'
import { remote } from '../../../lib/remote/index.ts'
import { getState, patch } from '../../../lib/store.ts'
import { NOT_UNDONE, movedInTree, notMoved } from '../kit/movedToast.ts'
import { nestingSaved } from './model.ts'

async function nest(id: string, parent: string | null, failed: () => void): Promise<void> {
  patch('documents', id, { parent: parent ?? undefined })
  const client = remote()
  if (client && !await nestingSaved(client, id, parent)) failed()
}

export function moveDocument(all: string, { id, section, parent }: TreeMove): void {
  const titleOf = (one: Doc | undefined) => one?.title.trim() || 'Untitled'
  const docOf = (which: string) => getState().documents.find(one => one.id === which)
  const old = docOf(id)?.parent ?? null
  movedInTree({
    from: { section, parent: old, before: null, after: null }, to: { section, parent, before: null, after: null },
    nameOf: which => which === section ? all : titleOf(docOf(which)),
    undo: () => void nest(id, old, () => notMoved(NOT_UNDONE)),
  })
  void nest(id, parent, notMoved)
}
