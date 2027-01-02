import { slugShaped } from '../address.ts'
import type { DeviceStorage } from './device.ts'

export type Place = { id: string; slug: string; name: string; role: 'Owner' | 'Admin' | 'Member'; factory?: true; own?: true; oldSlugs?: string[] }
export type Places = { person: string; workspaces: Place[] }
const account = (id: unknown): id is string => typeof id === 'string' && /^acct_[a-zA-Z0-9_-]+$/.test(id)

export function placesOf(data: unknown): Places | null {
  const list = data as Partial<Places> | null
  if (!account(list?.person) || !Array.isArray(list.workspaces)) return null
  const workspaces: Place[] = []
  for (const entry of list.workspaces) {
    if (!account(entry?.id) || !slugShaped(entry.slug) || typeof entry.name !== 'string' || typeof entry.role !== 'string') return null
    if (entry.id === list.person ? entry.own !== true || !Array.isArray(entry.oldSlugs) || !entry.oldSlugs.every(slugShaped) : entry.own !== undefined || entry.oldSlugs !== undefined) return null
    if (['Owner', 'Admin', 'Member'].includes(entry.role)) workspaces.push(entry)
  }
  return { person: list.person, workspaces }
}

export const hasFactory = ({ role, factory }: { role?: string; factory?: unknown }) => role === 'Owner' || factory === true

const lastKey = (person: string) => 'legan.workspace.last.' + person

export function lastPlace(storage: DeviceStorage | null, person: string) {
  try { return storage?.getItem(lastKey(person)) ?? null } catch { return null }
}

export function choosePlace({ person, workspaces }: Places, slug: string, storage: DeviceStorage | null) {
  const last = lastPlace(storage, person)
  const target = workspaces.find(entry => entry.slug === slug || entry.oldSlugs?.includes(slug))
  const place = target ?? workspaces.find(entry => entry.id === last) ?? workspaces.find(entry => entry.own) ?? workspaces[0]
  return { place, missed: !!slug && slug !== 'app' && !target }
}

export function rememberPlace(storage: DeviceStorage | null, person: string, workspace?: string) {
  if (workspace === undefined) {
    const last = lastPlace(storage, person)
    if (!last || last === person) return
    workspace = person
  }
  try { storage?.setItem(lastKey(person), workspace) } catch {}
}

export const deviceKey = (person: string, workspace?: string) => !workspace || workspace === person ? person : person + '~' + workspace
