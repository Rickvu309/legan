import type { AgentAccount, AgentId, Computer, ComputerAgent } from '../../../../shared/index.ts'

type Tone = 'neutral' | 'review' | 'pending' | 'error'

export type Help = 'sign_in' | 'fix_agent' | null

export type AccountView = {
  tone: Tone
  state: string
  plan: string | null
  lines: string[]
  help: Help
  action: 'connect' | 'disconnect' | null
}

export type NoAccountView = { line: string; agents: { id: AgentId; help: Help }[] }

type Seen = Pick<Computer, 'name' | 'status' | 'lastSeenAt' | 'agents' | 'updateAvailable'>

const PEOPLE = new Set(['claude.ai', 'chatgpt'])
const METHODS: Record<string, string> = {
  'claude.ai': 'Claude account',
  chatgpt: 'ChatGPT account',
  oauth_token: 'Token set on this computer',
  api_key: 'API key',
  apikey: 'API key',
  api_key_helper: 'API key from a script',
  third_party: 'Cloud provider',
  unread: 'Account Legan can’t read',
}

const STATES = {
  ready: { tone: 'review', state: 'Connected' },
  signed_out: { tone: 'error', state: 'Signed out' },
  expired: { tone: 'error', state: 'Sign-in expired' },
  different_sign_in: { tone: 'pending', state: 'Different sign-in' },
  disconnected: { tone: 'neutral', state: 'Disconnected' },
  offline: { tone: 'neutral', state: 'Computer is offline' },
  unchecked: { tone: 'neutral', state: 'Not checked yet' },
  not_found: { tone: 'neutral', state: 'No account found' },
  missing: { tone: 'neutral', state: 'Not installed' },
  outdated: { tone: 'pending', state: 'Needs an update' },
  sandbox: { tone: 'pending', state: 'Can’t start' },
} satisfies Record<string, { tone: Tone; state: string }>

type Situation = keyof typeof STATES

const FIXED_ON_AGENT: readonly Situation[] = ['missing', 'outdated', 'sandbox']

const namesPerson = (account: AgentAccount): boolean => PEOPLE.has(account.method) && account.label.includes('@')

const agentFault = (agent: ComputerAgent | undefined): 'missing' | 'outdated' | 'sandbox' | null =>
  !agent ? 'missing' : agent.problem === 'outdated' || agent.problem === 'sandbox' ? agent.problem : null

function situationOf(computer: Seen, id: AgentId, account: AgentAccount | null): Situation {
  if (computer.status !== 'online') return 'offline'
  const fault = agentFault(computer.agents.find(a => a.id === id))
  switch (account?.state) {
    case undefined: return fault ?? 'not_found'
    case 'ready': return fault ?? 'ready'
    case 'signed_out': return fault === 'missing' ? fault : 'signed_out'
    case 'changed': return 'different_sign_in'
    case 'expired': case 'disconnected': return account!.state as Situation
    default: return 'unchecked'
  }
}

function planName(plan: string | null | undefined): string | null {
  return plan?.split(/[\s_-]+/).filter(Boolean).map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ') || null
}

const outOfDate = (computer: Seen): string => `Legan on ${computer.name} is out of date. It updates by itself when it isn’t working, then its accounts show here.`
const signInThere = (computer: Seen): string => `Sign in on ${computer.name}, and it shows here within a minute.`

function addressLine({ address }: AgentAccount): string | null {
  if (!address) return null
  return address.custom
    ? 'Legan sends this program’s requests to an address you set. Whoever runs that address can read them. Legan can’t see a plan behind it.'
    : 'This sign-in goes through an address you set. Whoever runs that address can read the requests and the sign-in’s token.'
}

const nameOf = (account: AgentAccount): string =>
  account.address?.custom ? `Custom address ${account.address.host}` : namesPerson(account) ? account.label : METHODS[account.method] ?? 'Another sign-in method'

export function accountView(computer: Seen, id: AgentId, account: AgentAccount | null): AccountView {
  const situation = situationOf(computer, id, account)
  const lines: string[] = []
  let help: Help = FIXED_ON_AGENT.includes(situation) ? 'fix_agent' : null
  if (account) {
    const who = nameOf(account)
    const through = addressLine(account)
    if (situation === 'different_sign_in') lines.push(namesPerson(account) ? `Now signed in as ${who}. Connect it if Legan may use it.` : `Now it uses this: ${who}. Connect it if Legan may use it.`)
    else lines.push(who)
    if (!namesPerson(account) && !account.address?.custom) lines.push('If another one replaces it, Legan can’t see such a change.')
    if (through) lines.push(through)
    if (situation === 'expired' && !PEOPLE.has(account.method)) lines.push(`Replace the key or token on ${computer.name}. Legan never asks for it here.`)
    else if (situation === 'expired' || situation === 'signed_out') {
      lines.push(`Sign in again on ${computer.name}. Legan never asks for the password here.`)
      help = 'sign_in'
    }
  } else if (situation === 'not_found') {
    lines.push(computer.updateAvailable ? outOfDate(computer) : signInThere(computer))
    if (!computer.updateAvailable) help = 'sign_in'
  }
  const connects = situation === 'different_sign_in' || situation === 'disconnected'
  const connected = !!account?.connectedAt && account.state !== 'disconnected'
  return { ...STATES[situation], plan: planName(account?.plan), lines, help, action: connects ? 'connect' : connected ? 'disconnect' : null }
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
  const stopped = signInFails(account) ? 'Its sign-in doesn’t work now. See Accounts, below.' : account && STOPPED[account.state]
  if (!builds && !stopped) return { tone: online ? 'review' : 'neutral', state: online ? 'Ready' : 'Was ready', note: version }
  const parts = [`${version}.`]
  if (stopped) parts.push(stopped)
  else {
    const says = online && !agent?.settings && ready(id, buildsHere && account?.state === 'ready')
    if (says) parts.push(says)
    if (buildsHere && !account) parts.push('Work orders need an account, below.')
  }
  return { tone: 'neutral', state: online ? 'Installed' : 'Was installed', note: parts.join(' ') }
}

export function noAccountView(computer: Seen, ids: readonly AgentId[]): NoAccountView {
  const { name } = computer
  if (!computer.lastSeenAt) return { line: `${name} hasn’t connected to Legan yet. Its accounts show here once it does.`, agents: [] }
  if (computer.status !== 'online') return { line: `${name} is offline. Wake it, or start Legan on it again, and its accounts show here.`, agents: [] }
  const agents = ids.map(id => ({ id, help: accountView(computer, id, null).help }))
  if (agents.every(a => a.help === 'fix_agent')) return { line: `Get Claude Code or Codex working on ${name}, then sign in there.`, agents }
  if (computer.updateAvailable) return { line: outOfDate(computer), agents: [] }
  return { line: signInThere(computer), agents }
}

type Failure = { code?: string; network?: boolean; message?: string } | null | undefined

const said = (error: Failure): string | null => error?.message && error.message !== error.code ? error.message : null

export function connectRefusal(error: Failure, computer: string): string {
  if (error?.network) return 'Legan can’t be reached right now. Try again.'
  if (error?.code === 'account_moved') return `The sign-in on ${computer} changed. Check which account it is now, then connect it.`
  if (error?.code === 'computer_offline') return `${computer} is offline. Wake it, then connect the account again.`
  return said(error) ?? 'Legan couldn’t connect this account. Try again.'
}

export function disconnectRefusal(error: Failure): string {
  if (error?.network) return 'Legan can’t be reached right now, so this account may still be connected. Try again.'
  return said(error) ?? 'Legan couldn’t disconnect this account. Try again.'
}
