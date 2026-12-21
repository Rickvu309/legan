import { slugText } from '../../lib/address.ts'

const freshId = (name: string, taken: readonly { id: string }[], word: string) => {
  const base = slugText(name) || word
  let id = base, n = 2
  while (taken.some(r => r.id === id)) id = base + '-' + n++
  return id
}

export const teamId = (name: string, teams: readonly { id: string }[]) => freshId(name, teams, 'team')
export const automationId = (name: string, automations: readonly { id: string }[]) => freshId(name, automations, 'automation')
