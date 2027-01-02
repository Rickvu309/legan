import { z } from 'zod'

const id = z.string().min(1).refine(value => value.trim() === value && !value.includes('\0') && value.isWellFormed())
const scope = { workspace: id, person: id, file: id }
const membership = z.strictObject({ workspace: id, person: id, role: z.enum(['Owner', 'Admin', 'Member', 'Guest']) })
const place = { kind: z.enum(['document', 'issue', 'project', 'feedback', 'testResult', 'factory', 'chat', 'run', 'mail']), id }
const state = z.enum(['readable', 'denied', 'deleted'])
const current = { kind: z.enum(['document', 'file']), id }
const history = { kind: z.literal('version'), id, version: z.number().int().positive() }
const original = z.union([z.strictObject(current), z.strictObject(history)])

const stored = z.strictObject({
  workspace: id,
  id,
  source: z.enum(['upload', 'channel', 'run', 'export']),
  binding: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('legacy') }),
    z.strictObject({ kind: z.literal('held') }),
    z.strictObject({ kind: z.literal('upload'), uploader: id.nullable(), everHeld: z.boolean() }),
    z.strictObject({ kind: z.literal('channel'), attributed: z.boolean() }),
    z.strictObject({ kind: z.literal('result'), verifiedAtRequest: z.boolean(), verifiedAtTake: z.boolean() }),
    z.strictObject({ kind: z.literal('copy'), original }),
  ]),
})

const evidence = z.strictObject({
  ...scope,
  holders: z.array(z.strictObject({ ...place, state })).readonly(),
  original: z.union([z.strictObject({ ...current, state }), z.strictObject({ ...history, state })]).nullable(),
})
const destination = z.strictObject({ ...scope, target: z.strictObject(place), writable: z.boolean() })

type CurrentMembership = z.infer<typeof membership>
type StoredFile = z.infer<typeof stored>
type VerifiedAccess = z.infer<typeof evidence>
type VerifiedDestination = z.infer<typeof destination>

function matches(reader: CurrentMembership, file: StoredFile, decision: Pick<VerifiedAccess, keyof typeof scope>) {
  return reader.workspace === file.workspace && reader.workspace === decision.workspace && reader.person === decision.person && file.id === decision.file
}

function allowed(reader: CurrentMembership, file: StoredFile, checked: VerifiedAccess, exclude?: VerifiedDestination['target']): boolean {
  if (!matches(reader, file, checked)) return false
  const seen = new Set<string>()
  let held = false
  let isHeldByLiving = false
  for (const holder of checked.holders) {
    const key = holder.kind + ':' + holder.id
    if (seen.has(key)) return false
    seen.add(key)
    if (holder.state !== 'deleted') isHeldByLiving = true
    if (exclude?.kind === holder.kind && exclude.id === holder.id) continue
    if (holder.state === 'readable') held = true
  }
  const { binding, source } = file
  if (binding.kind !== 'copy' && checked.original !== null) return false
  switch (binding.kind) {
    case 'legacy':
      return held || (reader.role === 'Owner' && !isHeldByLiving)
    case 'held':
      return source !== 'upload' && held
    case 'upload':
      return source === 'upload' && (binding.everHeld ? held : !seen.size && binding.uploader === reader.person)
    case 'channel':
      return source === 'channel' && binding.attributed && held
    case 'result':
      return source === 'run' && binding.verifiedAtRequest && binding.verifiedAtTake && held
    case 'copy': {
      const from = binding.original
      const decision = checked.original
      if (source !== 'export' || decision?.state !== 'readable' || decision.kind !== from.kind || decision.id !== from.id) return false
      if (from.kind === 'version') return decision.kind === 'version' && decision.version === from.version
      return from.kind !== 'file' || from.id !== file.id
    }
  }
}

export function fileAccess(reader: CurrentMembership | null, file: StoredFile | null, checked: VerifiedAccess | null): boolean {
  const member = membership.safeParse(reader).data
  const record = stored.safeParse(file).data
  const decisions = evidence.safeParse(checked).data
  return !!member && !!record && !!decisions && allowed(member, record, decisions)
}

export function mayAttachFile(reader: CurrentMembership | null, file: StoredFile | null, before: VerifiedAccess | null, target: VerifiedDestination | null): boolean {
  const member = membership.safeParse(reader).data
  const record = stored.safeParse(file).data
  const decisions = evidence.safeParse(before).data
  const change = destination.safeParse(target).data
  return !!member && !!record && !!decisions && !!change?.writable && matches(member, record, change) && allowed(member, record, decisions, change.target)
}
