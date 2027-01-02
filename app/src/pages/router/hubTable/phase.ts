export type Chosen = { chooses: boolean; leaves: boolean }

export type PhaseAsk = { picks?: boolean; id: string | undefined; known: boolean; hubs: readonly string[]; plan: string | undefined; chosen: Chosen }

export type Phase = 'hub' | 'pick' | 'sign_in' | 'leaves' | 'choose' | 'not_found'

export const hubsFirst = (hubs: readonly { machine: string; on: boolean }[], online: ReadonlySet<string>, leads: string | undefined): string[] =>
  hubs.toSorted((a, b) => rank(a, online, leads) - rank(b, online, leads)).map(({ machine }) => machine)

const rank = ({ machine, on }: { machine: string; on: boolean }, online: ReadonlySet<string>, leads: string | undefined): number => machine === leads ? 0 : on && online.has(machine) ? 1 : 2

export function goesTo({ id, hubs, plan, chosen: { chooses, leaves } }: PhaseAsk): string | undefined {
  if (chooses || leaves) return undefined
  if (!id) return plan ?? hubs[0]
  return plan && plan !== id && !hubs.includes(id) ? plan : undefined
}

export function phaseOf({ id, known, hubs, plan, picks, chosen: { chooses, leaves } }: PhaseAsk): Phase {
  if (chooses) return 'choose'
  if (!leaves && id && hubs.includes(id)) return picks ? 'pick' : 'hub'
  if (known && plan === id) return 'sign_in'
  if (leaves) return 'leaves'
  return hubs.length ? 'not_found' : 'choose'
}
