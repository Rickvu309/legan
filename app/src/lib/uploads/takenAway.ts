import { currentWorkspace, newRequestId } from '../remote/index.ts'

type Taken = { key: string; fileId?: string }
type Message = { ask: string } | { to?: string; who: string; box?: string; keys: string[] }

const UNSTORED_MS = 2000

export function createTakenAway(hear: () => void) {
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('legan.files') : null
  const tab = newRequestId('tab')
  const heard = new Set<string>()
  let said: (Taken & { box: string; at: number })[] = []
  const who = () => currentWorkspace()?.slug ?? ''
  const nameOf = (account: string, box: string, key: string) => `${account}\n${box}\n${key}`
  const post = (message: Message) => channel?.postMessage(message)

  if (channel) {
    channel.onmessage = ({ data }: MessageEvent<Message>) => {
      if ('ask' in data) {
        const lately = Map.groupBy(said.filter(({ at }) => Date.now() - at < UNSTORED_MS), ({ box }) => box)
        for (const [box, files] of lately) post({ to: data.ask, who: who(), box, keys: files.map(({ key }) => key) })
      } else if (!data.to || data.to === tab) {
        for (const key of data.keys) heard.add(nameOf(data.who, data.box ?? '', key))
        hear()
      }
    }
    ;(channel as { unref?: () => void }).unref?.()
    post({ ask: tab })
  }

  return {
    has: (box: string, key: string): boolean => [box, ''].some(at => heard.has(nameOf(who(), at, key))),
    returnTo(box: string, key: string): void {
      heard.delete(nameOf(who(), box, key))
    },
    say(box: string, files: readonly Taken[]): void {
      if (!who() || !files.length) return
      said = [...said.filter(({ at }) => Date.now() - at < UNSTORED_MS), ...files.map(file => ({ ...file, box, at: Date.now() }))]
      post({ who: who(), box, keys: files.map(({ key }) => key) })
    },
    back(box: string, fileId: string): void {
      for (const at of [box, '']) heard.delete(nameOf(who(), at, fileId))
      said = said.filter(file => file.box !== box || file.fileId !== fileId)
    },
    forget(): void {
      heard.clear()
      said = []
    },
  }
}
