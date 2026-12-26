import { execSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'

export function hubOf(args) {
  const given = args.includes('--settings') ? args[args.indexOf('--settings') + 1] : null
  if (!given) return null
  const settings = JSON.parse(given.startsWith('{') ? given : existsSync(given) ? readFileSync(given, 'utf8') : '{}')
  const address = settings.env?.ANTHROPIC_BASE_URL
  return address && settings.apiKeyHelper ? { address, helper: settings.apiKeyHelper } : null
}

export async function askHub({ address, helper }, model) {
  const key = execSync(helper, { encoding: 'utf8' }).trim()
  const answer = await fetch(`${address}/v1/messages`, {
    method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: model ?? 'stand-in', max_tokens: 1, messages: [{ role: 'user', content: 'stand-in' }] }),
  })
  const text = await answer.text()
  return answer.ok ? null : `API Error: ${answer.status} ${text.slice(0, 200)}`
}

export function logsWith(folder, text) {
  return readdirSync(folder, { recursive: true }).filter(name => {
    if (!/\.(log|jsonl)$/.test(name)) return false
    try {
      return readFileSync(join(folder, name), 'utf8').includes(text)
    } catch {
      return false
    }
  })
}

export async function standInModel(key) {
  let asked = 0
  let withKey = 0
  const server = createServer((req, res) => {
    req.resume().on('end', () => {
      asked++
      if (req.headers['x-api-key'] === key) withKey++
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ id: `msg_${asked}`, type: 'message', role: 'assistant', model: 'stand-in', content: [{ type: 'text', text: 'Done.' }], stop_reason: 'end_turn', usage: { input_tokens: 12, output_tokens: 3 } }))
    })
  })
  await new Promise((ok, no) => server.once('error', no).listen(0, '127.0.0.1', ok))
  return {
    address: `http://127.0.0.1:${server.address().port}`,
    key,
    asked: () => asked,
    withKey: () => withKey,
    close: () => new Promise(ok => { server.close(ok); server.closeAllConnections() }),
  }
}
