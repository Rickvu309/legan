import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { BotClosedFact, BotFact, BotFacts } from '../../../../shared/index.ts'
import { Button, Collapse, IconButton, Inline, SettingsCard, SettingsRow, SettingsSection, Stack, Text, Textarea, Toggle, toast } from '../../design-system/index.ts'
import type { Source } from './conversation.ts'
import { afterLoading, forgetText, keepText, textOf, type KeptKey } from './keptFacts.ts'
import { remembered, withEdits, type Edit, type Remembered } from './remembered.ts'
import { removeFact } from './removing.tsx'
import { dayOf, settingNotSaved, sinceDay, whyOf } from './words.ts'

const FIRST = 5

type Corrected = (fact: BotFact, closed: BotClosedFact) => void

function whyNot(error: unknown): { code: string; text: string } {
  const { status = 0, code = '' } = (error ?? {}) as { status?: number; code?: string }
  if (code === 'invalid_request') return { code, text: 'I can remember up to 500 characters at once. Make this shorter.' }
  const why = whyOf(error)
  return { code, text: status >= 400 && status < 500 ? why : `Couldn’t save this. ${why}` }
}

function Correct({ one, fact, isBack, source, corrected, reload, close }: { one: Remembered; fact: BotFact; isBack: boolean; source: Source; corrected: Corrected; reload: () => void; close: () => void }) {
  const [kept] = useState(() => textOf(one))
  const [text, setText] = useState(kept.text)
  const [failed, setFailed] = useState<{ on: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const sent = useRef({ id: '', text: '', on: '' })
  const field = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    if (isBack) return
    field.current?.focus()
    field.current?.setSelectionRange(field.current.value.length, field.current.value.length)
  }, [isBack])
  const cancel = () => {
    forgetText(kept.key)
    close()
  }
  const empty = !text.trim()
  const save = async () => {
    if (busy || empty) return
    if (text.trim() === fact.text) return cancel()
    if (sent.current.text !== text || sent.current.on !== fact.id) sent.current = { id: crypto.randomUUID(), text, on: fact.id }
    setBusy(true)
    setFailed(null)
    try {
      const { fact: now, closed } = await source.correctFact(fact.id, { id: sent.current.id, text })
      forgetText(kept.key, text)
      corrected(now, closed)
      close()
    } catch (error) {
      const why = whyNot(error)
      setFailed({ on: fact.id, text: why.text })
      setBusy(false)
      if (why.code === 'already_corrected') reload()
    }
  }
  return (
    <Stack className="bot-fact-edit" gap={2}>
      {fact.id !== kept.on && <Text role="status" size="sm">{`This was changed somewhere else. It now says: “${fact.text}”`}</Text>}
      <Textarea ref={field} bordered autoSize rows={1} aria-label="What to remember" value={text} invalid={failed?.on === fact.id} onChange={event => {
          setText(event.target.value)
          keepText(kept.key, event.target.value, fact.text)
        }}
        onKeyDown={event => {
          if (event.key === 'Escape') {
            event.stopPropagation()
            cancel()
          } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault()
            void save()
          }
        }} />
      {failed?.on === fact.id && <Text tone="error" size="sm" role="alert">{failed.text}</Text>}
      <Inline gap={2} justify="end">
        <Button size="sm" variant="ghost" onClick={cancel}>Cancel</Button>
        <Button size="sm" variant="primary" aria-disabled={busy || empty || undefined} onClick={() => void save()}>Save</Button>
      </Inline>
    </Stack>
  )
}

function Row({ one, source, mayCorrect, editing, isBack, setEditing, corrected, reload, gone }: { one: Remembered; source: Source; mayCorrect: boolean; editing: boolean; isBack: boolean; setEditing: (editing: boolean) => void; corrected: Corrected; reload: () => void; gone: (ids: readonly string[]) => void }) {
  const { now, older } = one
  const [open, setOpen] = useState(false)
  const edit = useRef<HTMLButtonElement>(null)
  const wasEditing = useRef(false)
  useLayoutEffect(() => {
    if (wasEditing.current && !editing) edit.current?.focus()
    wasEditing.current = editing
  }, [editing])
  const [closed] = older
  const shown = now ?? closed
  if (!shown) return null
  const under = now ? older : older.slice(1)
  const day = (at: string) => dayOf(at, new Date())
  const versions = [...older.map(({ id }) => id).toReversed(), ...(now ? [now.id] : [])]
  return (
    <div className="bot-fact">
      {editing && now ? <Correct one={one} fact={now} isBack={isBack} source={source} corrected={corrected} reload={reload} close={() => setEditing(false)} /> : (
        <SettingsRow label={shown.text} description={(
          <Inline gap={2} wrap>
            {now ? day(now.savedAt) : `Closed ${sinceDay((shown as BotClosedFact).closedAt, new Date())}`}
            {under.length > 0 && <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{under.length === 1 ? 'Older version' : `${under.length} older versions`}</Button>}
          </Inline>
        )}>
          {now && mayCorrect && <IconButton ref={edit} icon="edit" size="sm" label={`Correct “${now.text}”`} onClick={() => setEditing(true)} />}
          <IconButton icon="trash" size="sm" label={`Delete “${shown.text}”`} onClick={() => void removeFact(shown, versions, source, () => gone(versions))} />
        </SettingsRow>
      )}
      <Collapse open={open && !editing}>
        <ul className="bot-fact-older">
          {under.map(({ id, text, closedAt }) => <li key={id}>{text}<Text size="xs" tone="muted">{`Closed ${sinceDay(closedAt, new Date())}`}</Text></li>)}
        </ul>
      </Collapse>
    </div>
  )
}

export function Facts({ source, said, on }: { source: Source; said: string; on: boolean }) {
  const [read, setRead] = useState<BotFacts | null>(null)
  const [failed, setFailed] = useState(false)
  const [tries, setTries] = useState(0)
  const [all, setAll] = useState(false)
  const [edits, setEdits] = useState<readonly Edit[]>([])
  const missed = useRef<readonly KeptKey[]>([])
  useEffect(() => {
    let current = true
    source.facts().then(now => {
      if (!current) return
      setRead(now)
      setFailed(false)
      const kept = afterLoading(remembered(now), missed.current)
      missed.current = kept.missed
      if (on && !now.pausedSince) setEdits(open => [...open, ...kept.back.filter(({ one }) => !open.some(other => other.one.key === one.key))])
      if (kept.missed.length) setTries(count => count + 1)
    }, () => { if (current) setFailed(true) })
    return () => { current = false }
  }, [source, said, tries, on])
  const list = read ? remembered(read) : []
  const shown = withEdits(all ? list : list.slice(0, FIRST), list, edits)
  if (!read && !failed || !on && read && !shown.length && !read.pausedSince) return null
  const reload = () => setTries(now => now + 1)
  const corrected: Corrected = (fact, closed) => setRead(now => now && {
    ...now,
    facts: [...now.facts.filter(one => one.id !== closed.id && one.id !== fact.id), fact],
    closed: [closed, ...now.closed.filter(one => one.id !== closed.id)],
  })
  const gone = (ids: readonly string[]) => {
    setRead(now => now && { ...now, facts: now.facts.filter(one => !ids.includes(one.id)), closed: now.closed.filter(one => !ids.includes(one.id)) })
    reload()
  }
  const pause = (wanted: boolean) => source.pauseFacts(wanted).then(({ pausedSince }) => setRead(now => now && { ...now, pausedSince }), error => { toast(settingNotSaved(error), { tone: 'error' }) })
  const since = read?.pausedSince
  const edit = (one: Remembered, at: number, editing: boolean) => setEdits(now => [...now.filter(other => other.one.key !== one.key), ...(editing ? [{ one, at }] : [])])
  return (
    <SettingsSection title="What I remember">
      <SettingsCard>
        {!read ? <SettingsRow label="Couldn’t load this list"><Button size="sm" onClick={reload}>Try again</Button></SettingsRow> : (
          <>
            {(on || since) && (
              <SettingsRow label="Pause remembering" description={since ? `Paused since ${sinceDay(since, new Date())}. I still use this list, but you can’t add or correct anything.` : 'I save nothing new, but still use this list.'}>
                <Toggle label="Pause remembering" checked={Boolean(since)} onChange={wanted => void pause(wanted)} />
              </SettingsRow>
            )}
            {!shown.length && <Text as="p" className="bot-no-facts" tone="muted">{since ? 'Nothing yet.' : 'Nothing yet. Start a message with “Remember:” and I’ll keep what follows.'}</Text>}
            {shown.map((one, i) => <Row key={one.key} one={one} source={source} mayCorrect={on && !since} editing={edits.some(other => other.one.key === one.key)} isBack={edits.some(other => other.one.key === one.key && other.isBack)} setEditing={editing => edit(one, i, editing)} corrected={corrected} reload={reload} gone={gone} />)}
          </>
        )}
      </SettingsCard>
      {!all && list.length > FIRST && <Button size="sm" variant="ghost" onClick={() => setAll(true)}>{`Show all ${list.length}`}</Button>}
    </SettingsSection>
  )
}
