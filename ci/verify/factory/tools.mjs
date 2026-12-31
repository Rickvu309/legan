import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

export function toolsOver(command, args) {
  const program = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'], env: { PATH: process.env.PATH } })
  const waits = new Map()
  createInterface({ input: program.stdout }).on('line', line => {
    const answer = JSON.parse(line)
    waits.get(answer.id)?.(answer)
    waits.delete(answer.id)
  })
  return {
    close: () => program.stdin.end(),
    send: message => new Promise(done => {
      if (message.id === undefined) done(null)
      else waits.set(message.id, done)
      program.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
    }),
  }
}

export function toolsAt({ url, headers, allowed, send }) {
  let id = 0
  const post = send ?? (async message => {
    const res = await fetch(url, {
      method: 'POST', signal: AbortSignal.timeout(60_000), body: JSON.stringify({ jsonrpc: '2.0', ...message }),
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    })
    if (!res.ok) throw new Error(`the tools answered ${res.status}`)
    return res.status === 202 ? null : res.json()
  })
  const ask = async (method, params) => {
    const { result, error } = await post({ id: ++id, method, params })
    if (error) throw new Error(`${method}: ${error.message}`)
    return result
  }
  return {
    async open() {
      await ask('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'stand-in', version: '1' } })
      await post({ method: 'notifications/initialized' })
      return (await ask('tools/list', {})).tools.map(tool => tool.name)
    },
    async refuses(name, input) {
      const { isError } = await ask('tools/call', { name, arguments: input })
      return isError === true
    },
    async call(name, input) {
      if (!allowed.includes(name)) throw new Error(`the run may not use ${name}`)
      const { content, isError } = await ask('tools/call', { name, arguments: input })
      if (isError) throw new Error(`${name}: ${content[0].text}`)
      return content[0].text
    },
  }
}
