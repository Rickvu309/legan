import { useEffect, useLayoutEffect, useRef } from 'react'
import { Composer, IconButton, Spinner, Stack } from '../../design-system/index.ts'
import { useDraft } from '../../lib/drafts.ts'
import { navigate } from '../../lib/router.ts'
import type { AppState } from '../../lib/store.ts'
import { LoadFailed } from './Bot.tsx'
import { Conversation } from './Conversation.tsx'
import type { Source } from './conversation.ts'
import { useConversation, useNow } from './useConversation.ts'
import './bot.css'

type Typed = NonNullable<NonNullable<AppState['agentPanel']>['typed']>
type Place = Pick<Typed, 'from' | 'to'>

function putCursor(field: HTMLTextAreaElement, place: Place | null): void {
  field.focus({ preventScroll: true })
  field.setSelectionRange(place?.from ?? field.value.length, place?.to ?? field.value.length)
}

function UntilLoaded({ place, leave }: { place: Place | null; leave: (place: Place, focused: boolean) => void }) {
  const foot = useRef<HTMLElement>(null)
  const [draft, setDraft] = useDraft('bot')
  useLayoutEffect(() => {
    const field = foot.current!.querySelector('textarea')!
    putCursor(field, place)
    return () => leave({ from: field.selectionStart, to: field.selectionEnd }, document.activeElement === field)
  }, [])
  return (
    <footer ref={foot} className="bot-column bot-foot">
      <Composer rows={1} label="Message Legan" placeholder="Message Legan…" value={draft} onChange={setDraft} enterSends submitting submitReason="You can send when the conversation has loaded."
        footerLeft={<IconButton icon="attach" label="Attach files" disabled />} />
    </footer>
  )
}

export function InPanel({ source, typed, onOff }: { source: Source; typed: Typed | null; onOff: () => void }) {
  const { store, loaded } = useConversation(source)
  const now = useNow()
  const box = useRef<HTMLDivElement>(null)
  const cursor = useRef<{ place: Place | null; focused: boolean }>({ place: typed, focused: true })
  const ready = loaded.status === 'ready'
  const off = ready && !loaded.state?.on
  useEffect(() => { if (off) onOff() }, [off])
  useLayoutEffect(() => {
    const field = ready && cursor.current.focused && box.current!.querySelector<HTMLTextAreaElement>('.bot-foot textarea')
    if (field) putCursor(field, cursor.current.place)
  }, [ready])
  return (
    <div ref={box} className="bot-body bot-panel">
      {ready ? !off && <Conversation loaded={loaded} store={store} source={source} needs={null} now={now} settings={() => navigate('/bot?open=settings')} /> : <>
        <div className="bot-panel-wait">
          {loaded.status === 'failed' ? <LoadFailed retry={() => void store.retry()} /> : <Stack padding={8} align="center"><Spinner label="Loading Bot" /></Stack>}
        </div>
        <UntilLoaded place={cursor.current.place} leave={(place, focused) => { cursor.current = { place, focused } }} />
      </>}
    </div>
  )
}
