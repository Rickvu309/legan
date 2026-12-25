import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button, IconButton, Tooltip } from '../../design-system/index.ts'
import { subscribe, getState, type AppState } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { saveDraft } from '../../lib/drafts.ts'
import { ReplyPill } from './chat.tsx'
import { withWords, type Typed } from './talkPlace.ts'

type PanelState = NonNullable<AppState['agentPanel']>
type Settle = (on: boolean, typed: Typed) => void

const ANSWER_WITHIN_MS = 3000
const HELD = { files: [], ready: [], uploading: true, add: () => {}, remove: () => {}, clear: () => {} }

const kept = () => getState().composerDrafts?.['bot'] ?? ''

function useKeptWords() {
  const words = useRef({ before: kept(), saved: kept() })
  const start = () => {
    if (kept() !== words.current.saved) words.current = { before: kept(), saved: kept() }
  }
  return {
    keep(text: string) {
      start()
      words.current.saved = withWords(words.current.before, text).text
      saveDraft('bot', words.current.saved)
    },
    giveBack() {
      start()
      saveDraft('bot', words.current.before)
    },
  }
}

function Asking({ typed, settle }: { typed: Typed | undefined; settle: Settle }) {
  const input = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState(typed?.text ?? '')
  const { keep, giveBack } = useKeptWords()
  useLayoutEffect(() => {
    const field = input.current!
    field.focus({ preventScroll: true })
    field.setSelectionRange(field.value.length, field.value.length)
  }, [])
  const done = useRef(false)
  const look = useRef(() => {})
  useEffect(() => {
    const answer = (on: boolean) => {
      const field = input.current
      if (done.current || !field || (on && !actions.Conversation)) return
      done.current = true
      giveBack()
      settle(on, { text: field.value, from: field.selectionStart, to: field.selectionEnd })
    }
    look.current = () => { const { conversation } = getState(); if (conversation !== undefined) answer(conversation) }
    const stop = subscribe(() => look.current())
    const timer = setTimeout(() => answer(false), ANSWER_WITHIN_MS)
    void actions.readConversation?.().then(on => answer(on === true))
    return () => {
      clearTimeout(timer)
      stop()
    }
  }, [])
  useEffect(() => look.current())
  return (
    <>
      <div className="ap-body" />
      <div className="ap-foot">
        <ReplyPill inputRef={input} value={text} onChange={value => { setText(value); keep(value) }} onSend={() => {}} busy={false} placeholder="Ask Legan…" uploads={HELD} />
      </div>
    </>
  )
}

export function PanelTalk({ st, settle, off, close }: { st: PanelState; settle: Settle; off: () => void; close: () => void }) {
  const { Conversation } = actions
  const on = st.talk === 'on'
  return (
    <>
      <header className="ap-head">
        <h2 className="ap-current ap-title">{on && 'Bot'}</h2>
        {on && <Tooltip label="Open Bot"><Button kind="ghost" icon="agent" className="ap-open" to="/bot" aria-label="Open Bot" /></Tooltip>}
        <IconButton icon="close" label="Close agent" keys="Esc" onClick={close} />
      </header>
      {on ? Conversation && <Conversation typed={st.typed ?? null} onOff={off} /> : <Asking typed={st.typed} settle={settle} />}
    </>
  )
}
