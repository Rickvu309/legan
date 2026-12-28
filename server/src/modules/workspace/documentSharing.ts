import { isDeepStrictEqual as same } from 'node:util'
import { z } from 'zod'
import type { DocAccess, DocAccessRole } from '../../../../shared/index.ts'

type Data = Readonly<Record<string, unknown>>
type Actor = {
  person: string
  role: DocAccessRole | null
  guest: boolean
  workspaceOwner: string
  members: ReadonlySet<string>
}

const id = z.string().min(1).refine(value => value.trim() === value)
const entry = z.strictObject({
  person: id.nullish(),
  email: z.email().optional(),
  role: z.enum(['Owner', 'Can edit', 'Can view']),
}).refine(value => !!value.person !== !!value.email)
const sharing = z.object({
  owner: id.nullish(),
  access: z.array(entry).optional(),
  draft: z.boolean().optional(),
  visibility: id.optional(),
  team: id.nullish(),
  project: id.nullish(),
})
type Sharing = z.infer<typeof sharing>
type Decision = { status: 'write'; fields: Sharing } | { status: 'delete' | 'refused' | 'conflict' }
const refused = { status: 'refused' } as const
const conflict = { status: 'conflict' } as const

function indexed(fields: Sharing, workspaceOwner: string) {
  const owner = fields.owner ?? workspaceOwner
  const entries = new Map<string, DocAccess>()
  for (const item of fields.access ?? []) {
    const key = item.person ? 'person ' + item.person : 'email ' + item.email!.toLowerCase()
    if (entries.has(key) || (item.role === 'Owner') !== (item.person === owner)) return null
    entries.set(key, item)
  }
  return { owner, entries }
}

const rank = (item: DocAccess | undefined) => item ? ['Can view', 'Can edit', 'Owner'].indexOf(item.role) + 1 : 0

function mergeAccess(current: Sharing, base: Sharing, wanted: Sharing, actor: Actor): Decision {
  const now = indexed(current, actor.workspaceOwner)
  const before = indexed(base, actor.workspaceOwner)
  const after = indexed(wanted, actor.workspaceOwner)
  if (!now || !before || !after) return refused
  const fields = { ...current }
  const transfer = before.owner !== after.owner
  if (transfer) {
    const target = 'person ' + after.owner
    if (actor.role !== 'Owner' || after.entries.get(target)?.role !== 'Owner' || !actor.members.has(after.owner)) return refused
    if (rank(now.entries.get(target)) < rank(before.entries.get(target))) return conflict
    fields.owner = after.owner
  }
  if (same(base.access, wanted.access)) return { status: 'write', fields }
  for (const key of new Set([...before.entries.keys(), ...after.entries.keys()])) {
    const was = before.entries.get(key)
    const next = after.entries.get(key)
    const here = now.entries.get(key)
    if (was?.role === next?.role) continue
    if (actor.role !== 'Owner' && (was || next?.person === actor.person || next?.role === 'Owner')) return refused
    if (!next) {
      if (was?.role === 'Owner') return refused
      now.entries.delete(key)
      continue
    }
    if (next.person && !actor.members.has(next.person)) return refused
    if (was && !here) continue
    if (here && rank(here) !== rank(was) && rank(here) <= rank(next) && next.role !== 'Owner') continue
    if (actor.role !== 'Owner' && here) return conflict
    now.entries.set(key, next)
  }
  fields.access = [...now.entries.values()]
  if (transfer) fields.access.sort((a, b) => Number(b.role === 'Owner') - Number(a.role === 'Owner'))
  return indexed(fields, actor.workspaceOwner) ? { status: 'write', fields } : refused
}

function width(value: string | undefined) {
  if (value === 'Only you') return 0
  if (value === 'Restricted') return 1
  return value === 'Workspace' ? 3 : 2
}

function place(fields: Sharing) {
  return [fields.team, fields.project, fields.draft]
}

export function documentSharing(locked: Data, verifiedBase: Data | null, sent: Data | null, actor: Actor): Decision {
  if (actor.role !== 'Owner' && actor.role !== 'Can edit') return refused
  const current = sharing.safeParse(locked).data
  if (!current || !indexed(current, actor.workspaceOwner)) return refused
  if (!sent) return actor.role === 'Owner' ? { status: 'delete' } : refused
  const base = verifiedBase ? sharing.safeParse(verifiedBase).data : current
  if (!base) return refused
  const wanted = sharing.safeParse({ ...base, ...sent }).data
  if (!wanted) return refused
  if (same(base, wanted)) return { status: 'write', fields: current }
  if (!verifiedBase) return conflict
  if (actor.guest) return refused
  if ((current.owner ?? actor.workspaceOwner) !== (base.owner ?? actor.workspaceOwner)) return conflict
  const moved = !same(place(base), place(wanted))
  const visibilityChanged = base.visibility !== wanted.visibility
  if (actor.role !== 'Owner' && (moved || visibilityChanged || base.owner !== wanted.owner)) return refused
  const result = mergeAccess(current, base, wanted, actor)
  if (result.status !== 'write') return result
  if (moved || visibilityChanged) {
    if (!same(place(base), place(current)) || (moved && current.visibility !== base.visibility)) return conflict
    if (moved) {
      for (const field of ['draft', 'team', 'project'] as const) {
        if (Object.hasOwn(sent, field)) Object.assign(result.fields, { [field]: wanted[field] })
      }
    }
    if (visibilityChanged && (current.visibility === base.visibility || width(wanted.visibility) < width(current.visibility))) {
      result.fields.visibility = wanted.visibility
    }
  }
  return result
}
