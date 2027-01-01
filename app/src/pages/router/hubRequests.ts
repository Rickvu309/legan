import type { AgentRun, AgentSession, Computer, Hub, HubAction, HubPowerAction, HubReason, HubRequest, HubRequests } from '../../../../shared/index.ts'
import { leganCommand } from '../../lib/agent/fixes.ts'
import { isHubSource } from '../../lib/hubs/hubs.ts'
import { jobTitle } from './jobs.ts'

export const isMac = (os: string): boolean => /^macos\b/i.test(os)

export const HUB_ACTIONS: Record<HubPowerAction, { button: string; going: string; mark: string; failed: string; wants: boolean }> = {
  hub_on: { button: 'Turn on', going: 'Turning on the hub', mark: 'Turning on…', failed: 'Legan couldn’t turn on the hub. Try again.', wants: true },
  hub_restart: { button: 'Restart', going: 'Restarting the hub', mark: 'Restarting…', failed: 'Legan couldn’t restart the hub. Try again.', wants: true },
  hub_off: { button: 'Turn off', going: 'Turning off the hub', mark: 'Turning off…', failed: 'Legan couldn’t turn off the hub, so it’s still on. Try again.', wants: false },
}

const inTerminal = (args: string, name: string): string => `run ${leganCommand(`hub ${args}`)} in Terminal on ${name}`

export const REASON_TEXT: Record<HubReason, (name: string, action: HubAction) => string> = {
  not_connected: name => `${name} isn’t connected to Legan. Connect it again in Router, then try again.`,
  revoked: name => `Legan no longer accepts ${name}, so nothing was changed. Connect it again in Router, then try again.`,
  legan_unreachable: name => `${name} couldn’t reach Legan to check that this workspace may have a hub. Check its internet connection, then try again.`,
  legan_refused: () => 'Legan refused to turn on the hub, so it stays off. Try again later.',
  not_open: () => 'A hub isn’t open for this workspace yet.',
  windows: name => `${name} runs Windows, so it can’t be a hub. Use a Mac or a Linux computer.`,
  no_tailscale: name => `A hub needs Tailscale, and Tailscale isn’t running or signed in on ${name}. Start it there, then try again.`,
  waits_for_tailscale: name => `The hub is turned on, and waits for Tailscale, which isn’t running or signed in on ${name}. Start Tailscale there, and the hub goes on by itself.`,
  tailscale_off: name => `The hub is turned on, but Tailscale isn’t running or signed in on ${name}. Start Tailscale there.`,
  port_taken: name => `The hub is turned on, but another program on ${name} uses its port. When that program ends, the hub goes on by itself.`,
  no_free_port: name => `${name} has no free port for the hub. Close a program there that uses the network, then try again.`,
  no_start_time: name => `${name} doesn’t say when its programs started, so Legan can’t run a hub there now. Restart ${name}, then try again.`,
  another_legan: name => `Another Legan on the same login on ${name} already has a hub, so nothing was changed. One login can run one hub.`,
  no_systemd: (name, action) => `Legan on ${name} can’t reach the service that runs the hub, so nothing was changed. To see what to do, ${inTerminal(action === 'hub_off' ? 'off' : 'on', name)}.`,
  service_refused: name => `${name} didn’t start the background service of the hub. Log out there and back in, then try again.`,
  stuck: name => `An earlier hub on ${name} can’t be ended. Restart ${name}, then try again.`,
  earlier_ending: () => 'The hub is turned on, and starts by itself when the one before it has ended. That one may still finish its open answers.',
  not_listening: name => `The hub is turned on, but it isn’t ready yet. If that stays, ${inTerminal('status', name)}.`,
  not_running: () => 'The hub is turned on, but it isn’t running. Try again.',
  still_stopping: () => 'The hub takes no new requests, but it hasn’t stopped yet. Wait a minute.',
  codes_kept: name => `The hub is off, but Legan couldn’t cancel the codes that nobody has used yet. They may work again when you turn it on. To cancel them, ${inTerminal('off', name)}.`,
  is_off: () => 'The hub was off, so it didn’t restart. Turn it on instead.',
  turned_off: name => `The hub was turned off on ${name} in the meantime, so it stays off.`,
  turned_on_since: name => `Somebody turned the hub on again on ${name}, or let in a teammate or a device there. So it stays on.`,
  busy: name => `${name} was still busy with an earlier press. Try again.`,
  needs_password: name => `${name} asks for its password for this, so Legan changed nothing. Run the command below there.`,
  not_changed: name => `The setting on ${name} didn’t change. Run the command below there.`,
  not_known: name => `Legan on ${name} doesn’t know how to do this. Update it there, then try again.`,
  no_answer: name => `${name} didn’t answer. Check that it’s awake and connected to the internet, then try again.`,
  failed: name => `Something went wrong on ${name}. To see how the hub is, ${inTerminal('status', name)}.`,
}

const OFF_ONLY: ReadonlySet<HubReason> = new Set(['waits_for_tailscale', 'tailscale_off', 'port_taken', 'service_refused', 'stuck', 'earlier_ending', 'not_listening', 'not_running', 'is_off', 'turned_off'])
const NOT_AGAIN: ReadonlySet<HubReason> = new Set(['is_off', 'turned_off', 'turned_on_since'])

export type Power = { going: HubPowerAction | null; failed: HubPowerAction | null; problem: string | null; offers: HubPowerAction[] }

const isOpen = (request: Pick<HubRequest, 'state'> | undefined): boolean => request?.state === 'asked' || request?.state === 'working'

export const isGoing = (request: Pick<HubRequest, 'state' | 'kept'> | undefined, away = false): boolean => isOpen(request) && !(away && request?.kept)

export const waitsText = (request: Pick<HubRequest, 'state' | 'kept'> | undefined, away: boolean, name: string): string | null => away && request?.kept && isOpen(request) ? `${name} turns off its hub by itself when it’s back.` : null

export type Refused = { action: HubAction; text: string; waits: boolean }

export const refusedNow = (refused: Refused | null, requests: readonly HubRequest[]): Refused | null => refused?.waits && !requests.some(one => isGoing(one)) ? null : refused

export const isPower = (action: HubAction): action is HubPowerAction => action in HUB_ACTIONS

export const ASKS_THE_MAC = 'Legan asks the Mac to stay awake on mains power.'

export const aboutTurningOn = (os: string, keepsAwake: boolean): string[] => ['Your other computers can use its accounts once it’s on.', ...(isMac(os) && keepsAwake ? [`While it’s on, ${ASKS_THE_MAC}`] : [])]

type PowerRequest = HubRequest & { action: HubPowerAction }

export const newestPower = (requests: readonly HubRequest[] = []): PowerRequest | undefined => requests.find((request): request is PowerRequest => isPower(request.action))

export function powerOf({ requests }: Pick<HubRequests, 'requests'>, on: boolean, name: string, pressed: HubAction | null = null, away = false): Power {
  const offers: HubPowerAction[] = on ? ['hub_restart', 'hub_off'] : ['hub_on']
  const newest = newestPower(requests)
  const going = pressed && isPower(pressed) ? pressed : (newest && isGoing(newest, away) ? newest.action : null)
  if (going) return { going, failed: null, problem: null, offers }
  if (!newest?.reason) return { going, failed: null, problem: null, offers }
  const { action, reason } = newest
  const settled = reason === 'codes_kept' ? on : action === 'hub_restart' ? on && OFF_ONLY.has(reason) : HUB_ACTIONS[action].wants === on
  if (settled) return { going, failed: null, problem: null, offers }
  return { going, failed: offers.includes(action) && !NOT_AGAIN.has(reason) ? action : null, problem: (REASON_TEXT[reason] ?? REASON_TEXT.failed)(name, action), offers }
}

const and = (names: readonly string[]): string => new Intl.ListFormat('en').format(names)

type Run = Pick<AgentRun, 'session' | 'state' | 'choice' | 'work'>

export const teammatesUnknown = (name: string): string => `Legan on ${name} is too old to say which teammates use its hub.`

export function turnOffLines(hub: Pick<Hub, 'machine' | 'callers' | 'guests' | 'allowed'>, computers: readonly Pick<Computer, 'id' | 'name'>[], runs: readonly Run[], sessions: readonly Pick<AgentSession, 'id' | 'title'>[]): string[] {
  const users = hub.callers.filter(({ state }) => state === 'joined').map(({ machine, name }) => computers.find(({ id }) => id === machine)?.name ?? name)
  const guests = (hub.guests ?? []).filter(({ removed }) => !removed).map(({ name }) => name ?? 'a teammate without a readable name')
  const who = [...users, ...guests, ...(hub.allowed ?? []).map(({ name }) => name)]
  const jobs = runs.filter(({ state, choice }) => (state === 'running' || state === 'stopping') && isHubSource(choice?.source) && choice.source.endsWith(`/hub/${hub.machine}`))
    .map(run => jobTitle(run, sessions.find(({ id }) => id === run.session)?.title))
  return [
    who.length ? `${and(who)} can’t use its accounts until you turn it on again.` : hub.guests && hub.allowed ? 'No computer uses it now.' : 'Legan knows of no computer that uses it now.',
    ...(hub.guests ? [] : [teammatesUnknown(computers.find(({ id }) => id === hub.machine)?.name ?? 'its computer')]),
    ...(hub.allowed ? [] : ['If you allowed a device of your own there with a command, it can’t use the hub until you turn it on again.']),
    ...(jobs.length ? [`${jobs.length === 1 ? 'This job uses' : 'These jobs use'} it now: ${and(jobs.map(job => `“${job}”`))}. Open answers get up to 30 seconds to finish.`] : []),
    'Teammate codes that nobody has used yet stop working.',
  ]
}
