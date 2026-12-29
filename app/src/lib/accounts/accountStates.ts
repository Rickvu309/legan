import type { AgentAccount, AgentId, Computer } from '../../../../shared/index.ts'
import { AGENTS, AGENT_IDS, anyAgent, can, isWindows } from '../agent/computer.ts'
import { leganCommand } from '../agent/fixes.ts'
import { FAULTS, STATES, agentFault, type Tone } from './states.ts'

type Help = 'sign_in' | 'fix_agent' | null

type AccountView = {
  situation: Situation
  why: string | null
  byItself: string | null
  tone: Tone
  state: string
  plan: string | null
  lines: string[]
  help: Help
  action: 'connect' | 'disconnect' | null
}

type NoAccountView = { line: string; agents: { id: AgentId; help: Help }[] }

type Seen = Pick<Computer, 'name' | 'status' | 'lastSeenAt' | 'agents' | 'updateAvailable'> & Partial<Pick<Computer, 'os' | 'notTaken'>>

const SIGN_INS = AGENT_IDS.flatMap(id => AGENTS[id].planSignIn ?? [])
const PEOPLE: ReadonlySet<string> = new Set(SIGN_INS.map(({ method }) => method))
const METHODS: Record<string, string> = {
  ...Object.fromEntries(SIGN_INS.map(({ method, label }) => [method, label])),
  oauth_token: 'Token set on this computer',
  api_key: 'API key',
  apikey: 'API key',
  api_key_helper: 'API key from a script',
  third_party: 'Cloud provider',
  own_provider: 'Own provider in Codex’s settings',
  unread: 'Account Legan can’t read',
}

type Situation = keyof typeof STATES

const USED_FIRST: readonly Situation[] = ['ready', 'different_sign_in', 'expired', 'signed_out', 'disconnected', 'no_work', 'not_on_mac', 'not_on_windows', 'not_ready', 'outdated', 'sandbox', 'own_folder', 'legan_folder', 'system_folder', 'codex_folder', 'missing', 'unnamed', 'unchecked', 'not_found', 'offline']

const FIXED_ON_AGENT: readonly Situation[] = FAULTS

const namesPerson = (account: AgentAccount): boolean => PEOPLE.has(account.method) && account.label.includes('@')

const takesNoKey = ({ agent, method }: AgentAccount): boolean => AGENTS[agent].needsFingerprint && method === 'api_key'

function situationOf(computer: Seen, id: AgentId, account: AgentAccount | null): Situation {
  if (computer.status !== 'online') return 'offline'
  const agent = computer.agents.find(a => a.id === id)
  const unsupported = AGENTS[id].on(computer).unsupported
  if (unsupported) return unsupported
  const fault = agentFault(agent)
  if (fault === 'not_ready') return fault
  if (account && takesNoKey(account)) return fault ?? 'unnamed'
  switch (account?.state) {
    case undefined: return fault ?? (agent?.problem === 'unchecked' ? 'unchecked' : 'not_found')
    case 'ready': return fault ?? 'ready'
    case 'signed_out': return fault === 'missing' ? fault : agent?.problem === 'unchecked' ? 'unchecked' : 'signed_out'
    case 'changed': return 'different_sign_in'
    case 'expired': return agent?.problem === 'unchecked' && !replacesKey(account!) ? 'unchecked' : 'expired'
    case 'disconnected': return 'disconnected'
    default: return AGENTS[id].needsFingerprint ? fault ?? (agent?.problem === 'unchecked' ? 'unchecked' : 'unnamed') : 'unchecked'
  }
}

function planName(plan: string | null | undefined): string | null {
  return plan?.split(/[\s_-]+/).filter(Boolean).map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ') || null
}

const outOfDate = (computer: Seen): string => computer.notTaken?.why === 'needs_command'
  ? `Legan on ${computer.name} is out of date, and this update needs a command. The computer’s page has it. After you run it, the accounts show here.`
  : `Legan on ${computer.name} is out of date. It updates by itself when it isn’t working, then its accounts show here.`
const signInThere = (computer: Seen): string => `Sign in on ${computer.name}, and it shows here within a minute.`

function addressLine({ address, method }: AgentAccount, where?: string): string | null {
  if (!address) return null
  if (method === 'own_provider') return `${where ? `On ${where}, ` : ''}Codex sends its requests to an address that you or your company set. Whoever runs that address can read them.`
  if (where) return address.custom
    ? `On ${where}, Legan sends this program’s requests to an address that you or your company set. Whoever runs that address can read them. Legan can’t see a plan behind it.`
    : `On ${where}, this sign-in goes through an address that you or your company set. Whoever runs that address can read the requests and any key or token sent with them.`
  return address.custom
    ? 'Legan sends this program’s requests to an address that you or your company set. Whoever runs that address can read them. Legan can’t see a plan behind it.'
    : 'This sign-in goes through an address that you or your company set. Whoever runs that address can read the requests and any key or token sent with them.'
}

const nameOf = (account: AgentAccount): string =>
  account.address?.custom ? `Custom address ${account.address.host}` : namesPerson(account) ? account.label : METHODS[account.method] ?? 'Another sign-in method'

function unusedLine(account: AgentAccount, where: string, inList = false): string {
  if (takesNoKey(account)) return `Legan uses ${AGENTS[account.agent].label} only with a ${AGENTS[account.agent].planSignIn!.label}.`
  if (account.agent === 'grok') {
    const place = inList ? where : 'this computer'
    const signIn = inList ? 'Sign in there' : 'Sign in'
    if (account.whose === 'team' || account.whose === 'organization') return `Grok Build on ${place} is signed in as a team or an organization. Legan doesn’t support that yet. ${signIn} with your own account, or choose another agent.`
    if (account.whose === 'unclear') return `Legan can’t tell if Grok Build on ${place} is signed in with your own account, or as a team or an organization. ${signIn} again with your own account, or choose another agent.`
  }
  return `${AGENTS[account.agent].label} on ${where} doesn’t say which account it uses, so Legan can’t use it. Check the sign-in there.`
}

export function accountView(computer: Seen & { inList?: boolean }, id: AgentId, account: AgentAccount | null, worksWith: string | null = null): AccountView {
  const situation = situationOf(computer, id, account)
  const why = account && situation === 'unnamed' ? unusedLine(account, computer.name, computer.inList) : null
  const byItself = situation === 'unchecked' ? `Legan checks the sign-in on ${computer.name} by itself.` : null
  const lines: string[] = []
  let help: Help = FIXED_ON_AGENT.includes(situation) ? 'fix_agent' : null
  if (account) {
    const who = nameOf(account)
    const through = addressLine(account)
    if (situation === 'different_sign_in') lines.push(namesPerson(account) ? `Now signed in as ${who}. Connect it if Legan may use it.` : `Now it uses this: ${who}. Connect it if Legan may use it.`)
    else lines.push(who)
    if (why) {
      lines.push(why)
      help = 'sign_in'
    } else if (!namesPerson(account) && !account.address?.custom && !AGENTS[id].needsFingerprint) lines.push('If another one replaces it, Legan can’t see such a change.')
    if (account.method === 'own_provider') lines.push('Legan uses it for documents. To build with Codex, sign in to it.')
    if (through) lines.push(through)
    if (situation === 'expired' && !PEOPLE.has(account.method)) lines.push(`Replace the key or token on ${computer.name}. Legan never asks for it here.`)
    else if (situation === 'expired' || situation === 'signed_out') {
      lines.push(worksWith
        ? `${AGENTS[id].label} can use ${worksWith}, and needs no sign-in for it. To use this account again, sign in on ${computer.name}.`
        : `Sign in again on ${computer.name}. Legan never asks for the password here.`)
      help = 'sign_in'
    }
  } else if (situation === 'not_found') {
    lines.push(computer.updateAvailable ? outOfDate(computer) : signInThere(computer))
    if (!computer.updateAvailable) help = 'sign_in'
  }
  const connects = situation === 'different_sign_in' || situation === 'disconnected'
  const connected = !!account?.connectedAt && account.state !== 'disconnected'
  return { situation, why, byItself, ...STATES[situation], plan: planName(account?.plan), lines, help, action: connects ? 'connect' : connected ? 'disconnect' : null }
}

type Held = { computer: Computer; account: AgentAccount }

export type Source = {
  key: string
  source: string | null
  agent: AgentId
  label: string
  who: string
  held: readonly Held[]
  situation: Situation
  takesWork: boolean
  paidByUse: boolean
  price: string | null
  tone: Tone
  state: string
  lines: string[]
  signIn: boolean
  connect: Held | null
  connectHere: Held[]
  disconnect: Held[]
}

const PAID_BY_USE: ReadonlySet<string> = new Set(['api_key', 'apikey', 'api_key_helper', 'third_party'])

function priceOf(account: AgentAccount): string | null {
  if (account.address?.custom) return null
  if (PAID_BY_USE.has(account.method)) return 'Your provider charges per use.'
  if (!PEOPLE.has(account.method) || !can(account.agent, 'planShare')) return 'Legan can’t see whether it costs money per use.'
  const plan = planName(account.plan)
  return plan ? `Included in your ${plan} plan.` : 'Included in your plan.'
}

const listed = (held: readonly Held[]): string => new Intl.ListFormat('en').format(held.map(({ computer }) => computer.name))

function nowOn({ computer, account }: Held): Situation {
  if (computer.status !== 'online' && account.state === 'unknown') return 'offline'
  const situation = situationOf({ ...computer, status: 'online' }, account.agent, account)
  return situation === 'ready' && isWindows(computer) ? 'no_work' : situation
}

const replacesKey = ({ state, method }: AgentAccount): boolean => state === 'expired' && !PEOPLE.has(method)

export const keyExpired = (accounts: readonly AgentAccount[], computer: Pick<Computer, 'id'>, agent: AgentId): boolean =>
  accounts.some(account => account.machine === computer.id && account.agent === agent && replacesKey(account))

function sourceOf(key: string, held: readonly Held[]): Source {
  const by = USED_FIRST.map(situation => ({ situation, held: held.filter(one => nowOn(one) === situation) })).filter(group => group.held.length)
  const [{ situation, held: here }, ...others] = by as [typeof by[number], ...typeof by]
  const { account } = here[0]!
  const agent = AGENTS[account.agent].label
  const name = nameOf(account)
  const custom = account.address?.custom
  const shown = here.some(({ computer }) => computer.status === 'online') ? situation : 'offline'
  const doing = (action: AccountView['action'], among: readonly Held[]) => among.filter(one => accountView(one.computer, one.account.agent, one.account).action === action)
  const asks = doing('connect', here)
  const connect = asks.length === 1 ? asks[0]! : null
  const through = held.filter(one => one.account.address)
  const keys = held.filter(one => replacesKey(one.account))
  return {
    key,
    source: account.source ?? null,
    agent: account.agent,
    label: custom ? name : agent,
    who: name,
    held,
    situation: shown,
    takesWork: here.some(one => shown === 'ready' && one.computer.status === 'online' && !one.computer.pausedAt),
    paidByUse: !custom && PAID_BY_USE.has(account.method),
    price: priceOf(account),
    ...STATES[shown],
    lines: [
      [`${custom ? agent : name.replace(/ on this computer$/, '')} on ${listed(here)}.`, 'Only you.', priceOf(account)].filter(Boolean).join(' '),
      situation === 'different_sign_in' ? 'Connect it if Legan may use it.' : null,
      situation === 'unnamed' ? unusedLine(account, listed(here), true) : null,
      ...others.map(group => group.situation === 'offline'
        ? `${listed(group.held)} ${group.held.length === 1 ? 'is' : 'are'} offline.`
        : `${STATES[group.situation].state} on ${listed(group.held)}.`),
      keys.length ? `Replace the key or token on ${listed(keys)}. Legan never asks for it here.` : null,
      ...[true, false].map(kind => through.filter(one => one.account.address!.custom === kind)).filter(group => group.length).map(group => addressLine(group[0]!.account, listed(group))),
    ].filter(line => line !== null),
    signIn: here.some(one => accountView({ ...one.computer, status: 'online' }, one.account.agent, one.account).help === 'sign_in'),
    connect,
    connectHere: [...(connect ? [] : asks), ...doing('connect', others.flatMap(group => group.held))],
    disconnect: doing('disconnect', held),
  }
}

const sourceKey = ({ id, source, label }: AgentAccount): string => source ? JSON.stringify([source, label]) : id

export function sourcesOf(computers: readonly Computer[], accounts: readonly AgentAccount[]): Source[] {
  const groups = new Map<string, Held[]>()
  for (const computer of computers) {
    for (const account of accounts) {
      if (account.machine !== computer.id || AGENTS[account.agent].on(computer).unsupported) continue
      const key = sourceKey(account)
      groups.set(key, [...groups.get(key) ?? [], { computer, account }])
    }
  }
  return [...groups].map(([key, held]) => sourceOf(key, held)).sort((a, b) => Number(a.agent > b.agent) - Number(a.agent < b.agent))
}

const signInFails = (account: AgentAccount | null): boolean =>
  !!account && (account.state === 'expired' || account.state === 'signed_out' || (account.expiresAt !== null && Date.parse(account.expiresAt) <= Date.now()))

const STOPPED: Partial<Record<AgentAccount['state'], string>> = {
  disconnected: 'You disconnected its account, so Legan doesn’t use it. See Accounts, below.',
  changed: 'Another account is signed in, so Legan doesn’t use it yet. See Accounts, below.',
}

export function installedView(computer: Seen, id: AgentId, account: AgentAccount | null, { builds, buildsHere, ready = () => 'Ready for documents and chats.' }: { builds: boolean; buildsHere: boolean; ready?: ((agent: AgentId, builds: boolean) => string) | undefined }): { tone: Tone; state: string; note: string } {
  const online = computer.status === 'online'
  const agent = computer.agents.find(a => a.id === id)
  const version = `Version ${agent?.version}`
  const unused = account && situationOf(computer, id, account) === 'unnamed' ? 'Legan can’t use its sign-in. See Accounts, below.' : null
  const stopped = unused ?? (signInFails(account) ? 'Its sign-in doesn’t work now. See Accounts, below.' : account && STOPPED[account.state])
  const stops = online && agent?.settings ? `Documents and chats don’t start, because its own settings add a folder. To see which, run ${leganCommand('status')} there.` : ''
  if (!builds && !stopped && stops) return { tone: 'neutral', state: 'Installed', note: `${version}. ${stops}` }
  if (!builds && !stopped) return { tone: online ? 'review' : 'neutral', state: online ? 'Ready' : 'Was ready', note: version }
  const parts = [`${version}.`]
  if (stopped) parts.push(stopped)
  else {
    const says = stops || online && ready(id, buildsHere && account?.state === 'ready')
    if (says) parts.push(says)
    if (buildsHere && !account) parts.push('Work orders need an account, below.')
  }
  return { tone: 'neutral', state: online ? 'Installed' : 'Was installed', note: parts.join(' ') }
}

export function noAccountView(computer: Seen, ids: readonly AgentId[]): NoAccountView {
  const { name } = computer
  if (!computer.lastSeenAt) return { line: `${name} hasn’t connected to Legan yet. Its accounts show here once it does.`, agents: [] }
  if (computer.status !== 'online') return { line: `${name} is offline. Wake it, or start Legan on it again, and its accounts show here.`, agents: [] }
  const helped = (id: AgentId) => ({ id, help: accountView(computer, id, null).help })
  const agents = ids.filter(id => !AGENTS[id].on(computer).unsupported).map(helped)
  if (agents.every(a => a.help === 'fix_agent')) {
    const optional = computer.agents.some(({ id }) => AGENTS[id as AgentId].byChoice && !can(id, 'documents'))
    const names = anyAgent({ ability: 'documents', computer, withoutChoice: optional ? 'an agent' : undefined })
    return { line: `Get ${names} working on ${name}, then sign in there.`, agents: [...agents, ...AGENT_IDS.filter(id => !ids.includes(id) && can(id, 'documents') && AGENTS[id].on(computer).installable).map(helped)] }
  }
  if (computer.updateAvailable) return { line: outOfDate(computer), agents: [] }
  return { line: signInThere(computer), agents }
}

type Failure = { code?: string; network?: boolean; wordless?: boolean; message?: string } | null | undefined

const said = (error: Failure): string | null => error?.message && !error.wordless ? error.message : null

export const accountRefusal = {
  connect(error: Failure, computer: string): string {
    if (error?.network) return 'Legan can’t be reached right now. Try again.'
    if (error?.code === 'account_moved') return `The sign-in on ${computer} changed. Check which account it is now, then connect it.`
    if (error?.code === 'computer_offline') return `${computer} is offline. Wake it, then connect the account again.`
    return said(error) ?? 'Legan couldn’t connect this account. Try again.'
  },
  disconnect(error: Failure): string {
    if (error?.network) return 'Legan can’t be reached right now, so this account may still be connected. Try again.'
    return said(error) ?? 'Legan couldn’t disconnect this account. Try again.'
  },
}
