const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

interface StandInSender {
  address: string
  status: string
  verifyAddress?: string
  verifyExpiresAt?: string
}

interface StandInHeldMail {
  id: string
  reason: string
  from: { address: string }
  [field: string]: unknown
}

interface StandInChannelsOptions {
  address: string
  senders?: StandInSender[]
  held?: StandInHeldMail[]
  telegram?: object
  points?: 'here' | 'elsewhere' | 'unknown'
}

export function standInChannels({ address, senders = [], held = [], telegram = { available: false }, points = 'here' }: StandInChannelsOptions): () => void {
  const real = globalThis.fetch
  let known = senders
  let bot = telegram
  let pointing = points
  globalThis.fetch = async (url: RequestInfo | URL, init: RequestInit = {}) => {
    const path = new URL(String(url), location.origin).pathname
    if (path === '/api/channels') return json(200, { email: { available: true, address, senders: known }, telegram: bot })
    if (path === '/api/channels/telegram/bot/points') return json(200, { points: pointing })
    if (path === '/api/channels/telegram/bot' && init.method === 'POST' && 'bot' in bot) {
      const again = { ...(bot.bot as object), connectedAt: new Date().toISOString() }
      bot = { ...bot, bot: again }
      pointing = 'here'
      return json(201, { bot: again })
    }
    if (path === '/api/channels/email/held') return json(200, { held })
    const allow = /^\/api\/channels\/email\/held\/([^/]+)\/allow$/.exec(path)
    const mail = allow && init.method === 'POST' && held.find(m => m.id === decodeURIComponent(allow[1] ?? '') && m.reason === 'unknown_sender')
    if (allow) {
      if (!mail) return json(404, { error: { code: 'not_found', message: 'No such held mail' } })
      const sender = { address: mail.from.address, status: 'pending', verifyAddress: `confirm-${mail.id}@in.example.test`, verifyExpiresAt: new Date(Date.now() + 30 * 60000).toISOString() }
      known = [...known.filter(s => s.address !== sender.address), sender]
      return json(201, { sender })
    }
    return real(url, init)
  }
  return () => { globalThis.fetch = real }
}
