import type { TeamAccess } from '../../../../shared/index.ts'

type Access = TeamAccess | 'private'
type Data = Readonly<Record<string, unknown>>

function validAccess(value: unknown): value is Access {
  return value === 'open' || value === 'invite' || value === 'private'
}

export function teamPlace(data: unknown): { access: Access; members: readonly string[] } | null {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !('members' in data)) return null
  const { members } = data
  if (!Array.isArray(members) || !members.every(id => typeof id === 'string' && id.trim().length > 0)) return null
  const access = 'access' in data ? data.access : 'open'
  return validAccess(access) ? { access, members } : null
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
