import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const { url, word } = JSON.parse(readFileSync(process.argv[2], 'utf8'))
createInterface({ input: process.stdin }).on('line', async line => {
  const { id } = JSON.parse(line)
  try {
    const answer = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${word}`, accept: 'application/json', 'content-type': 'application/json' }, body: line })
    const text = await answer.text()
    if (id !== undefined) process.stdout.write(`${text}\n`)
  } catch (error) {
    if (id !== undefined) process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: error.message } })}\n`)
  }
})
