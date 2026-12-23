import { toast } from '../../../../design-system/index.ts'
import { getRoute, navigate } from '../../../../lib/router.ts'
import { listPath, recordPath } from '../../kit/kinds.ts'
import { editRecord } from '../../kit/useEdits.ts'
import type { DocKind } from '../content.ts'
import { COLLECTION, type Spec } from './sections.ts'

export function archiveSpec(kind: DocKind, { id, key, project }: Spec, { open, next, inside }: { open: boolean; next: string | null; inside: number }): void {
  const save = (archivedAt: string | null) => editRecord(COLLECTION[kind], id, { archivedAt })
  save(new Date().toISOString())
  const to = next ? recordPath(kind, next) : listPath(kind, project)
  if (open) navigate(to)
  toast(inside ? `${key} archived, ${inside} moved up` : `${key} archived`, {
    action: `Restore ${key}`,
    onAction: () => {
      save(null)
      if (open && getRoute().path === to) navigate(recordPath(kind, key))
    },
  })
}
