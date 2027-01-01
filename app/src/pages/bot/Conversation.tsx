import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ClipboardEvent, type DragEvent } from 'react'
import type { BotAnswering, BotEntry, Need } from '../../../../shared/index.ts'
import { ActionMenu, Button, Divider, Icon, Inline, SettingsCard, Spinner, Stack, Text, copyWithToast, toast } from '../../design-system/index.ts'
import { openFilePreview } from '../../lib/files/FileView.tsx'
import { saveDraft } from '../../lib/drafts.ts'
import { newRequestId } from '../../lib/remote/index.ts'
import { navigate } from '../../lib/router.ts'
import { getState, useStore } from '../../lib/store.ts'
import { putBackFiles, useKeptUploads } from '../../lib/uploads/keptUploads.ts'
import { Markdown } from '../assist/kit/Markdown.tsx'
import { AttachedFiles, PromptBubble, Shimmer } from '../assist/kit/bubbles.tsx'
import { LatestPill, useFollow } from '../assist/kit/follow.tsx'
import type { Conversation as Loaded, ConversationStore, Source } from './conversation.ts'
import { Left, deleteMessage } from './Left.tsx'
import { createOutbox, type Outbox, type Unsent } from './outbox.ts'
import { removeDay, removeMessage } from './removing.tsx'
import { mayConnect, phoneIn } from './welcome.ts'
import { WorkHead } from './Work.tsx'
import { workFor, type Work } from './work.ts'
import { channelName, dayOf, heldWhy, noticeWhy, recapOf, sameDay, timeOf } from './words.ts'
import { Write } from './Write.tsx'

const PAUSE_MS = 60 * 60_000
const NEAR_END = 400
const AGAIN_FOR_MS = 7 * 24 * 60 * 60_000

type Attachment = string | { name: string; fileId?: string }
type Mail = { subject?: string | null; from?: { address: string; name: string | null }; to?: string | null; files?: Attachment[] }
type Choice = { id: string; label: string }
type Give = (entry: BotEntry, choice: Choice) => void
type Press = () => Promise<string | null>

const canPress = ({ kind, reason, expiresAt, answer }: BotEntry): boolean =>
  kind === 'question' && (reason === 'step' || reason === 'still_wanted') && answer === null && expiresAt !== null && Date.parse(expiresAt) > Date.now()

const filesOf = ({ content, id }: BotEntry) => ((content as { files?: Attachment[] }).files ?? []).map(file => {
  if (typeof file === 'string') return file
  const { name, fileId } = file
  return fileId ? { name, open: () => openFilePreview({ name, fileId, entry: id }) } : name
})

const Said = ({ text }: { text: string }) => <div className="as-prose"><Markdown text={text} breaks links={false} /></div>

function MailCard({ entry, work }: { entry: BotEntry; work: Work | null }) {
  const { subject, from, to } = entry.content as Mail
  const who = from ? `From ${from.name || from.address}` : to ? `Sent to ${to}` : null
  return (
    <SettingsCard flush className="bot-card">
      {work && <WorkHead work={work} />}
      <Stack className="bot-content" gap={0}>
        <Inline gap={2} className="bot-subject"><span className="bot-mark"><Icon name="mail" /></span><Text weight="medium" tone="heading">{subject || 'No subject'}</Text></Inline>
        {who && <Text tone="muted" className="bot-address">{who}</Text>}
        <div className="bot-address"><AttachedFiles files={filesOf(entry)} /></div>
      </Stack>
    </SettingsCard>
  )
}

function Answers({ entry, give }: { entry: BotEntry; give: Give | null }) {
  const choices = (entry.content['answers'] ?? []) as Choice[]
  const given = entry.answer !== null && choices.find(choice => choice.id === entry.answer)
  if (given) return <Text tone="muted">You answered: {given.label}</Text>
  if (!give || !canPress(entry)) return null
  return <Inline wrap gap={2}>{choices.map((choice, i) => <Button key={choice.id} size="sm" {...(i === 0 && { variant: 'primary' as const })} onClick={() => give(entry, choice)}>{choice.label}</Button>)}</Inline>
}

const actOf = ({ kind, author, content, at }: BotEntry): { act: 'again' | 'undo'; label: string } | null => {
  if (kind === 'notice' && content['retry'] && Date.now() - Date.parse(at) < AGAIN_FOR_MS) return { act: 'again', label: 'Try again' }
  return kind === 'message' && author === 'legan' && content['undo'] ? { act: 'undo', label: 'Not this' } : null
}

function Act({ label, press }: { label: string | null; press: Press }) {
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState('')
  const line = useRef<HTMLParagraphElement>(null)
  useLayoutEffect(() => {
    const at = document.activeElement
    if (said && (at === document.body || line.current?.parentElement?.contains(at))) line.current?.focus({ preventScroll: true })
  }, [said])
  if (!label && !said) return null
  const start = async () => {
    if (busy) return
    setBusy(true)
    setSaid('')
    const answer = await press()
    setBusy(false)
    if (answer !== null) setSaid(answer)
  }
  return (
    <Inline wrap gap={2} className="bot-act">
      {label && <Button size="sm" aria-disabled={busy || undefined} onClick={() => void start()}>{label}</Button>}
      <p ref={line} role="status" tabIndex={-1} className="bot-said">{said}</p>
    </Inline>
  )
}

function Body({ entry, work, give, press }: { entry: BotEntry; work: Work | null; give: Give | null; press: Press }) {
  const files = filesOf(entry)
  if (entry.subkind === 'deleted') return <SettingsCard flush className="bot-card">{work && <WorkHead work={work} />}<div className="bot-content"><Text tone="muted">Deleted message</Text></div></SettingsCard>
  if (entry.kind === 'card') return entry.subkind === 'mail' ? <MailCard entry={entry} work={work} /> : work && <SettingsCard flush className="bot-card"><WorkHead work={work} /></SettingsCard>
  if (entry.author === 'person') return (
    <>
      <PromptBubble text={entry.text ?? (files.length ? '' : 'This message can’t be shown here.')} files={files} />
      {work && <SettingsCard flush className="bot-card"><WorkHead work={work} /></SettingsCard>}
    </>
  )
  const said = <><Said text={entry.text ?? ''} /><AttachedFiles files={files} /><Answers entry={entry} give={give} /><Act label={actOf(entry)?.label ?? null} press={press} /></>
  return work ? <SettingsCard flush className="bot-card"><WorkHead work={work} /><Stack className="bot-content" gap={3}>{said}</Stack></SettingsCard> : said
}

function Message({ entry, work, give, press, latest, found, shown, show, remove, less, settings }: { entry: BotEntry; work: Work | null; give: Give | null; press: Press; latest: boolean; found: boolean; shown: boolean; show: () => void; remove: () => void; less: () => void; settings: () => void }) {
  const tapped = useRef(false)
  const mine = entry.author === 'person' && entry.kind === 'message'
  const why = [heldWhy(entry), entry.kind === 'notice' && noticeWhy(entry)].filter(Boolean).join(' ')
  const time = timeOf(entry.at)
  const from = channelName(entry.channel)
  return (
    <article className={`as-msg ${mine ? 'user' : 'agent'}`} aria-label={entry.author === 'person' ? 'You' : 'Legan'} data-entry={entry.id} data-found={found || undefined} tabIndex={found ? -1 : undefined} data-shown={latest || found || shown || undefined}
      onPointerDown={event => { tapped.current = event.pointerType === 'touch' }}
      onClick={event => { if (tapped.current && !(event.target as Element).closest('button, a')) show() }}>
      <Body entry={entry} work={work} give={give} press={press} />
      {why && <div className="bot-notice"><Icon name="bell" size={12} /><Text tone="muted" size="xs">{why}</Text></div>}
      <div className="bot-meta">
        <Text size="xs" tone="muted" tabular>{from ? `${from}, ${time}` : time}</Text>
        <ActionMenu label={`Message actions, ${time}`} align={mine ? 'end' : 'start'} items={[
          ...(entry.text ? [{ id: 'copy', label: 'Copy message', icon: 'copy', onSelect: () => copyWithToast(entry.text ?? '', 'Message copied') }] : []),
          ...(entry.kind === 'notice' ? [
            ...(noticeWhy(entry) && !entry.content['less'] ? [{ id: 'less', label: 'Less of this', icon: 'bell', onSelect: less }] : []),
            { id: 'settings', label: 'Bot settings', icon: 'gear', onSelect: settings },
          ] : []),
          { id: 'delete', label: 'Delete message', icon: 'trash', danger: true, onSelect: remove },
        ]} />
      </div>
    </article>
  )
}

function Waiting({ message, outbox, edit }: { message: Unsent; outbox: Outbox; edit: () => void }) {
  const { id, text, files, state, why, at } = message
  return (
    <article className="as-msg user" aria-label="You" data-shown>
      <PromptBubble text={text} files={files.map(file => file.name)} />
      {state === 'unsent' ? (
        <Inline wrap gap={2} className="bot-unsent">
          <Text size="sm" tone="error" role="alert">{why ? `Not sent. ${why}` : 'Not sent'}</Text>
          {why ? <Button size="sm" aria-label="Edit this message" onClick={edit}>Edit</Button> : <Button size="sm" aria-label="Send this message" onClick={() => outbox.again(message)}>Send</Button>}
          <Button size="sm" aria-label="Delete this message" onClick={() => deleteMessage(outbox, id)}>Delete</Button>
        </Inline>
      ) : <div className="bot-meta"><Text size="xs" tone="muted" tabular role={state === 'late' ? 'status' : undefined}>{state === 'late' ? 'Not sent yet. Trying again…' : timeOf(at)}</Text></div>}
    </article>
  )
}

function Answering({ run, source }: { run: string | null; source: Source }) {
  const [text, setText] = useState('')
  useEffect(() => (run ? source.write(run, setText) : undefined), [run, source])
  return <article className="as-msg agent" aria-label="Legan">{text && <Said text={text} />}<Shimmer className="shimmer-text">Writing…</Shimmer></article>
}

function Break({ entry, before, needs, now, remove }: { entry: Pick<BotEntry, 'at'>; before: BotEntry | undefined; needs: readonly Need[] | null; now: Date; remove?: () => void }) {
  if (before && sameDay(before.at, entry.at)) return Date.parse(entry.at) - Date.parse(before.at) >= PAUSE_MS && <div className="as-stamp">{timeOf(entry.at)}</div>
  const day = dayOf(entry.at, now)
  const recap = before && needs && day === 'Today' ? recapOf(before.at, needs, now) : null
  return <>{remove ? <div className="bot-day"><Divider tone="rule" label={day} /><ActionMenu label={`Day actions, ${day}`} items={[{ id: 'delete', label: 'Delete this day…', icon: 'trash', danger: true, onSelect: remove }]} /></div> : <Divider tone="rule" label={day} />}{recap && <div className="as-stamp">{recap}</div>}</>
}

function Welcome() {
  const phone = useStore(s => phoneIn({ connected: s.channels.telegram.status === 'connected', mayConnect: mayConnect(s) }))
  return (
    <article className="as-msg agent" aria-label="Legan">
      <Said text={'Hi, I’m Legan. Ask me a question, or give me work to do. I do the work on your computer and tell you when I need you.\n\nI read what you send me here. I also read your issues, projects and documents.'} />
      {phone === 'invite' && <Said text="Would you like to talk to me on your phone too? Connect Telegram, and this conversation continues there." />}
      {phone && <Inline wrap className="bot-welcome">
        {phone === 'connected' ? <Text><Icon name="check" /> Telegram connected</Text> : <Button icon="telegram" onClick={() => navigate('/bot/telegram')}>Connect Telegram</Button>}
      </Inline>}
    </article>
  )
}

export function Conversation({ loaded: { entries, more, older, after, newer, found, state }, store, source, needs, now, settings }: { loaded: Loaded; store: ConversationStore; source: Source; needs: readonly Need[] | null; now: Date; settings: () => void }) {
  const [shown, setShown] = useState<string | null>(null)
  const issues = useStore(s => s.issues)
  const sessions = useStore(s => s.agentSessions)
  const cardFor = useMemo(() => workFor(entries, issues, sessions), [entries, issues, sessions])
  const isLive = after === null
  const follow = useFollow([isLive && entries.at(-1)?.id], isLive)
  const pane = useRef<HTMLElement | null>(null)
  const { keepPlace, letGo } = follow
  const loadOlder = () => void store.loadOlder(keepPlace)
  useEffect(() => {
    if (more && older === 'idle' && pane.current && pane.current.scrollHeight <= pane.current.clientHeight) loadOlder()
  })
  useLayoutEffect(() => {
    if (!found) return
    const node = pane.current?.querySelector<HTMLElement>('[data-found]')
    letGo()
    node?.scrollIntoView({ block: 'center' })
    node?.focus({ preventScroll: true })
  }, [found, letGo])
  const on = state?.on ?? false
  const last = entries.at(-1)
  const outbox = useMemo(() => createOutbox({ send: source.send, newId: () => `msg-${newRequestId()}`, onRepeat: () => void store.refresh() }), [source, store])
  const unsent = useSyncExternalStore(outbox.subscribe, outbox.get)
  const here = useMemo(() => new Set(entries.map(entry => entry.content['sent'])), [entries])
  const waiting = on && isLive ? unsent.filter(message => !here.has(message.id)) : []
  const newest = waiting.at(-1)?.id
  const { toEnd } = follow
  useEffect(() => (on ? outbox.start() : undefined), [on, outbox])
  useEffect(() => outbox.arrived(here), [here, unsent, outbox])
  useLayoutEffect(() => { if (newest) toEnd() }, [newest, toEnd])
  const uploads = useKeptUploads('bot')
  const seen = useRef(last?.id ?? null)
  if (isLive) seen.current = last?.id ?? null
  const latest = async () => {
    await store.latest()
    if (store.get().after === null) toEnd()
    else toast('Couldn’t load the latest messages', { tone: 'error' })
  }
  const send: Outbox['send'] = (...message) => {
    outbox.send(...message)
    if (!isLive) void latest()
  }
  const [over, setOver] = useState(false)
  const take = (event: { preventDefault(): void }, data: DataTransfer) => {
    if (!data.files.length) return
    event.preventDefault()
    uploads.add([...data.files])
  }
  const drops = on && {
    'data-over': over || undefined,
    onPaste: (event: ClipboardEvent) => take(event, event.clipboardData),
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      setOver(true)
    },
    onDragLeave: (event: DragEvent) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false) },
    onDrop: (event: DragEvent) => {
      setOver(false)
      take(event, event.dataTransfer)
    },
  }
  const answering: BotAnswering | null = isLive && state?.answering && (state.answering.run || (!state.until && last?.author === 'person')) ? state.answering : null
  const stop = () => {
    if (answering) source.stop(answering.turn).catch(() => toast('Couldn’t stop the answer', { tone: 'error' }))
  }
  const remove = async (entry: BotEntry) => { if (await removeMessage(entry, source, store)) pane.current?.focus({ preventScroll: true }) }
  const give: Give = (entry, choice) => {
    send(choice.label, [], seen.current, { to: entry.id, is: choice.id })
    pane.current?.focus({ preventScroll: true })
  }
  const press = async (entry: BotEntry): Promise<string | null> => {
    const found = actOf(entry)
    if (!found) return null
    try {
      const { said } = await source[found.act](entry.id)
      void store.refresh()
      return said
    } catch (error) {
      const deleted = (error as { code?: string } | null)?.code === 'message_deleted'
      if (deleted) void store.refresh()
      toast(deleted ? 'This message is deleted' : found.act === 'again' ? 'Couldn’t start it again' : 'Couldn’t stop the work', { tone: 'error' })
      return null
    }
  }
  const edit = ({ id, text, files }: Unsent) => {
    const typed = getState().composerDrafts['bot']
    saveDraft('bot', [text, typed].filter(Boolean).join('\n\n'))
    putBackFiles('bot', files)
    outbox.remove(id)
    pane.current?.parentElement?.querySelector('textarea')?.focus({ preventScroll: true })
  }
  const [opened] = useState(() => entries.at(-1)?.seq ?? 0)
  return (
    <div className="bot-talk" {...drops}>
      <p className="sr-only" role="status">{isLive && last && last.seq > opened && last.author === 'legan' && last.text ? `Legan: ${last.text}` : ''}</p>
      <section className="bot-scroll" aria-label={on ? 'Conversation' : 'Notices'} tabIndex={0}
        ref={node => { pane.current = node; follow.ref(node) }}
        onScroll={({ currentTarget: { scrollTop, scrollHeight, clientHeight } }) => {
          if (more && older === 'idle' && scrollTop < NEAR_END) loadOlder()
          if (!isLive && newer === 'idle' && scrollHeight - clientHeight - scrollTop < NEAR_END) void store.loadNewer()
        }}>
        <div className="as-thread bot-column">
          {more && <div className="bot-older">
            {older === 'loading' && <Spinner label="Loading earlier messages" />}
            {older === 'failed' && <><Text tone="muted">Couldn’t load earlier messages.</Text><Button size="sm" onClick={loadOlder}>Try again</Button></>}
          </div>}
          {!entries.length && !waiting.length && (on ? <Welcome /> : <Text tone="muted" role="status">No messages yet.</Text>)}
          {entries.map((entry, i) => (
            <Fragment key={entry.id}>
              {(i > 0 || !more) && <Break entry={entry} before={entries[i - 1]} needs={needs} now={now} remove={() => void removeDay(entry.at, source, store, now)} />}
              <Message entry={entry} work={cardFor(entry)}
                give={on && !waiting.some(message => message.answer?.to === entry.id) ? give : null} press={() => press(entry)}
                latest={isLive && i === entries.length - 1 && !waiting.length && !answering} found={found?.id === entry.id} shown={shown === entry.id} show={() => setShown(shown === entry.id ? null : entry.id)} remove={() => void remove(entry)} settings={settings}
                less={() => { source.less(entry.id).then(store.refresh, () => toast('Couldn’t change these notices', { tone: 'error' })) }} />
            </Fragment>
          ))}
          {waiting.map((message, i) => (
            <Fragment key={message.id}>
              {i === 0 && <Break entry={message} before={last} needs={needs} now={now} />}
              <Waiting message={message} outbox={outbox} edit={() => edit(message)} />
            </Fragment>
          ))}
          {!isLive && <div className="bot-older">
            {newer === 'loading' && <Spinner label="Loading later messages" />}
            {newer === 'failed' && <><Text tone="muted">Couldn’t load later messages.</Text><Button size="sm" onClick={() => void store.loadNewer()}>Try again</Button></>}
          </div>}
          {!on && isLive && <Left outbox={outbox} uploads={uploads} here={here} />}
          {answering && <Answering key={answering.run ?? answering.turn} run={answering.run} source={source} />}
        </div>
      </section>
      <footer className="bot-column bot-foot">
        <LatestPill follow={isLive ? follow : { away: true, fresh: false, toEnd: () => void latest() }} />
        {!on && <Inline role="status" gap={2} className="bot-offline"><Text>The conversation is off for this account. Notices still arrive here.</Text></Inline>}
        {state?.until && <Inline role="status" gap={2} className="bot-offline"><Icon name="server" /><Text>I’ll answer when {state.until}.</Text></Inline>}
        {on && <Write send={send} uploads={uploads} seen={seen.current} stop={answering && stop} />}
      </footer>
    </div>
  )
}
