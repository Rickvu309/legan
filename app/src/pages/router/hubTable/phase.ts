export type Chosen = { chooses: boolean; leaves: boolean }

export type PhaseAsk = { id: string | undefined; known: boolean; hubs: readonly string[]; plan: string | undefined; chosen: Chosen }

export type Phase = 'hub' | 'sign_in' | 'leaves' | 'choose' | 'not_found'

export function goesTo({ id, hubs, plan, chosen: { chooses, leaves } }: PhaseAsk): string | undefined {
  if (chooses || leaves) return undefined
  if (!id) return plan ?? hubs[0]
  return plan && plan !== id && !hubs.includes(id) ? plan : undefined
}

export function phaseOf({ id, known, hubs, plan, chosen: { chooses, leaves } }: PhaseAsk): Phase {
  if (chooses) return 'choose'
  if (!leaves && id && hubs.includes(id)) return 'hub'
  if (known && plan === id) return 'sign_in'
  if (leaves) return 'leaves'
  return hubs.length ? 'not_found' : 'choose'
}
