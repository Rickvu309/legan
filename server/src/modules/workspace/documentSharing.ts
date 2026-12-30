import { isDeepStrictEqual as same } from 'node:util'
import { z } from 'zod'
import type { DocAccess, DocAccessRole } from '../../../../shared/index.ts'

type Data = Readonly<Record<string, unknown>>
type VerifiedBase = {
  data: Data
  intervening: readonly { owner: unknown; access: unknown }[] | null
}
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
type Decision =
  | { status: 'write'; fields: Sharing }
  | { status: 'delete' | 'refused' | 'conflict' }
  | { status: 'conflict'; reason: 'recipient_changed'; person?: string; role?: DocAccessRole }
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

export function validatedSharing(data: unknown, workspaceOwner: string) {
  const fields = sharing.safeParse(data).data
  return fields && indexed(fields, workspaceOwner) ? fields : null
}

const rank = (item: DocAccess | undefined) => item ? ['Can view', 'Can edit', 'Owner'].indexOf(item.role) + 1 : 0

function listedBetween(history: VerifiedBase['intervening'], workspaceOwner: string) {
  if (!history) return null
  const listed = new Set<string>()
  for (const revision of history) {
    if (!Object.hasOwn(revision, 'access') || !Object.hasOwn(revision, 'owner')) return null
    const fields = sharing.safeParse(revision).data
    const record = fields && indexed(fields, workspaceOwner)
    if (!record) return null
    listed.add('person ' + record.owner)
    for (const key of record.entries.keys()) listed.add(key)
  }
  return listed
}

function mergeAccess(current: Sharing, base: Sharing, wanted: Sharing, actor: Actor, history: VerifiedBase['intervening']): Decision {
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
  const listed = listedBetween(history, actor.workspaceOwner)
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
    if (!was && !here && (!listed || listed.has(key))) return { status: 'conflict', reason: 'recipient_changed' }
    if (was && !here) continue
    if (actor.role !== 'Owner' && here) {
      if (here.role === next.role) continue
      return { status: 'conflict', reason: 'recipient_changed', ...(here.person && { person: here.person }), role: here.role }
    }
    if (here && rank(here) !== rank(was) && rank(here) <= rank(next) && next.role !== 'Owner') continue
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

export function documentSharing(locked: Data, verifiedBase: VerifiedBase | null, sent: Data | null, actor: Actor): Decision {
  if (actor.role !== 'Owner' && actor.role !== 'Can edit') return refused
  const current = validatedSharing(locked, actor.workspaceOwner)
  if (!current) return refused
  if (!sent) return actor.role === 'Owner' ? { status: 'delete' } : refused
  const base = verifiedBase ? sharing.safeParse(verifiedBase.data).data : current
  if (!base) return refused
  const wanted = sharing.safeParse({ ...base, ...sent }).data
  if (!wanted) return refused
  if (same(base, wanted) || same(current, wanted)) return { status: 'write', fields: current }
  if (!verifiedBase) return conflict
  if (actor.guest) return refused
  if ((current.owner ?? actor.workspaceOwner) !== (base.owner ?? actor.workspaceOwner)) return conflict
  const moved = !same(place(base), place(wanted))
  const visibilityChanged = base.visibility !== wanted.visibility
  if (actor.role !== 'Owner' && (moved || visibilityChanged || base.owner !== wanted.owner)) return refused
  const result = mergeAccess(current, base, wanted, actor, verifiedBase.intervening)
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
