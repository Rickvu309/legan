import { readFileSync } from 'node:fs'
import { Agent, request } from 'node:http'
import { createInterface } from 'node:readline'

function carry(file) {
  const { url, secret } = JSON.parse(readFileSync(file, 'utf8'))
  const agent = new Agent({ keepAlive: true })
  let version

  const ask = body => new Promise((done, failed) => {
    const headers = { authorization: `Bearer ${secret}`, accept: 'application/json', 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), ...(version && { 'mcp-protocol-version': version }) }
    request(url, { method: 'POST', agent, headers }, answer => {
      const parts = []
      answer.on('data', part => parts.push(part)).on('error', failed).on('end', () => done({ status: answer.statusCode, text: Buffer.concat(parts).toString() }))
    }).on('error', failed).end(body)
  })

  createInterface({ input: process.stdin }).on('line', async line => {
    if (!line.trim()) return
    const { id, method } = JSON.parse(line)
    try {
      const { status, text } = await ask(line)
      if (id === undefined) return
      if (status !== 200) throw new Error(`Legan answered ${status}.`)
      const answer = JSON.parse(text)
      if (method === 'initialize') version = answer.result?.protocolVersion
      process.stdout.write(`${JSON.stringify(answer)}\n`)
    } catch {
      if (id !== undefined) process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: 'The tools of Legan did not answer.' } })}\n`)
    }
  }).on('close', () => process.exit())
}

if (import.meta.main) carry(process.argv[2])
