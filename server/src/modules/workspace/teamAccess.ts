import type { TeamAccess } from '../../../../shared/index.ts'

type Access = TeamAccess | 'private'
type Data = Readonly<Record<string, unknown>>

function validAccess(value: unknown): value is Access {
  return value === 'open' || value === 'invite' || value === 'private'
}

const isPerson = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0

export function leadOf(data: object): string | null {
  const lead = 'lead' in data ? data.lead : null
  return isPerson(lead) ? lead : null
}

export function teamPlace(data: unknown): { access: Access; members: readonly string[]; lead: string | null } | null {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !('members' in data)) return null
  const { members } = data
  if (!Array.isArray(members) || !members.every(isPerson)) return null
  const access = 'access' in data ? data.access : 'open'
  return validAccess(access) ? { access, members, lead: leadOf(data) } : null
}

export function teamAccessWrite(stored: Data | null, sent: Data, mayChangeAccess: boolean): { access?: Access } | null {
  const current = teamPlace(stored)
  if (stored !== null && !current) return null
  if (!Object.hasOwn(sent, 'access')) {
    if (!stored || !current) return null
    return Object.hasOwn(stored, 'access') ? { access: current.access } : {}
  }
  const access = sent['access']
  if (!validAccess(access) || (!mayChangeAccess && access !== current?.access)) return null
  return { access }
}
