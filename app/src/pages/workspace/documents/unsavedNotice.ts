import type { copyText, toast } from '../../../design-system/index.ts'
import type { onDocumentSave } from '../../../lib/remote/index.ts'
import { refusalText } from './versionHistory.ts'

type SaveEvent = Parameters<Parameters<typeof onDocumentSave>[0]>[0]

export type UncopiedText = { title: string; text: string; partial: boolean; discard: () => void; onClose: () => void }

type Ways = { toast: typeof toast; copyText: typeof copyText; offerText: (uncopied: UncopiedText) => void }

export const notKeptText = (why: 'full' | 'unkept', title: string): string => `${why === 'full' ? 'This browser’s storage is full.' : 'Legan can’t keep your edits in this browser.'} Keep this page open until “${title}” is saved.`

export function showUnsaved(e: SaveEvent & { discard: () => void }, title: string, { toast, copyText, offerText }: Ways): void {
  const reason = refusalText(e.error, 'save')
  const text = e.copyText
  const message = text === undefined ? `“${title}” wasn’t saved. ${reason}` : `An earlier edit of “${title}” wasn’t saved. ${reason}`
  const discard = { action: 'Discard changes', onAction: e.discard, duration: Infinity, replaceKey: e }
  let dismiss: ReturnType<typeof toast>
  const show = () => {
    const copy = async () => {
      if (!text) return
      const copied = await copyText(text)
      if (!copied) return offerText({ title, text, partial: !!e.partial, discard: e.discard, onClose: () => { if (!e.signal?.aborted) show() } })
      if (e.signal?.aborted) return
      dismiss = toast(e.partial ? 'Only the text was copied, not pictures or layout.' : 'Text copied', discard)
    }
    dismiss = toast(message, { ...discard, tone: 'error', ...(text && { action: 'Copy text', onAction: copy }) })
  }
  show()
  e.signal?.addEventListener('abort', () => dismiss?.(), { once: true })
}
