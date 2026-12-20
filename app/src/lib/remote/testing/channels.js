const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

export function standInChannels({ address, senders = [], held = [] }) {
  const real = globalThis.fetch
  let known = senders
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(String(url), location.origin).pathname
    if (path === '/api/channels') return json(200, { email: { available: true, address, senders: known }, telegram: { available: false } })
    if (path === '/api/channels/email/held') return json(200, { held })
    const allow = /^\/api\/channels\/email\/held\/([^/]+)\/allow$/.exec(path)
    const mail = allow && init.method === 'POST' && held.find(m => m.id === decodeURIComponent(allow[1]) && m.reason === 'unknown_sender')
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
