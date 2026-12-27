import type { AgentAccount, AiSource, CheckTry, Computer, WorkAvailability, WorkBlock, WorkTargets } from '../../../../../shared/index.ts'
import { hubPlaces, type HubPlace } from '../../../lib/hubs/hubs.ts'
import { getState, uid, update } from '../../../lib/store.ts'
import { refusal } from '../demoStore.ts'
import { nowISO } from '../kit/clock.ts'
import { fleet } from '../kit/fleet.ts'

const FINE: WorkAvailability = { block: null, warning: null }
const no = (reason: WorkBlock['reason'], about: WorkBlock['about']): WorkAvailability => ({ block: { reason, about, text: 'This can’t be used yet.' }, warning: null })

function computerIs(computer: Computer, about: WorkBlock['about']): WorkAvailability {
  if (/^windows/i.test(computer.os)) return no('machine_unsupported', about)
  if (computer.pausedAt) return no('machine_paused', about)
  return computer.status === 'online' ? FINE : no('machine_offline', about)
}

const ACCOUNT: Partial<Record<AgentAccount['state'], WorkBlock['reason']>> = {
  expired: 'account_expired', signed_out: 'account_signed_out', changed: 'account_changed', disconnected: 'account_disconnected', unknown: 'machine_offline',
}

function accountIs(account: AgentAccount, home: Computer): WorkAvailability {
  const there = computerIs(home, 'account')
  const reason = ACCOUNT[account.state]
  return there.block || !reason ? there : no(reason, 'account')
}

const addressesAt = (addresses: readonly AiSource[], machine: string | null) =>
  Object.fromEntries(addresses.map(({ id, machine: home, state }) => [id, state === 'ready' && (machine === null || machine === home) ? FINE : no(state === 'key_refused' ? 'source_refused' : 'source_missing', 'account')]))

const hubsFor = (hubs: readonly HubPlace[], user: (machine: string) => boolean) => Object.fromEntries(hubs.filter(({ users }) => users.length).map(({ source, users, state }) =>
  [source, !users.some(user) ? no('hub_left', 'account') : state === 'off' || state === 'silent' ? no('hub_off', 'account') : state === 'limited' ? no('hub_limit', 'account') : FINE]))

async function answer(repository: string | null): Promise<WorkTargets> {
  const { computers, accounts: agentAccounts } = fleet()
  const addresses = getState().aiSources ?? []
  const { hubs: held, hubUses } = getState()
  const hubs = hubPlaces(held, hubUses, computers)
  const homes = agentAccounts.flatMap(account => {
    const home = computers.find(c => c.id === account.machine)
    return home ? [{ account, home }] : []
  })
  return {
    repository,
    computers: computers.map(computer => {
      const here = computerIs(computer, 'computer')
      const missing = !here.block && !!repository && !computer.repos?.some(r => r.key === repository)
      return {
        id: computer.id,
        ...(missing ? no('repo_missing', 'computer') : here),
        accounts: { ...Object.fromEntries(homes.map(({ account, home }) => {
          const alone = accountIs(account, home)
          return [account.id, !alone.block && home.id !== computer.id && !home.proxy ? no('proxy_off', 'account') : alone]
        })), ...addressesAt(addresses, computer.id), ...hubsFor(hubs, machine => machine === computer.id) },
      }
    }),
    accounts: { ...Object.fromEntries(homes.map(({ account, home }) => [account.id, accountIs(account, home)])), ...addressesAt(addresses, null), ...hubsFor(hubs, machine => computers.some(c => c.id === machine)) },
  }
}

const TRY_TAKES_MS = 4000

const keepTry = (tried: CheckTry) => update(s => ({ checkTries: [...(s.checkTries ?? []).filter(one => one.id !== tried.id), tried] }))

export function tryChecks(machine: string, repository: string): CheckTry {
  const checks = fleet().computers.find(one => one.id === machine)?.repos?.find(one => one.key === repository)?.checks
  if (!checks?.length) throw refusal(409, 'no_checks', 'This repository has no checks on this computer.')
  const tried: CheckTry = { id: `try-${machine}-${repository}`, machine, repository, run: uid('run'), state: 'running', reason: null, error: null, commit: null, at: nowISO(), install: null, checks: [] }
  keepTry(tried)
  setTimeout(() => {
    if (!getState().checkTries?.some(one => one.run === tried.run && one.state === 'running')) return
    keepTry({ ...tried, state: 'done', commit: '4f1c9d2aa01', at: nowISO(), checks: checks.map(({ name, command }, i) => ({ name, command, status: 'passed', exitCode: 0, durationMs: 6000 + i * 14_000, log: null })) })
  }, TRY_TAKES_MS)
  return tried
}

export function stopTry(run: string): boolean {
  const tried = getState().checkTries?.find(one => one.run === run)
  if (tried) keepTry({ ...tried, state: 'failed', reason: 'stopped', error: 'The checks were stopped.', at: nowISO() })
  return !!tried
}

export const standIn = { answer }
