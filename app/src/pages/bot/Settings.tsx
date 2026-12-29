import { useState } from 'react'
import type { BotNoticeKind, BotNoticeMode, BotNotices, BotNoticesChange } from '../../../../shared/index.ts'
import { Button, Callout, Icon, Inline, Input, Select, SettingsCard, SettingsRow, SettingsSection, Spinner, Stack, Text, Toggle, toast } from '../../design-system/index.ts'
import { useStore } from '../../lib/store.ts'
import { mayConnect } from './welcome.ts'
import { Facts } from './Facts.tsx'
import { mayDo, useControls } from './controls.ts'
import type { Source } from './conversation.ts'
import { channelName, pausedUntil, placeOf } from './words.ts'

const KINDS: { kind: BotNoticeKind; label: string; description: string }[] = [
  { kind: 'needs_you', label: 'Needs you', description: 'I have a question for you.' },
  { kind: 'finished', label: 'Finished', description: 'Work is done.' },
  { kind: 'failed', label: 'Failed', description: 'Work couldn’t be done.' },
  { kind: 'due', label: 'Due', description: 'Something is due soon.' },
]

const MODES: { value: BotNoticeMode; label: string }[] = [
  { value: 'at_once', label: 'At once' },
  { value: 'morning', label: 'In the morning' },
  { value: 'off', label: 'Off' },
]

const PAUSES = [
  { value: 'off', label: 'Not paused' },
  { value: 'tomorrow', label: 'Until tomorrow' },
  { value: 'week', label: 'For a week' },
  { value: 'until_on', label: 'Until I turn notices on' },
] satisfies { value: NonNullable<BotNoticesChange['pause']>; label: string }[]

const CONNECTIONS = [{ id: 'email', icon: 'mail' }, { id: 'telegram', icon: 'telegram' }]
const MOST = 100
const FIRST_NOTE = '08:00'

const couldNotSave = () => { toast('Couldn’t save this setting', { tone: 'error' }) }

type Shown = { now: BotNotices; change: (wanted: BotNoticesChange) => void }

function Time({ label, value, save }: { label: string; value: string; save: (wanted: string) => void }) {
  const [typed, setTyped] = useState<string | null>(null)
  return (
    <Input type="time" size="sm" aria-label={label} required value={typed ?? value}
      onChange={event => setTyped(event.target.value)}
      onBlur={() => {
        setTyped(null)
        if (typed && typed !== value) save(typed)
      }} />
  )
}

function DailyNote({ now: { note }, change }: Shown) {
  const isOn = typeof note === 'string'
  return (
    <SettingsRow label="Daily note" description="What waits for you, what’s due and what’s done.">
      <Inline gap={2}>
        {isOn && <Time label="Daily note time" value={note} save={wanted => change({ note: wanted })} />}
        <Toggle label="Daily note" checked={isOn} onChange={on => change({ note: on ? FIRST_NOTE : null })} />
      </Inline>
    </SettingsRow>
  )
}

function Quiet({ now: { quiet, noteTakesOver }, change }: Shown) {
  const field = (end: 'from' | 'to') => (
    <Time label={`Quiet hours ${end}`} value={quiet[end]} save={wanted => change({ quiet: { ...quiet, [end]: wanted } })} />
  )
  return (
    <SettingsRow label="Quiet hours" description={`Notices wait for the ${noteTakesOver ? 'daily note' : 'morning message'}.`}>
      <Inline gap={2} wrap>{field('from')}<Text tone="muted">to</Text>{field('to')}</Inline>
    </SettingsRow>
  )
}

function Limit({ now: { dailyLimit }, change }: Shown) {
  const [typed, setTyped] = useState<string | null>(null)
  const wanted = Number(typed)
  const invalid = typed !== null && !(Number.isInteger(wanted) && wanted >= 1 && wanted <= MOST)
  return (
    <SettingsRow label="Daily limit" htmlFor="bot-limit" description={(
      <span id="bot-limit-note">{invalid ? <Text tone="error" role="alert">Enter a whole number from 1 to {MOST}.</Text> : 'The rest comes as one message at 6 PM.'}</span>
    )}>
      <Input id="bot-limit" type="number" inputMode="numeric" size="sm" min={1} max={MOST} value={typed ?? String(dailyLimit)} invalid={invalid} aria-describedby="bot-limit-note"
        onChange={event => setTyped(event.target.value)}
        onBlur={() => {
          setTyped(null)
          if (typed !== null && !invalid && wanted !== dailyLimit) change({ dailyLimit: wanted })
        }} />
    </SettingsRow>
  )
}

function Zone({ now: { zone }, change }: Shown) {
  const [zones] = useState(() => Intl.supportedValuesOf('timeZone'))
  return (
    <SettingsRow label="Time zone">
      <Select size="sm" ariaLabel="Time zone" align="end" search value={zone.own ?? ''} onChange={own => change({ zone: own || null })}
        options={[{ value: '', label: zone.workspace ? `Workspace (${placeOf(zone.workspace)})` : 'UTC' }, ...(zone.own && !zones.includes(zone.own) ? [zone.own] : []), ...zones].map(one => (typeof one === 'string' ? { value: one, label: one.replaceAll('_', ' ') } : one))} />
    </SettingsRow>
  )
}

export function Settings({ source, said, on, back, clear }: { source: Source; said: string; on: boolean; back: () => void; clear: (() => void) | null }) {
  const { status, now, change: save, retry } = useControls(source, said, couldNotSave)
  if (!now) return status === 'failed'
    ? <Stack className="bot-settings" padding={4}><Callout role="alert" tone="error" title="Couldn’t load Bot settings"><Stack align="start">Check your connection and try again.<Button size="sm" onClick={() => void retry()}>Try again</Button></Stack></Callout></Stack>
    : <Stack padding={8} align="center"><Spinner label="Loading Bot settings" /></Stack>
  const change = (wanted: BotNoticesChange) => void save(wanted)
  const access = mayDo(on, now)
  const modes = MODES.map(mode => (mode.value === 'morning' && now.noteTakesOver ? { ...mode, label: 'In the daily note' } : mode))
  const paused = now.pause && { value: 'now', label: now.pause.until ? pausedUntil(now.pause.until) : 'Until I turn notices on' }
  return (
    <Stack className="bot-settings" padding={4} gap={6}>
      <SettingsSection title="Notices">
        <SettingsCard>
          {!on && <SettingsRow label="Your notices" description="What Legan has written to you."><Button size="sm" onClick={back}>Show</Button></SettingsRow>}
          {KINDS.map(({ kind, label, description }) => (
            <SettingsRow key={kind} label={label} description={description}>
              <Select size="sm" ariaLabel={label} align="end" value={now.kinds[kind]} options={modes.filter(mode => kind !== 'due' || mode.value !== 'at_once')}
                onChange={mode => change({ kinds: { [kind]: mode as BotNoticeMode } })} />
            </SettingsRow>
          ))}
          <DailyNote now={now} change={change} />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Delivery">
        <SettingsCard>
          <SettingsRow label="Where notices go">
            <Select size="sm" ariaLabel="Where notices go" align="end" value={now.destination} onChange={destination => change({ destination })}
              options={[{ value: 'app', label: 'App only' }, ...Object.keys(now.connected).map(id => {
                const why = now.connected[id] ? !now.carries[id] && 'can’t send notices yet' : 'not connected'
                return { value: id, label: `${channelName(id) ?? id}${why ? ` (${why})` : ''}`, disabled: Boolean(why) }
              })]} />
          </SettingsRow>
          <SettingsRow label="Pause">
            <Select size="sm" ariaLabel="Pause" align="end" value={paused ? paused.value : 'off'} options={[...(paused ? [paused] : []), ...PAUSES.filter(one => !(paused && !now.pause?.until && one.value === 'until_on'))]}
              onChange={wanted => change({ pause: wanted as (typeof PAUSES)[number]['value'] })} />
          </SettingsRow>
          <Quiet now={now} change={change} />
          <Limit now={now} change={change} />
          <Zone now={now} change={change} />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Access">
        {on && now.reads && <SettingsCard>
          <SettingsRow label="Read your workspace" description={now.reads.on
            ? 'I look things up in your issues, projects, documents and files to answer you.'
            : 'I answer from this conversation and the issues you start or answer here, and no longer look back at my own earlier answers.'}>
            <Toggle checked={now.reads.on} onChange={mayRead => change({ mayRead })} label="Read your workspace" />
          </SettingsRow>
        </SettingsCard>}
        <div className="bot-access">
          <Text as="h3" weight="medium">May read</Text>
          <ul>
            {access.read.map(what => <li key={what}>{what}</li>)}
          </ul>
          <Text as="h3" weight="medium">May do</Text>
          <ul>
            {access.run.map(what => <li key={what}>{what}</li>)}
          </ul>
        </div>
      </SettingsSection>
      <Facts source={source} said={said} on={on} />
      <Connections connected={now.connected} />
      {clear && <SettingsSection title="Conversation">
        <SettingsCard>
          <SettingsRow label="Delete conversation" description="Your issues stay, with the text you sent."><Button size="sm" onClick={clear}>Delete…</Button></SettingsRow>
        </SettingsCard>
      </SettingsSection>}
    </Stack>
  )
}

function Connections({ connected }: Pick<BotNotices, 'connected'>) {
  if (!useStore(mayConnect)) return null
  return (
    <SettingsSection title="Connections">
      <SettingsCard flush>
        {CONNECTIONS.map(({ id, icon }) => (
          <SettingsRow key={id} label={channelName(id)} icon={icon} to={`/bot/${id}`}>
            <Text tone="muted">{connected[id] ? 'Connected' : 'Not connected'}</Text><Icon name="caretRight" />
          </SettingsRow>
        ))}
      </SettingsCard>
    </SettingsSection>
  )
}
