const HOLDS = ['text', 'blocks', 'items', 'cells']

function pieces(value) {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(pieces)
  return value && typeof value === 'object' ? HOLDS.flatMap(key => pieces(value[key] ?? [])) : []
}

const lineOf = block => (block.items ?? block.blocks ?? block.cells ? pieces(block).join(' ') : pieces(block).join(''))

export function telegramWords(body) {
  const rich = body.rich_message?.blocks
  return rich ? rich.map(lineOf).join('\n') : String(body.text ?? body.caption ?? body.filename ?? '')
}

export const inChat = (calls, chat) => calls.filter(call => Number(call.body?.chat_id) === chat)

export const botMessageWith = (calls, words) => calls.findLast(call => call.method.startsWith('send') && Number.isInteger(call.result?.message_id) && telegramWords(call.body).includes(words)) ?? null
