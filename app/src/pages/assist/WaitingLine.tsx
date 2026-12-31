import { useEffect, useMemo, useState, type RefObject } from 'react'
import type { AgentSession, WaitingItem, WaitingText } from '../../../../shared/index.ts'
import { Button, toast } from '../../design-system/index.ts'
import { isOwnChat } from '../../lib/rights/rights.ts'
import { getState, useStore } from '../../lib/store.ts'
import { keepFocus } from './keepFocus.ts'
import { PromptBubble } from './kit/bubbles.tsx'
import { backToBox, focusReply, usePendingReplies } from './replies.ts'
import { hostedRuns } from './sessions.ts'
import { fromServer, knowText, lineOf, othersLine, setTaken, whyWaits, type Shown } from './waitingLine.ts'
import './waitingLine.css'

type Chat = Pick<AgentSession, 'id' | 'runs' | 'activities'> & { line?: WaitingItem[]; mine?: unknown }

const FAILED = 'Legan can’t be reached. Check your connection and try again.'
const STARTED = 'Legan has already started this message.'

type Box = RefObject<HTMLTextAreaElement | null> | null

function intoBox(session: string, requestId: string, { text, sent }: WaitingText, box: Box): void {
  const before = getState().waitingTexts?.[requestId]?.insteadOf ?? []
  backToBox(session, {
    text, quote: null,
    with: {
      quoted: (sent.quote ?? []).map(({ run, document }) => ({ ...(run && { runId: run }), ...(document && { documentId: document }) })),
      sources: sent.sources, addedByHand: sent.addedByHand, files: sent.files, insteadOf: [...before, requestId],
    },
  })
  if (box) box.current?.focus()
  else focusReply(session)
}

async function takeBack(session: string, { id, requestId }: Shown): Promise<WaitingText | null> {
  setTaken(requestId, true)
  const back = await hostedRuns()?.waiting?.remove(id).catch(() => null) ?? null
  if (back?.state === 'removed') return back
  setTaken(requestId, false)
  toast(back?.run ? STARTED : FAILED, back?.run ? {} : { tone: 'error', replaceKey: 'waiting-failed' })
  return null
}

async function remove(session: string, item: Shown, box: Box): Promise<void> {
  const back = await takeBack(session, item)
  if (back) toast('Message removed', back.text ? { action: 'Edit', onAction: () => intoBox(session, item.requestId, back, box) } : {})
}

async function edit(session: string, item: Shown, box: Box): Promise<void> {
  const back = await takeBack(session, item)
  if (!back) return
  intoBox(session, item.requestId, back, box)
  if (back.withoutQuotes) toast('What you quoted is no longer open to Legan, so it was left out.')
}

async function sendNow({ id }: Shown): Promise<void> {
  const answer = await hostedRuns()?.waiting?.send(id).catch(() => null) ?? null
  if (!answer) toast(FAILED, { tone: 'error', replaceKey: 'waiting-failed' })
  else if (answer.state === 'question') toast('Answer the question first. This message comes after it.')
}

function useText(session: string, { id, requestId, at }: Shown) {
  const known = useStore(s => s.waitingTexts?.[requestId])
  const [tries, setTries] = useState(0)
  const [isLost, setLost] = useState(false)
  const isKnown = !!known
  useEffect(() => {
    if (isKnown) return undefined
    let isCurrent = true
    hostedRuns()?.waiting?.read(id).then(text => { if (isCurrent) knowText(requestId, fromServer(session, text, at)) }, () => { if (isCurrent) setLost(true) })
    return () => { isCurrent = false }
  }, [session, id, requestId, at, isKnown, tries])
  return { known, again: isLost && !isKnown ? () => { setLost(false); setTries(tries + 1) } : null }
}

function Row({ session, item, line, box }: { session: Chat; item: Shown; line: readonly Shown[]; box: Box }) {
  const { known, again } = useText(session.id, item)
  const [isAsked, setAsked] = useState(false)
  const { text, canSend } = whyWaits(item, session, line)
  const press = (action: () => Promise<void>) => () => {
    if (isAsked) return
    setAsked(true)
    void action().finally(() => setAsked(false))
  }
  const about = known?.text.split('\n').findLast(part => part.trim())?.slice(0, 80) ?? 'message'
  return (
    <li className="ses-prompt ses-waits">
      {known && <PromptBubble text={known.text} files={known.files} />}
      {!known && <div className="ses-prompt-row ses-prompt-note is-waiting">{again ? <><span>Legan couldn’t load this message.</span><Button size="sm" variant="ghost" onClick={again}>Try again</Button></> : <span>Loading message…</span>}</div>}
      <div className={'ses-prompt-row ses-prompt-note' + (item.state === 'refused' ? '' : ' is-waiting')}>
        <span aria-live="polite">{text}</span>
        {!item.isSending && <>
          {canSend && <Button size="sm" variant="ghost" aria-label={`Send: ${about}`} onClick={press(() => sendNow(item))}>Send</Button>}
          <Button size="sm" variant="ghost" aria-label={`Edit: ${about}`} onClick={press(() => edit(session.id, item, box))}>Edit</Button>
          <Button size="sm" variant="ghost" aria-label={`Remove: ${about}`} onClick={event => { keepFocus(event.currentTarget); press(() => remove(session.id, item, box))() }}>Remove</Button>
        </>}
      </div>
    </li>
  )
}

export function WaitingLine({ session, box = null }: { session: Chat; box?: Box }) {
  const texts = useStore(s => s.waitingTexts)
  const taken = useStore(s => s.takenBack)
  const isOwn = useStore(s => isOwnChat(session, s))
  const replies = usePendingReplies(session)
  const line = useMemo(() => {
    const stored = lineOf(session, { ...(texts && { waitingTexts: texts }), ...(taken && { takenBack: taken }) })
    const there = new Set(stored.map(({ requestId }) => requestId))
    return [...stored, ...replies.filter(({ reason, requestId }) => reason === 'sending' && !there.has(requestId)).map(({ requestId, at }): Shown => ({ id: requestId, requestId, at, state: 'waiting', isSending: true }))]
  }, [session, texts, taken, replies])
  if (!line.length) return null
  if (!isOwn) return <p className="ses-note">{othersLine(line.length)}</p>
  return <ol className="ses-line" aria-label="Messages that wait">{line.map(item => <Row key={item.requestId} session={session} item={item} line={line} box={box} />)}</ol>
}
