import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { AgentSession, WaitingItem, WaitingText } from '../../../../shared/index.ts'
import { Button, toast } from '../../design-system/index.ts'
import { ApiError } from '../../lib/remote/index.ts'
import { isOwnChat } from '../../lib/rights/rights.ts'
import { getState, useStore } from '../../lib/store.ts'
import { keepFocus, useKeepFocus } from './keepFocus.ts'
import { PromptBubble } from './kit/bubbles.tsx'
import { LEFT_OUT, beginEdit, editWaiting, forgetEdit, leaveEdit, putInBox } from './lateEdit.ts'
import { letGo } from './letGo.ts'
import { insideTurn, takesNow, type Inside, type SendWay } from './messagesNow.ts'
import { focusReply, usePendingReplies } from './replies.ts'
import { hostedRuns, readWaiting } from './sessions.ts'
import { lineOf, readText, othersLine, setTaken, whyWaits, type Shown } from './waitingLine.ts'
import './waitingLine.css'

type Chat = Pick<AgentSession, 'id' | 'runs' | 'activities'> & { line?: WaitingItem[]; mine?: unknown }

const FAILED = 'Legan can’t be reached. Check your connection and try again.'
const STARTED = 'Legan has already started this message.'
const STAYS = 'Legan’s agent already has this message, so it can’t be taken back.'
const READ = 'Legan has already read this message.'
const NOT_YET = 'Legan couldn’t take this message back yet.'
const SEND: Record<SendWay, string> = { now: 'Send now', again: 'Send again' }

type Box = RefObject<HTMLTextAreaElement | null> | null

type Back = WaitingText & { insteadOf: string[] }

function intoBox(session: string, back: Back, box: Box): void {
  putInBox(session, back)
  if (box) box.current?.focus()
  else focusReply(session)
}

async function takeBack(session: string, { id, requestId, state }: Shown, isEdit = false): Promise<Back | null> {
  const before = getState().waitingTexts?.[requestId]?.insteadOf ?? []
  let refused = false
  const askBack = async () => await hostedRuns()?.waiting?.remove(id).catch(error => {
    refused = error instanceof ApiError && error.code === 'already_given'
    return null
  }) ?? null
  forgetEdit(requestId)
  setTaken(requestId, state !== 'handed')
  let back = await askBack()
  if (back?.state === 'handed') {
    setTaken(requestId, false)
    if (isEdit) beginEdit(requestId, { session, id, insteadOf: before })
    const { item, stuck } = await letGo(session, requestId)
    const isUnclear = item?.state === 'unclear'
    if (!stuck && !isUnclear) back = await askBack()
    const isOpen = !!stuck || isUnclear || back?.state === 'handed'
    if (back && !isOpen) forgetEdit(requestId)
    if (isEdit) leaveEdit(requestId, readWaiting)
    if (isOpen) {
      if (!isUnclear && stuck !== 'lost') toast(NOT_YET)
      return null
    }
  }
  if (back?.state === 'removed') return { ...back, insteadOf: [...before, requestId] }
  setTaken(requestId, false)
  const late = refused ? STAYS : back?.state === 'read' ? READ : back?.run ? STARTED : null
  toast(late ?? FAILED, late ? {} : { tone: 'error', replaceKey: 'waiting-failed' })
  return null
}

async function remove(session: string, item: Shown, box: Box): Promise<void> {
  const back = await takeBack(session, item)
  if (back) toast('Message removed', back.text ? { action: 'Edit', onAction: () => intoBox(session, back, box) } : {})
}

async function edit(session: string, item: Shown, box: Box): Promise<void> {
  if (item.state !== 'handed') {
    const waiting = hostedRuns()?.waiting
    if (waiting) await editWaiting(session, item, waiting.read, waiting.remove, () => {
      if (box) box.current?.focus()
      else focusReply(session)
    })
    return
  }
  const back = await takeBack(session, item, true)
  if (!back) return
  intoBox(session, back, box)
  if (back.withoutQuotes) toast(LEFT_OUT)
}

async function send(item: Shown, way?: SendWay): Promise<void> {
  const waiting = hostedRuns()?.waiting
  const answer = await waiting?.[way === 'now' ? 'now' : 'send'](item.id, item).catch(() => null)
  if (!answer) toast(FAILED, { tone: 'error', replaceKey: 'waiting-failed' })
  else if (answer.state === 'question') toast('Answer the question first. This message comes after it.')
  else if (answer.says && ((!item.revision && answer.reason === 'costs_now') || (item.state === 'refused' && answer.state === 'refused' && answer.says === item.says))) toast(answer.says)
}

function useText(session: string, item: Shown) {
  const { id, requestId, state, reason } = item
  const known = useStore(s => s.waitingTexts?.[requestId])
  const [tries, setTries] = useState(0)
  const [isLost, setLost] = useState(false)
  const isKnown = known?.text !== undefined
  useEffect(() => {
    if (isKnown) return undefined
    let isCurrent = true
    hostedRuns()?.waiting?.read(id).then(text => {
      if (!isCurrent) return
      setLost(false)
      readText(session, item, text)
    }, () => { if (isCurrent) setLost(true) })
    return () => { isCurrent = false }
  }, [session, id, requestId, state, reason, isKnown, tries]) // eslint-disable-line react-hooks/exhaustive-deps
  return { words: known?.text, files: known?.files, again: isLost && !isKnown ? () => { setLost(false); setTries(tries + 1) } : null }
}

function SendButton({ about, label, onSend }: { about: string; label: string; onSend: () => void }) {
  const place = useRef<HTMLSpanElement>(null)
  useKeepFocus(place)
  return <span ref={place} className="ses-waits-send"><Button size="sm" variant="ghost" aria-label={`${label}: ${about}`} onClick={onSend}>{label}</Button></span>
}

function Row({ session, item, line, box }: { session: Chat; item: Shown; line: readonly Shown[]; box: Box }) {
  const { words, files, again } = useText(session.id, item)
  const [isAsked, setAsked] = useState(false)
  const takes = useStore(s => takesNow(session, s))
  const stays = useStore(s => item.state === 'handed' && s.agentRuns?.find(run => run.id === item.run)?.messagesStay === true)
  const { text, canSend = false, way, canEdit = true, canRemove = true }: Partial<Inside> & { text: string; canSend?: boolean } = insideTurn(isAsked && item.state === 'handed' ? { ...item, leaving: true } : item, session, takes, stays) ?? whyWaits(item, session, line)
  const press = (action: () => Promise<void>) => () => {
    if (isAsked) return
    setAsked(true)
    void action().finally(() => setAsked(false))
  }
  const about = words?.split('\n').findLast(part => part.trim())?.slice(0, 80) ?? 'message'
  return (
    <li className="ses-prompt ses-waits">
      {words !== undefined && <PromptBubble text={words} files={files} />}
      {words === undefined && <div className="ses-prompt-row ses-prompt-note is-waiting">{again ? <><span>Legan couldn’t load this message.</span><Button size="sm" variant="ghost" onClick={again}>Try again</Button></> : <span>Loading message…</span>}</div>}
      <div className={'ses-prompt-row ses-prompt-note' + (item.state === 'refused' ? '' : ' is-waiting')}>
        <span>{text}</span>
        {!item.isSending && <>
          {canSend && <SendButton about={about} label="Send" onSend={press(() => send(item))} />}
          {way && <SendButton about={about} label={SEND[way]} onSend={press(() => send(item, way))} />}
          {canEdit && <Button size="sm" variant="ghost" aria-label={`Edit: ${about}`} onClick={event => { if (item.state === 'handed') keepFocus(event.currentTarget); press(() => edit(session.id, item, box))() }}>Edit</Button>}
          {canRemove && <Button size="sm" variant="ghost" aria-label={`Remove: ${about}`} onClick={event => { keepFocus(event.currentTarget); press(() => remove(session.id, item, box))() }}>Remove</Button>}
        </>}
      </div>
    </li>
  )
}

export function useLine(session: Chat): readonly Shown[] {
  const texts = useStore(s => s.waitingTexts)
  const taken = useStore(s => s.takenBack)
  const replies = usePendingReplies(session)
  return useMemo(() => {
    const stored = lineOf(session, { ...(texts && { waitingTexts: texts }), ...(taken && { takenBack: taken }) })
    const there = new Set(stored.map(({ requestId }) => requestId))
    return [...stored, ...replies.filter(({ reason, requestId }) => reason === 'sending' && !there.has(requestId)).map(({ requestId, at }): Shown => ({ id: requestId, requestId, at, state: 'waiting', isSending: true }))]
  }, [session, texts, taken, replies])
}

export function WaitingLine({ session, line, box = null }: { session: Chat; line: readonly Shown[]; box?: Box }) {
  const isOwn = useStore(s => isOwnChat(session, s))
  if (!line.length) return null
  if (!isOwn) return <p className="ses-note">{othersLine(line.length)}</p>
  return <ol className="ses-line" aria-label="Messages that wait">{line.map(item => <Row key={item.requestId} session={session} item={item} line={line} box={box} />)}</ol>
}
