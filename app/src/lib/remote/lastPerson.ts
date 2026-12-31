import type { DeviceStorage } from './device.ts'

const LAST_PERSON = 'legan.person'
const NAMES = ['legan.factory.last', 'legan.factory.open', 'legan.sidebar.teams', 'legan.hubs.agreed', 'legan.work.greeted']
const STARTS = ['legan.factory.recent.', 'legan.reviewed.', 'legan.tree.']

export function forgetOtherPerson(storage: DeviceStorage | null, person: string) {
  if (!storage) return
  try {
    const last = storage.getItem(LAST_PERSON)
    if (last === person) return
    const names = Array.from({ length: storage.length }, (_, i) => storage.key(i))
    if (last) for (const name of names) if (name && (NAMES.includes(name) || STARTS.some(start => name.startsWith(start)))) storage.removeItem(name)
    storage.setItem(LAST_PERSON, person)
  } catch {}
}
