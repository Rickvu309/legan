import { currentWorkspace, newRequestId } from '../remote/index.ts'

type Taken = { key: string; fileId?: string }
type Message = { ask: string } | { to?: string; who: string; keys: string[] }

const UNSTORED_MS = 2000

export function createTakenAway(hear: () => void) {
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('legan.files') : null
  const tab = newRequestId('tab')
  const heard = new Set<string>()
  let said: (Taken & { at: number })[] = []
  const who = () => currentWorkspace()?.slug ?? ''
  const nameOf = (account: string, key: string) => `${account}\n${key}`
  const post = (message: Message) => channel?.postMessage(message)

  if (channel) {
    channel.onmessage = ({ data }: MessageEvent<Message>) => {
      if ('ask' in data) {
        const keys = said.filter(({ at }) => Date.now() - at < UNSTORED_MS).map(({ key }) => key)
        if (keys.length) post({ to: data.ask, who: who(), keys })
      } else if (!data.to || data.to === tab) {
        for (const key of data.keys) heard.add(nameOf(data.who, key))
        hear()
      }
    }
    ;(channel as { unref?: () => void }).unref?.()
    post({ ask: tab })
  }

  return {
    has: (key: string): boolean => heard.has(nameOf(who(), key)),
    say(files: readonly Taken[]): void {
      if (!who() || !files.length) return
      said = [...said.filter(({ at }) => Date.now() - at < UNSTORED_MS), ...files.map(file => ({ ...file, at: Date.now() }))]
      post({ who: who(), keys: files.map(({ key }) => key) })
    },
    back(fileId: string): void {
      heard.delete(nameOf(who(), fileId))
      said = said.filter(file => file.fileId !== fileId)
    },
    forget(): void {
      heard.clear()
      said = []
    },
  }
}
