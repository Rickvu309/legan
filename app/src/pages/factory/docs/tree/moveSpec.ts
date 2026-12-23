import type { TreeMove } from '../../../../design-system/index.ts'
import { ApiError } from '../../../../lib/remote/index.ts'
import { getState } from '../../../../lib/store.ts'
import type { DocKind } from '../../kit/spec.ts'
import { NOT_UNDONE, movedInTree, notMoved } from '../../kit/movedToast.ts'
import { editRecord, recordSaved } from '../../kit/useEdits.ts'
import { moved, patched, placeInSections, placeOf, type PlaceFields, type PlacePatch } from './place.ts'
import { COLLECTION, SECTIONS, type Spec } from './sections.ts'

async function put(kind: DocKind, patches: readonly PlacePatch[], failed: () => void): Promise<void> {
  const collection = COLLECTION[kind]
  const was = patches.map(({ id, fields }) => {
    const saved = getState()[collection]?.find(one => one.id === id)
    return { id, fields: Object.fromEntries(Object.keys(fields).map(field => [field, saved?.[field as keyof PlaceFields]])) }
  })
  for (const { id, fields } of patches) editRecord(collection, id, fields)
  try {
    await Promise.all(patches.map(({ id }) => recordSaved(collection, id)))
  } catch (error) {
    if (error instanceof ApiError && error.network) return
    for (const { id, fields } of was) editRecord(collection, id, fields)
    failed()
  }
}

export function moveSpec(kind: DocKind, records: readonly Spec[], move: TreeMove): void {
  const words = SECTIONS[kind]
  const placeIn = (all: readonly Spec[]) => placeOf(placeInSections(all, words.map(section => section.id)), move.id)
  const patches = moved(records, move)
  const after = patched(records, patches)
  const from = placeIn(records), to = placeIn(after)
  if (!patches.length || !from || !to) return
  const back = moved(after, from)
  movedInTree({
    from, to,
    nameOf: id => (records.find(one => one.id === id)?.title ?? words.find(one => one.id === id)?.label)!,
    undo: () => void put(kind, back, () => notMoved(NOT_UNDONE)),
  })
  void put(kind, patches, notMoved)
}
