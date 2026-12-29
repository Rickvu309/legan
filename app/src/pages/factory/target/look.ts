import { refusalOf } from '../kit/refusal.ts'
import { explain } from './target.ts'

export const LOOK_MS = 15_000
const ASK_AGAIN_MS = 5_000

export type LookFailure = 'silent' | { problem: string }

export function waitForLook(ask: () => Promise<void>, end: (failure: LookFailure) => void) {
  let open = true
  let accepted = false
  const close = () => {
    open = false
    clearTimeout(second)
    clearTimeout(timer)
  }
  const finish = (result: LookFailure) => {
    if (!open) return
    close()
    end(result)
  }
  const failed = (error: unknown) => {
    if (!accepted) finish({ problem: refusalOf(error, explain('unchecked').fix.text) })
  }
  const send = () => ask().then(() => { accepted = true }, failed)
  const timer = setTimeout(() => accepted ? finish('silent') : failed(null), LOOK_MS)
  const second = setTimeout(send, ASK_AGAIN_MS)
  void send()
  return close
}
