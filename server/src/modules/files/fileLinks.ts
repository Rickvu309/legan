import type { Tx } from '../../platform/index.ts'
import { mayAttachFile, mayRestorePicture } from './fileAccess.ts'

type Attach = Parameters<typeof mayAttachFile>
type Member = NonNullable<Attach[0]>
type LinkProof = {
  file: NonNullable<Attach[1]>
  before: Attach[2]
  destination: NonNullable<Attach[3]>
  history?: Parameters<typeof mayRestorePicture>[2]
}
type Change = {
  actor: Pick<Member, 'workspace' | 'person'>
  target: LinkProof['destination']['target']
  previous: readonly string[]
  next: readonly string[]
  restoreWholeVersion?: number
}
type Verify = (tx: Tx, ids: readonly string[]) => Promise<{ member: Member, files: readonly LinkProof[] } | null>

export async function checkFileLinks(tx: Tx, change: Change, verify: Verify): Promise<boolean> {
  const { actor, target, previous, next, restoreWholeVersion } = change
  const retained = new Set(previous)
  const added = new Set(next.filter(id => !retained.has(id)))
  if (!added.size) return true
  const ids = [...added]
  if (ids.some(id => typeof id !== 'string' || !id || id.trim() !== id || id.includes('\0') || !id.isWellFormed())) return false
  const { rows } = await tx.query<{ id: string, source: string }>(
    'select id, source from files_files where account_id = $1 and id = any($2)',
    [actor.workspace, ids],
  )
  if (rows.length !== ids.length) return false
  const sources = new Map(rows.map(row => [row.id, row.source]))
  const checked = await verify(tx, ids)
  if (!checked || checked.member.workspace !== actor.workspace || checked.member.person !== actor.person) return false
  for (const { file, before, destination, history } of checked.files) {
    if (!added.delete(file.id) || sources.get(file.id) !== file.source) return false
    if (destination.target.kind !== target.kind || destination.target.id !== target.id) return false
    if (mayAttachFile(checked.member, file, before, destination)) continue
    if (restoreWholeVersion === undefined || !mayRestorePicture(checked.member, file, history ?? null, {
      ...destination, operation: 'restoreWholeVersion', version: restoreWholeVersion,
    })) return false
  }
  return !added.size
}
