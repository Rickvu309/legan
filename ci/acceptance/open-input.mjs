import { appendFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function hearLines({ stdin = process.stdin, out, session, onFirst, talks = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects', 'stand-in') }) {
  const waiting = []
  let left = ''
  let begun = false
  let onLate = null

  const read = message => {
    mkdirSync(talks, { recursive: true })
    appendFileSync(join(talks, `${session}.jsonl`), `${JSON.stringify({ type: 'user', uuid: message.uuid })}\n`)
    out({ ...message, isReplay: true })
    return message.message.content[0].text
  }

  const take = () => waiting.splice(0).map(message => read(message).split('\n').at(-1))

  const hear = line => {
    const message = JSON.parse(line)
    if (message.type === 'user' && !begun) {
      begun = true
      onFirst(read(message))
    } else if (message.type === 'user') {
      waiting.push(message)
      if (onLate) onLate(take())
    } else {
      const at = waiting.findIndex(({ uuid }) => uuid === message.request.message_uuid)
      if (at >= 0) waiting.splice(at, 1)
      out({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response: { cancelled: at >= 0 } } })
    }
  }

  stdin.setEncoding('utf8')
  stdin.on('data', text => {
    const lines = (left + text).split('\n')
    left = lines.pop()
    for (const line of lines) hear(line)
  })

  return { take, rest: later => { onLate = later } }
}
