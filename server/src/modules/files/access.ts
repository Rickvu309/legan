import { parseId, type AccountId, type Db, type FileId, type Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Reader, WorkspaceHandle } from '../workspace/index.ts'
import { fileAccess } from './fileAccess.ts'
import { checkFileLinks } from './fileLinks.ts'

type Links = Pick<Parameters<typeof checkFileLinks>[1], 'target' | 'previous' | 'next'>
type Rule = Parameters<typeof fileAccess>
type Member = NonNullable<Rule[0]>
type StoredFile = NonNullable<Rule[1]>
type Evidence = NonNullable<Rule[2]>
type Holder = { kind: Evidence['holders'][number]['kind']; id: string; isOpen: boolean }
export type FindHolders = (tx: Tx, reader: Reader, files: readonly string[]) => Promise<ReadonlyMap<string, readonly Holder[]>>
type Row = { id: string; source: StoredFile['source']; uploader: string | null; ever_held: boolean | null; original: unknown }
type Known = { file: StoredFile; checked: Evidence }

const COPY_OF = "coalesce(made_from, case when idempotency_key like 'runs:text:%' then jsonb_build_object('kind', 'file', 'id', substr(idempotency_key, 11)) end)"

const isAlone = ({ sole, role }: { sole: boolean; role: string }) => sole && role === 'Owner'

const originalFile = ({ original }: Row) => (original && typeof original === 'object' && 'kind' in original && original.kind === 'file' && 'id' in original && typeof original.id === 'string' ? original.id : null)

function bindingOf({ source, uploader, ever_held: everHeld, original }: Row, isHeld: boolean): StoredFile['binding'] {
  if (original) return { kind: 'copy', original: original as Extract<StoredFile['binding'], { kind: 'copy' }>['original'] }
  if (everHeld === null || (source === 'channel' && uploader === null)) return { kind: 'legacy' }
  if (source === 'upload') return { kind: 'upload', uploader, everHeld: everHeld || isHeld }
  return source === 'channel' ? { kind: 'channel', attributed: true } : { kind: 'held' }
}

async function rowsOf(tx: Tx, workspace: string, asked: readonly string[]) {
  const rows = new Map<string, Row>()
  for (let ids = asked; ids.length;) {
    const { rows: found } = await tx.query<Row>(`select id, source, uploader, ever_held, ${COPY_OF} as original from files_files where account_id = $1 and id = any($2::text[])`, [workspace, ids])
    for (const row of found) rows.set(row.id, row)
    ids = [...new Set(found.flatMap(row => originalFile(row) ?? []))].filter(id => !rows.has(id))
  }
  return rows
}

export function fileRights(db: Pick<Db, 'tx'>, people: Pick<IdentityHandle, 'membershipIn'>, records: Pick<WorkspaceHandle, 'fileHolders'>) {
  const finders: FindHolders[] = [(tx, reader, files) => records.fileHolders(tx, reader, files)]

  async function holdersOf(tx: Tx, reader: Reader, files: readonly string[]) {
    const holders = new Map<string, Map<string, Holder>>(files.map(file => [file, new Map()]))
    for (const find of finders) {
      for (const [file, found] of await find(tx, reader, files)) for (const holder of found) holders.get(file)?.set(`${holder.kind}:${holder.id}`, holder)
    }
    return holders
  }

  async function knownIn(tx: Tx, reader: Reader, role: Member['role'], asked: readonly string[]): Promise<Map<string, Known>> {
    const { workspace, person } = reader
    const rows = await rowsOf(tx, workspace, asked)
    const holders = await holdersOf(tx, reader, [...rows.keys()])
    const known = new Map<string, Known>()
    const judge = (id: string, above: readonly string[]): Known | null => {
      const row = rows.get(id)
      if (!row || above.includes(id)) return null
      const earlier = known.get(id)
      if (earlier) return earlier
      const held = [...holders.get(id)?.values() ?? []]
      const from = originalFile(row)
      const origin = from === null ? null : judge(from, [...above, id])
      const isOpen = !!origin && fileAccess({ workspace, person, role }, origin.file, origin.checked)
      const one: Known = {
        file: { workspace, id, source: row.source, binding: bindingOf(row, held.length > 0) },
        checked: {
          workspace, person, file: id,
          holders: held.map(({ kind, id: holder, isOpen: opens }) => ({ kind, id: holder, state: opens ? 'readable' as const : 'denied' as const })),
          original: from === null ? null : { kind: 'file', id: from, state: isOpen ? 'readable' : origin ? 'denied' : 'deleted' },
        },
      }
      known.set(id, one)
      return one
    }
    for (const id of rows.keys()) judge(id, [])
    return known
  }

  async function openIn(tx: Tx, reader: Reader, asked: readonly FileId[]): Promise<ReadonlySet<FileId>> {
    const files = [...new Set(asked)].filter(id => parseId('file', id))
    const member = await people.membershipIn(tx, reader)
    if (!member) return new Set()
    if (isAlone(member) || !files.length) return new Set(files)
    const known = await knownIn(tx, reader, member.role, files)
    return new Set(files.filter(id => {
      const one = known.get(id)
      return !!one && fileAccess({ workspace: reader.workspace, person: reader.person, role: member.role }, one.file, one.checked)
    }))
  }

  async function mayLink(tx: Tx, reader: Reader, { target, previous, next }: Links): Promise<boolean> {
    const added = next.filter(id => !previous.includes(id))
    if (!added.length) return true
    const member = await people.membershipIn(tx, reader)
    if (!member) return false
    if (isAlone(member)) return true
    const { workspace, person } = reader
    const known = await knownIn(tx, reader, member.role, added)
    const isThere = (id: string) => !!known.get(id)?.checked.holders.some(({ kind, id: holder, state }) => state === 'readable' && kind === target.kind && holder === target.id)
    return checkFileLinks(tx, { actor: reader, target, previous: [...previous, ...added.filter(isThere)], next }, async (_tx, ids) => ({
      member: { workspace, person, role: member.role },
      files: ids.flatMap(id => {
        const one = known.get(id)
        return one ? [{ file: one.file, before: one.checked, destination: { workspace, person, file: id, target, writable: true } }] : []
      }),
    }))
  }

  return {
    openIn,
    mayLink,
    linked: async (tx: Tx, workspace: AccountId, ids: readonly string[]) => void await tx.query('update files_files set ever_held = true where account_id = $1 and id = any($2::text[]) and ever_held = false', [workspace, ids]),
    opens: (reader: Reader, file: FileId) => db.tx(async tx => {
      await tx.query('set transaction isolation level repeatable read, read only')
      return (await openIn(tx, reader, [file])).has(file)
    }),
    heldBy: (find: FindHolders) => void finders.push(find),
  }
}
