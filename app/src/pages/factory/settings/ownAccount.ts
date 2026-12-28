import { isHubSource } from '../../../lib/hubs/hubs.ts'
import { accountOptions, type Facts } from '../target/target.ts'

export function ownAccount(facts: Facts, machine: string | null): string | null {
  const usual = facts.answer?.usual?.account
  const all = accountOptions(facts, machine)
  if (isHubSource(usual) && all.some(one => one.account.id === usual)) return usual
  const options = all.filter(one => !isHubSource(one.account.source))
  const here = options.filter(one => one.account.machine === machine)
  return (here.find(one => one.account.id === usual) ?? here[0] ?? options.find(one => !one.blocked))?.account.id ?? null
}
