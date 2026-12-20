import { triageTeam } from '../../lib/triage.js'

export const UNREACHABLE = 'Legan can’t be reached right now. Check your connection and try again.'

export const TELEGRAM_STEPS = [
  'In Telegram, open @BotFather and send /newbot. Pick a name and a username ending in "bot". BotFather sends you a token.',
  'Paste the token here and press Connect.',
  'Press Start in Telegram, which opens the link, then press Start in the chat. From then on, send work to your bot. Only you can use it.',
]

export const confirmParts = (verifyAddress, before) => ({
  head: 'Waiting for the email from this address. Send one email from it to ',
  address: verifyAddress,
  tail: before ? ` before ${before}.` : '.',
})

export const BOTFATHER_URL = 'https://t.me/BotFather'

export const telegramSteps = bot => [
  { label: '1. Make a bot', description: TELEGRAM_STEPS[0], href: BOTFATHER_URL, done: Boolean(bot) },
  { label: '2. Connect it', description: bot ? `Connected as @${bot.username}.` : TELEGRAM_STEPS[1], done: Boolean(bot) },
  { label: '3. Start the chat', description: TELEGRAM_STEPS[2], done: Boolean(bot?.linked) },
]

export const TELEGRAM_RULE = 'Reply to a Legan message to add to that task. Any other message adds to your newest task while Legan works on it or waits for your answer, and otherwise starts a new task. Begin with /new to always start a new task.'

export const HELD_REASON = {
  unknown_sender: 'Sender is not on your allowed list',
  dmarc: 'Could not confirm it came from that address',
  too_large: 'Too large to read',
  malformed: 'Could not be read',
}

const SENDER_STATUS = { allowed: 'Allowed', pending: 'Waiting for confirmation' }

export function heldRows(held, senders = []) {
  const known = new Map(senders.map(sender => [sender.address.toLowerCase(), sender.status]))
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
      reason: HELD_REASON[mail.reason] ?? 'Not accepted',
      canAllow: stranger && !status,
      senderStatus: stranger && status ? SENDER_STATUS[status] ?? 'Waiting for confirmation' : null,
    }
  })
}

export function failureOf(error) {
  if (!error) return null
  if (error.signedOut) return { kind: 'signed_out', message: '' }
  if (error.network) return { kind: 'unreachable', message: UNREACHABLE }
  return { kind: 'refused', code: error.code ?? null, message: error.message || 'Legan couldn’t do that. Try again.' }
}

export function emailView(state) {
  const email = state?.email
  if (!email?.available) return { available: false }
  return { available: true, address: email.address, senders: email.senders ?? [] }
}

export function telegramView(state) {
  const telegram = state?.telegram
  if (!telegram?.available) return { available: false, step: null }
  const bot = telegram.bot ?? null
  if (!bot) return { available: true, step: 'token', bot: null }
  if (bot.linked) return { available: true, step: 'linked', bot, linked: bot.linked }
  return { available: true, step: 'start', bot, startUrl: bot.startUrl ?? null }
}

export const linkedLabel = linked => (linked?.username ? `Linked to @${linked.username}` : 'Linked to your Telegram account')

export function senderRows(senders, learned = {}, now = Date.now()) {
  return senders.map(sender => {
    if (sender.status !== 'pending') return { address: sender.address, status: 'allowed' }
    const known = learned[sender.address]
    const verifyAddress = sender.verifyAddress ?? known?.verifyAddress ?? null
    const expiresAt = sender.verifyExpiresAt ?? known?.verifyExpiresAt ?? null
    const expired = expiresAt ? Date.parse(expiresAt) <= now : false
    return { address: sender.address, status: expired ? 'expired' : 'pending', verifyAddress: expired ? null : verifyAddress, expiresAt }
  })
}

export function withSender(state, sender) {
  const email = state?.email
  if (!email?.available) return state
  const rest = email.senders.filter(s => s.address !== sender.address)
  const at = email.senders.findIndex(s => s.address === sender.address)
  const senders = at < 0 ? [...rest, sender] : [...rest.slice(0, at), sender, ...rest.slice(at)]
  return { ...state, email: { ...email, senders } }
}

export function withoutSender(state, address) {
  const email = state?.email
  if (!email?.available) return state
  return { ...state, email: { ...email, senders: email.senders.filter(s => s.address !== address) } }
}

export function withBot(state, bot) {
  if (!state?.telegram?.available) return state
  return { ...state, telegram: { available: true, bot } }
}

export function channelCards(state) {
  const email = emailView(state)
  const telegram = telegramView(state)
  return {
    email: {
      connected: email.available,
      description: email.available ? `Send requests to ${email.address}. They land in Triage.` : 'Not available on this Legan server yet.',
    },
    telegram: {
      connected: telegram.step === 'linked',
      description: !telegram.available ? 'Not available on this Legan server yet.'
        : telegram.step === 'linked' ? `${linkedLabel(telegram.linked)} through @${telegram.bot.username}`
        : telegram.step === 'start' ? `@${telegram.bot.username} is waiting for you to press Start`
        : 'Connect your own bot and send it work. Only you can use it.',
    },
  }
}

export function feedingKinds(state, teams, teamId) {
  if (triageTeam(null, teams)?.id !== teamId) return []
  const cards = channelCards(state)
  return Object.keys(cards).filter(kind => cards[kind].connected)
}
