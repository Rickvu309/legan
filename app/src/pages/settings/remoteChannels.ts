import { triageTeam } from '../../lib/triage.ts'

export type RemoteSender = { address: string; status?: string; verifyAddress?: string | null; verifyExpiresAt?: string | null }
export type RemoteLinked = { username?: string | null; linkedAt?: string | null }
export type RemoteBot = { username: string; connectedAt?: string; linked?: RemoteLinked | null; startUrl?: string | null }
type Unavailable = { available: false }
type EmailState = Unavailable | { available: true; address: string; senders: RemoteSender[] }
type TelegramState = Unavailable | { available: true; bot: RemoteBot | null }
export type ChannelsState = { email?: EmailState; telegram?: TelegramState }
export type HeldMail = { id: string; from: { address?: string | null; name?: string | null } | null; subject?: string | null; at: string; reason: string }
type Failure = { kind: 'signed_out' | 'unreachable' | 'refused' | 'forbidden'; code?: string | null; message: string }
type Failing = { status?: number; signedOut?: boolean; network?: boolean; code?: string | null; message?: string; wordless?: boolean }
type Learned = Record<string, { verifyAddress?: string | null | undefined; verifyExpiresAt?: string | null | undefined }>
type SenderRow = { address: string; status: 'allowed' | 'pending' | 'expired'; verifyAddress?: string | null; expiresAt?: string | null }
type Step = { label: string; description: string; href?: string; done: boolean }
type TelegramView =
  | { available: false; step: null }
  | { available: true; step: 'token'; bot: null; startUrl?: undefined }
  | { available: true; step: 'linked'; bot: RemoteBot; linked: RemoteLinked }
  | { available: true; step: 'start'; bot: RemoteBot; startUrl: string | null }

export const UNREACHABLE = 'Legan can’t be reached right now. Check your connection and try again.'

export const TELEGRAM_STEPS: [string, string, string] = [
  'In Telegram, open @BotFather and send /newbot. Pick a name and a username ending in "bot". BotFather sends you a token.',
  'Paste the token here and press Connect.',
  'Press Start in Telegram, which opens the link, then press Start in the chat. From then on, send work to your bot. Only you can use it.',
]

export const confirmParts = (verifyAddress: string | null, before?: string | null) => ({
  head: 'Waiting for the email from this address. Send one email from it to ',
  address: verifyAddress,
  tail: before ? ` before ${before}.` : '.',
})

export const BOTFATHER_URL = 'https://t.me/BotFather'

export const telegramSteps = (bot: RemoteBot | null): [Step, Step, Step] => [
  { label: '1. Make a bot', description: TELEGRAM_STEPS[0], href: BOTFATHER_URL, done: Boolean(bot) },
  { label: '2. Connect it', description: bot ? `Connected as @${bot.username}.` : TELEGRAM_STEPS[1], done: Boolean(bot) },
  { label: '3. Start the chat', description: TELEGRAM_STEPS[2], done: Boolean(bot?.linked) },
]

const TELEGRAM_RULE = 'Reply to a Legan message to add to that task. Any other message adds to your newest task while Legan works on it or waits for your answer, and otherwise starts a new task. Begin with /new to always start a new task.'

const CONVERSATION_RULE = 'Ask a question or send a request. Reply to a Legan message about an issue to add to it. Begin with /new to always start a new issue.'

export const telegramRule = (conversation: boolean | undefined): string => (conversation ? CONVERSATION_RULE : TELEGRAM_RULE)

export const HELD_REASON = {
  unknown_sender: 'Sender is not on your allowed list',
  dmarc: 'Could not confirm it came from that address',
  too_large: 'Too large to read',
  malformed: 'Could not be read',
}

const HELD_TEXT: Record<string, string> = HELD_REASON

const SENDER_STATUS: Record<string, string> = { allowed: 'Allowed', pending: 'Waiting for confirmation' }

export function heldRows(held: HeldMail[], senders: RemoteSender[] = []) {
  const known = new Map(senders.map((sender): [string, string | undefined] => [sender.address.toLowerCase(), sender.status]))
  return held.map(mail => {
    const address = mail.from?.address ?? null
    const status = address ? known.get(address.toLowerCase()) : undefined
    const stranger = mail.reason === 'unknown_sender' && Boolean(address)
    return {
      id: mail.id,
      at: mail.at,
      address,
      sender: mail.from?.name || address || 'Unknown sender',
      subject: mail.subject || 'No subject',
      subjectMissing: !mail.subject,
      reason: HELD_TEXT[mail.reason] ?? 'Not accepted',
      canAllow: stranger && !status,
      senderStatus: stranger && status ? SENDER_STATUS[status] ?? 'Waiting for confirmation' : null,
    }
  })
}

export function failureOf(error: unknown): Failure | null {
  if (!error) return null
  const failing: Failing = error as Failing
  if (failing.signedOut) return { kind: 'signed_out', message: '' }
  if (failing.status === 403 && failing.code === 'forbidden') return { kind: 'forbidden', message: failing.message || failing.code }
  if (failing.network) return { kind: 'unreachable', message: UNREACHABLE }
  return { kind: 'refused', code: failing.code ?? null, message: (!failing.wordless && failing.message) || 'Legan couldn’t do that. Try again.' }
}

export function emailView(state: ChannelsState | null | undefined): EmailState {
  const email = state?.email
  if (!email?.available) return { available: false }
  return { available: true, address: email.address, senders: email.senders ?? [] }
}

export function telegramView(state: ChannelsState | null | undefined): TelegramView {
  const telegram = state?.telegram
  if (!telegram?.available) return { available: false, step: null }
  const bot = telegram.bot ?? null
  if (!bot) return { available: true, step: 'token', bot: null }
  if (bot.linked) return { available: true, step: 'linked', bot, linked: bot.linked }
  return { available: true, step: 'start', bot, startUrl: bot.startUrl ?? null }
}

export const linkedLabel = (linked: RemoteLinked | null | undefined) => (linked?.username ? `Linked to @${linked.username}` : 'Linked to your Telegram account')

export function senderRows(senders: RemoteSender[], learned: Learned = {}, now = Date.now()) {
  return senders.map((sender): SenderRow => {
    if (sender.status !== 'pending') return { address: sender.address, status: 'allowed' }
    const known = learned[sender.address]
    const verifyAddress = sender.verifyAddress ?? known?.verifyAddress ?? null
    const expiresAt = sender.verifyExpiresAt ?? known?.verifyExpiresAt ?? null
    const expired = expiresAt ? Date.parse(expiresAt) <= now : false
    return { address: sender.address, status: expired ? 'expired' : 'pending', verifyAddress: expired ? null : verifyAddress, expiresAt }
  })
}

export function withSender(state: ChannelsState | null, sender: RemoteSender): ChannelsState | null {
  const email = state?.email
  if (!email?.available) return state
  const rest = email.senders.filter(s => s.address !== sender.address)
  const at = email.senders.findIndex(s => s.address === sender.address)
  const senders = at < 0 ? [...rest, sender] : [...rest.slice(0, at), sender, ...rest.slice(at)]
  return { ...state, email: { ...email, senders } }
}

export function withoutSender(state: ChannelsState | null, address: string): ChannelsState | null {
  const email = state?.email
  if (!email?.available) return state
  return { ...state, email: { ...email, senders: email.senders.filter(s => s.address !== address) } }
}

export function withBot(state: ChannelsState | null, bot: RemoteBot | null): ChannelsState | null {
  if (!state?.telegram?.available) return state
  return { ...state, telegram: { available: true, bot } }
}

export function channelCards(state: ChannelsState | null | undefined) {
  const email = emailView(state)
  const telegram = telegramView(state)
  return {
    email: {
      connected: email.available,
      description: email.available ? `Send requests to ${email.address}. They land in Triage.` : 'Not available yet.',
    },
    telegram: {
      connected: telegram.step === 'linked',
      description: !telegram.available ? 'Not available yet.'
        : telegram.step === 'linked' ? `${linkedLabel(telegram.linked)} through @${telegram.bot.username}`
        : telegram.step === 'start' ? `@${telegram.bot.username} is waiting for you to press Start`
        : 'Connect your own bot and send it work. Only you can use it.',
    },
  }
}

export function feedingKinds(state: ChannelsState | null | undefined, teams: Parameters<typeof triageTeam>[1], teamId: string) {
  if (triageTeam(null, teams)?.id !== teamId) return []
  const cards = channelCards(state)
  return Object.entries(cards).filter(([, card]) => card.connected).map(([kind]) => kind)
}

type ChannelCache = { scope: readonly unknown[]; state: ChannelsState | null; failure: Failure | null; learned: Learned }

export function channelCache(scope: () => readonly unknown[]) {
  const empty = (scope: readonly unknown[]): ChannelCache => ({ scope, state: null, failure: null, learned: {} })
  let cache = empty([])
  let latest = 0
  let generation = 0
  const listeners = new Set<() => void>()
  const subscribe = (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn) }
  function snapshot() {
    const next = scope()
    if (next.length !== cache.scope.length || next.some((value, i) => value !== cache.scope[i])) {
      generation++
      cache = empty(next)
    }
    return cache
  }
  function set(changes: Partial<ChannelCache>) {
    cache = { ...snapshot(), ...changes }
    for (const fn of listeners) fn()
  }
  function denied(error: unknown) {
    if ((error as Failing | null)?.status !== 403) return false
    generation++
    set({ state: null, learned: {}, failure: failureOf(error) })
    return true
  }
  async function load(read: () => Promise<ChannelsState>) {
    const current = snapshot()
    if (current.failure?.kind === 'forbidden') return
    const id = ++latest
    const started = generation
    const active = () => snapshot().scope === current.scope && started === generation && id === latest
    if (current.failure) set({ failure: null })
    try {
      const state = await read()
      if (active()) set({ state, failure: null })
    } catch (error) {
      if (active() && !denied(error) && !cache.state) set({ failure: failureOf(error) })
    }
  }
  async function request<T>(read: () => Promise<T>, apply?: (answer: T) => void) {
    const current = snapshot()
    const started = generation
    const stale = () => snapshot().scope !== current.scope || started !== generation
    const ignored = { signedOut: true }
    if (!current.state) throw ignored
    try {
      const answer = await read()
      if (!stale()) {
        apply?.(answer)
        return answer
      }
    } catch (error) {
      if (!stale()) {
        denied(error)
        throw error
      }
    }
    throw ignored
  }
  return { snapshot, subscribe, set, load, request }
}
