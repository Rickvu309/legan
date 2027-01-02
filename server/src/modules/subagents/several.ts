import { HttpError, ToolRefused } from '../../platform/index.ts'

export type ToSend = { chat: string; message: string; files?: readonly string[] | undefined; kind?: 'ask' | 'review' | 'work' | undefined }
type Said = { text: string; isRefused: boolean }
export type Shown = (words: (text: string, one: ToSend) => string) => string

const nameOf = ({ chat }: ToSend): string => chat.replace(/^@/, '').toLowerCase()
const isWritten = (error: unknown): error is Error => error instanceof ToolRefused || (error instanceof HttpError && error.status !== 401 && error.status < 500)

export async function sendEach(messages: readonly ToSend[], send: (one: ToSend, asksInCall: number) => Promise<string>, then: (shown: Shown) => Promise<string> = async shown => shown(words => words)): Promise<string> {
  const names = messages.map(nameOf)
  const twice = names.find((name, i) => names.indexOf(name) !== i)
  if (twice) throw new ToolRefused(`${twice} is in this call more than once. Put all that you want from it into one message. Nothing was sent.`)
  const asks = messages.filter(({ kind }) => kind === 'ask' || kind === 'review')
  if (messages.length === 1) {
    const text = await send(messages[0]!, asks.length)
    return then(words => words(text, messages[0]!))
  }
  const said = new Map<ToSend, Said>()
  const one = async (message: ToSend): Promise<void> => {
    said.set(message, await send(message, asks.length).then(text => ({ text, isRefused: false }), (error: unknown) => {
      if (isWritten(error)) return { text: error.message, isRefused: true }
      throw error
    }))
  }
  for (const message of messages) if (!asks.includes(message)) await one(message)
  for (const end of await Promise.allSettled(asks.map(one))) if (end.status === 'rejected') throw end.reason
  const shown: Shown = words => messages.map((message, i) => {
    const { text, isRefused } = said.get(message)!
    return `${i + 1}. To ${message.chat}${isRefused ? ', refused' : ''}:\n${isRefused ? text : words(text, message)}`
  }).join('\n\n')
  if ([...said.values()].every(({ isRefused }) => isRefused)) throw new ToolRefused(shown(text => text))
  return then(shown)
}
