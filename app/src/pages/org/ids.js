import { slugText } from '../../lib/address.js'

const freshId = (name, taken, word) => {
  const base = slugText(name) || word
  let id = base, n = 2
  while (taken.some(r => r.id === id)) id = base + '-' + n++
  return id
}

export const teamId = (name, teams) => freshId(name, teams, 'team')
export const automationId = (name, automations) => freshId(name, automations, 'automation')
