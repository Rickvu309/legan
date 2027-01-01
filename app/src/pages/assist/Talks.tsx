import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { AgentSession, SubagentsPoint, SubagentsTalk, SubagentsTalkMessage, SubagentsTalkText } from '../../../../shared/index.ts'
import { Button, WorkSessionMark } from '../../design-system/index.ts'
import { AGENT_NAME, isLive, latestRun } from '../../lib/agent/agentSession.ts'
import { hrefTo } from '../../lib/router.ts'
import { useStore } from '../../lib/store.ts'
import { seesSubagents } from './seesSubagents.ts'
import { startOf } from './askFirst.ts'
import { OUTSIDE, lineFor } from './filesAlong.ts'
import { FilesAlong } from './FilesAlong.tsx'
import { FoldedText, VisibleText } from './FoldedText.tsx'
import { usePendingReplies } from './replies.ts'
import { StopButton } from './SubagentsBlock.tsx'
import { stopTalk, subagentCalls, useSubagentsRead } from './subagentsRead.ts'
import { GONE, datedBy, earlierIn, earlierLine, inView, isThisChat, readAsFar, stillTrue, talkFacts, talkMark, talkSigns, talksOf, withEarlier, withNext, type EarlierLoaded } from './talks.ts'
import { stampOf } from './time.ts'
import { useChatName } from './WrittenBy.tsx'
import './talks.css'

type Loaded = Pick<SubagentsTalkText, 'messages' | 'before' | 'open'>

const Facts = ({ facts }: { facts: readonly (string | false | null)[] }) => <span className="ses-sub-facts">{facts.map((fact, i) => fact && <Fragment key={i}><span>{fact}</span> </Fragment>)}</span>

const Points = ({ points }: { points: readonly SubagentsPoint[] }) => (
  <ol className="ses-talk-points">{points.map(({ number, text }) => <li key={number} value={number} dir="auto"><VisibleText text={text} /></li>)}</ol>
)

const Said = ({ message: { text, missing, files, filesState } }: { message: SubagentsTalkMessage }) => text === null ? <p className="ses-why">{GONE[missing ?? 'closed']}</p> : <>
  {text && <FoldedText text={text} start={startOf(text)} />}
  <FilesAlong files={files} line={lineFor(filesState)} />
</>

function Ended({ end }: { end: NonNullable<SubagentsTalkMessage['end']> }) {
  if (end.state === 'open') return end.points.length ? <><p className="ses-why">Points still open:</p><Points points={end.points} /></> : <p className="ses-why">Not agreed yet</p>
  if (end.state === 'agreed') return <p className="ses-why">Agreed</p>
  if (end.state === 'stopped') return <p className="ses-why">Stopped</p>
  return end.state === 'failed' ? <p className="ses-why">{end.why ? <VisibleText text={end.why} /> : 'Failed'}</p> : null
}

function Message({ talk, message, name }: { talk: SubagentsTalk; message: SubagentsTalkMessage; name: string }) {
  return (
    <li className="ses-talk-message">
      <p className="ses-talk-by"><Facts facts={[message.round !== null && `Round ${message.round}`, isThisChat(talk, message) ? 'This chat' : name, AGENT_NAME[message.agent], stampOf(message.at), message.outside && OUTSIDE]} /></p>
      <Said message={message} />
      {message.end && <Ended end={message.missing ? { ...message.end, points: [] } : message.end} />}
    </li>
  )
}

function StillOpen({ talk, open: { points, answer, reply }, name, needsYou }: { talk: SubagentsTalk; open: NonNullable<Loaded['open']>; name: string; needsYou: boolean }) {
  const by = (message: SubagentsTalkMessage) => <p className="ses-talk-by"><Facts facts={[AGENT_NAME[message.agent], stampOf(message.at), message.outside && OUTSIDE]} /></p>
  const isHere = isThisChat(talk, reply)
  return (
    <>
      <h3 className="ses-label">What is still open</h3>
      {by(answer)}
      {points.length && !answer.missing ? <Points points={points} /> : <Said message={answer} />}
      {needsYou && <p className="ses-note">Write below what this chat should do.</p>}
      <h3 className="ses-label">{isHere ? 'What this chat says' : `What “${name}” says`}</h3>
      {by(reply)}
      <Said message={reply} />
    </>
  )
}

function OpenTalk({ talk, name, needsYou, rev, keepsPlace }: { talk: SubagentsTalk; name: string; needsYou: boolean; rev: string; keepsPlace: () => void }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [failed, setFailed] = useState<'newest' | 'earlier' | 'gone' | null>(null)
  const [isLoading, setLoading] = useState(false)
  const [again, setAgain] = useState(0)
  const all = useRef<HTMLHeadingElement>(null)
  const reads = useRef(0)
  const oldest = useRef<string | null>(null)
  const { id } = talk
  useLayoutEffect(() => { if (loaded) keepsPlace() }, [loaded, keepsPlace])
  useEffect(() => { oldest.current = loaded?.messages[0]?.id ?? null }, [loaded])
  useEffect(() => {
    let isCurrent = true
    reads.current += 1
    readAsFar(before => subagentCalls.talk(id, before), oldest.current).then(all => {
      if (!isCurrent) return
      setLoaded(all)
      setFailed(null)
    }, (error: { status?: number } | null) => {
      if (!isCurrent) return
      const isGone = error?.status === 404
      if (isGone) setLoaded(null)
      setFailed(isGone ? 'gone' : 'newest')
    })
    return () => { isCurrent = false }
  }, [id, rev, again, keepsPlace])
  const earlier = async (before: string) => {
    if (isLoading) return
    setLoading(true)
    const during = reads.current
    try {
      const page = await subagentCalls.talk(id, before)
      if (during !== reads.current) {
        setLoading(false)
        return
      }
      if (page.before === null) all.current?.focus({ preventScroll: true })
      setLoaded(now => now && withEarlier(now, page))
      setFailed(null)
    } catch {
      setFailed('earlier')
    }
    setLoading(false)
  }
  const isTold = loaded?.open && (talk.state === 'undecided' || talk.state === 'left')
  return (
    <>
      {isTold && <StillOpen talk={talk} open={loaded.open!} name={name} needsYou={needsYou} />}
      {loaded && <>
        <div className="ses-subs-head">
          <h3 ref={all} className="ses-label" tabIndex={-1}>All messages</h3>
          {loaded.before !== null && <Button size="sm" variant="ghost" disabledReason={isLoading ? 'Loading…' : undefined} onClick={() => void earlier(loaded.before!)}>Show earlier messages</Button>}
        </div>
        <ol className="ses-talk-messages">{loaded.messages.map(message => <Message key={message.id} talk={talk} message={message} name={name} />)}</ol>
      </>}
      <p className={failed ? 'ses-note' : 'ses-why'} role="status">{failed === 'gone' ? 'This talk is no longer there.' : failed ? 'Legan couldn’t load the messages.' : loaded ? '' : 'Loading the talk…'}</p>
      {failed === 'newest' && <div><Button size="sm" onClick={() => setAgain(n => n + 1)}>Try again</Button></div>}
      {talk.asks === 'other' && talk.chat && <p className="ses-note"><a className="ses-talk-link" href={hrefTo('/work/' + talk.chat)}>Write in “{name}”</a></p>}
    </>
  )
}

function Talk({ session, talk, needsYou, rev, isOpen, onToggle, keepsPlace }: { session: string; talk: SubagentsTalk; needsYou: boolean; rev: string; isOpen: boolean; onToggle: () => void; keepsPlace: () => void }) {
  const id = useId()
  const found = useChatName(talk.chat ?? undefined)
  const name = found ?? (talk.chat ? 'Another chat' : 'A deleted chat')
  const { status, done } = talkMark(talk, needsYou)
  return (
    <li className="ses-talk">
      <div className="ses-sub">
        <span className="ses-sub-mark"><WorkSessionMark status={status} done={done} icon="server" /></span>
        <span className="ses-sub-text">
          {talk.chat ? <a className="ses-sub-name" href={hrefTo('/work/' + talk.chat)}>{name}</a> : <span className="ses-sub-name">{name}</span>}
          <Facts facts={talkFacts(talk, AGENT_NAME[talk.agent], needsYou)} />
        </span>
        <span className="ses-talk-actions">
          <Button size="sm" variant="ghost" aria-expanded={isOpen} aria-controls={isOpen ? id : undefined} aria-label={`${isOpen ? 'Hide' : 'Show'} talk with “${name}”`} onClick={onToggle}>{isOpen ? 'Hide talk' : 'Show talk'}</Button>
          {talk.mayStop && <StopButton label="Stop" name={`Stop the talk with “${name}”`} of={`${talk.at} ${talk.state} ${talk.round}`} stop={() => stopTalk(session, talk.id)} />}
        </span>
      </div>
      {isOpen && <div id={id} className="ses-talk-text"><OpenTalk talk={talk} name={name} needsYou={needsYou} rev={rev} keepsPlace={keepsPlace} /></div>}
    </li>
  )
}

type RowOf = (talk: SubagentsTalk) => ReactNode

function EarlierTalks({ session, signs, count, shown, rowOf, keepsPlace }: { session: string; signs: string; count: number; shown: readonly SubagentsTalk[]; rowOf: RowOf; keepsPlace: () => void }) {
  const [isOpen, setOpen] = useState(false)
  const [loaded, setLoaded] = useState<EarlierLoaded | null>(null)
  const [isLoading, setLoading] = useState(false)
  const [hasFailed, setFailed] = useState(false)
  const id = useId()
  useLayoutEffect(() => { if (loaded) keepsPlace() }, [loaded, keepsPlace])
  const load = async (before: string | null) => {
    if (isLoading) return
    setLoading(true)
    setFailed(false)
    try {
      const next = datedBy(await subagentCalls.earlier(session, before), signs)
      setLoaded(now => withNext(before === null ? null : now, next))
    } catch {
      setFailed(true)
    }
    setLoading(false)
  }
  const press = () => {
    setOpen(!isOpen)
    if (!isOpen) void load(null)
  }
  const rows = loaded?.talks.filter(talk => !shown.some(one => one.id === talk.id)) ?? []
  const next = hasFailed ? 'Try again' : loaded?.before ? 'Show more' : null
  return (
    <>
      <div><Button size="sm" variant="ghost" aria-expanded={isOpen} aria-controls={isOpen ? id : undefined} onClick={press}>{isOpen ? 'Hide earlier talks' : earlierLine(count)}</Button></div>
      {isOpen && (
        <div id={id} className="ses-talks-earlier">
          {rows.length > 0 && <ul className="ses-subs-list">{rows.map(talk => rowOf(stillTrue(talk, signs)))}</ul>}
          <p className={hasFailed ? 'ses-note' : 'ses-why'} role="status">{hasFailed ? 'Legan couldn’t load the earlier talks.' : loaded ? '' : 'Loading the talks…'}</p>
          {next && <div><Button size="sm" variant="ghost" disabledReason={isLoading ? 'Loading…' : undefined} onClick={() => void load(loaded?.before ?? null)}>{next}</Button></div>}
        </div>
      )}
    </>
  )
}

export function Talks({ session, keepsPlace }: { session: Pick<AgentSession, 'id' | 'runs' | 'activities' | 'talks'> & { mine?: unknown }; keepsPlace: () => void }) {
  const read = useSubagentsRead(session.id)
  const sees = useStore(() => seesSubagents(session))
  const [open, setOpen] = useState<readonly string[]>([])
  const seen = useRef(new Map<string, SubagentsTalk>())
  const isWritten = usePendingReplies(session).length > 0 || isLive(latestRun(session))
  if (!sees) return null
  const signs = talkSigns(session)
  const talks = talksOf(read)
  const shown = inView(talks, seen.current)
  const earlier = earlierIn(read) - (shown.length - talks.length)
  if (!shown.length && earlier <= 0) return null
  const rowOf: RowOf = talk => (
    <Talk key={talk.id} keepsPlace={keepsPlace} session={session.id} talk={talk} needsYou={talk.needsYou && talk.asks === 'this' && !isWritten} rev={`${signs} ${talk.at} ${talk.state}`}
      isOpen={open.includes(talk.id)} onToggle={() => setOpen(ids => (ids.includes(talk.id) ? ids.filter(id => id !== talk.id) : [...ids, talk.id]))} />
  )
  return (
    <section className="ses-subs" aria-label="Talks with other chats" onClickCapture={keepsPlace}>
      <div className="ses-subs-head"><h2 className="ses-label">Talks with other chats</h2></div>
      {shown.length > 0 && <ul className="ses-subs-list">{shown.map(rowOf)}</ul>}
      {earlier > 0 && <EarlierTalks session={session.id} signs={signs} count={earlier} shown={shown} rowOf={rowOf} keepsPlace={keepsPlace} />}
    </section>
  )
}
