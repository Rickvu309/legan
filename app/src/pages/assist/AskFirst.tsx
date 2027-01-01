import { useId, useRef, useState, type ReactNode } from 'react'
import type { AgentSession, SubagentsWish } from '../../../../shared/index.ts'
import { Button, toast } from '../../design-system/index.ts'
import { AGENT_NAME } from '../../lib/agent/agentSession.ts'
import { hrefTo } from '../../lib/router.ts'
import { alsoLine, buttonsOf, foldedText, openWishes, wantsLine } from './askFirst.ts'
import { goesLine, mayBeSent } from './filesAlong.ts'
import { FilesAlong } from './FilesAlong.tsx'
import { FoldedText } from './FoldedText.tsx'
import { useKeepFocus } from './keepFocus.ts'
import { readAgain, subagentCalls, useSubagentsRead } from './subagentsRead.ts'
import { useChatName } from './WrittenBy.tsx'
import './askFirst.css'

const NOT_ANSWERED = 'Legan couldn’t save your answer. Try again.'
const MOVED_MS = 500

function KeepsFocus({ children }: { children: ReactNode }) {
  const place = useRef<HTMLSpanElement>(null)
  useKeepFocus(place)
  return <span ref={place} className="ses-wish-yes">{children}</span>
}

function Wish({ session, wish, onAnswered, isMoving }: { session: string; wish: SubagentsWish; onAnswered: (id: string) => void; isMoving: () => boolean }) {
  const [asked, setAsked] = useState<'yes' | 'no' | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const place = useRef<HTMLElement>(null)
  useKeepFocus(place)
  const title = useId()
  const name = useChatName(wish.chat)
  const chat = name === null ? 'another chat' : `“${name}”`
  const { yes, no, done } = buttonsOf(wish)
  const press = async (which: 'yes' | 'no') => {
    if (asked || isMoving()) return
    setAsked(which)
    setRefused(null)
    try {
      const { state, refused: why } = await subagentCalls.answer(session, wish.id, which, ...(which === 'yes' && wish.shows ? [wish.shows] : []))
      if (state === 'open') {
        if (wish.shows) await readAgain(session).catch(() => {})
        setRefused(why?.text ?? NOT_ANSWERED)
      }
      else {
        if (why) toast(why.text)
        else if (state === 'sent') toast(done)
        onAnswered(wish.id)
      }
    } catch {
      setRefused(NOT_ANSWERED)
    }
    setAsked(null)
  }
  const waits = asked ? 'Saving your answer…' : undefined
  return (
    <section ref={place} className="ses-wish" aria-labelledby={title}>
      <h2 className="ses-wish-title" id={title}>{wantsLine(wish)} {name === null ? chat : <a href={hrefTo('/work/' + wish.chat)}>{chat}</a>}</h2>
      {!!wish.text && <>
        <p className="ses-why">{AGENT_NAME[wish.agent]} wrote this in this chat:</p>
        <FoldedText text={wish.text} start={foldedText(wish)} />
      </>}
      <FilesAlong files={wish.files} line={goesLine} />
      {wish.outside && <p className="ses-note"><strong>This chat holds text from someone else.</strong> {wish.kind === 'read' ? 'Allow it only if you want this.' : 'Read the message before you send it.'}</p>}
      <p className="ses-note">{alsoLine(wish)}</p>
      <div className="ses-wish-actions">
        {mayBeSent(wish) && <KeepsFocus><Button size="sm" variant="primary" aria-label={`${yes}: ${wantsLine(wish)} ${chat}`} disabledReason={waits} onClick={() => void press('yes')}>{yes}</Button></KeepsFocus>}
        <Button size="sm" aria-label={`${no}: ${wantsLine(wish)} ${chat}`} disabledReason={waits} onClick={() => void press('no')}>{no}</Button>
      </div>
      <p className="ses-wish-refused" role="status">{refused}</p>
    </section>
  )
}

export function AskFirst({ session }: { session: Pick<AgentSession, 'id' | 'runs' | 'activities' | 'wishes'> & { mine?: unknown } }) {
  const read = useSubagentsRead(session.id)
  const [answered, setAnswered] = useState<readonly string[]>([])
  const moved = useRef(-Infinity)
  const open = openWishes(session, read).filter(({ id }) => !answered.includes(id))
  return open.map(wish => (
    <Wish key={wish.id} session={session.id} wish={wish} isMoving={() => performance.now() - moved.current < MOVED_MS} onAnswered={id => {
      moved.current = performance.now()
      setAnswered(all => [...all, id])
    }} />
  ))
}
