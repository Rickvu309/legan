import { useMemo } from 'react'
import {
  ActivityItem, ActivityTimeline, Button, Callout, CodeBlock, EmptyState, IconButton, Menu, PropertyList, PropertyRow,
  PropertySection, SegmentedControl, StatusIcon, Text, statusLabel, toast, useHotkey, usePopover,
} from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'
import { CHANNELS, MATCH, clock, fullDate, ignoreMessage, legan, routeSteps, useTasks, when } from './model.js'
import { AttachButton, attachItems, ChannelPanel, ChannelTile, ChatPreview, EmailPreview, FileChip, RoutingChip, Section, TaskLink, openCreateTask } from './parts.jsx'

const headline = m => m.subject || m.text.replace(/^\/new\s+/, '').split('\n')[0]

function rawOf(m, address) {
  if (m.channel === 'email') {
    return [
      `From: ${m.fromName ? `${m.fromName} <${m.from}>` : m.from}`,
      `To: ${address}`,
      `Subject: ${m.subject || ''}`,
      `Date: ${fullDate(m.receivedAt)}`,
      `Message-ID: <${m.id}@${m.from.split('@')[1]}>`,
      ...(m.match === 'thread' ? [`In-Reply-To: <${m.task?.id?.toLowerCase()}@in.legan.app>`] : []),
      ...(m.match === 'auto_reply' ? ['Auto-Submitted: auto-replied'] : []),
      `Content-Type: ${m.attachments.length ? `multipart/mixed, ${m.attachments.length + 1} parts` : 'text/plain; charset=utf-8'}`,
      '',
      m.text,
      ...m.attachments.map(a => `\n[attachment] ${a.name}, ${a.size}`),
    ].join('\n')
  }
  const message = {
    message_id: Number(m.id.replace(/\D/g, '')) || 1,
    from: { username: m.from.replace('@', ''), first_name: m.fromName },
    chat: { type: 'private' },
    date: Math.floor(new Date(m.receivedAt).getTime() / 1000),
    text: m.text,
    ...(m.replyTo ? { reply_to_message: { from: { username: 'LeganAppBot', is_bot: true }, text: m.replyTo } } : {}),
    ...(m.attachments[0] ? { document: { file_name: m.attachments[0].name } } : {}),
  }
  return JSON.stringify({ message }, null, 2)
}

function MoreMenu({ message }) {
  const p = usePopover()
  const tasks = useTasks()
  return (
    <>
      <IconButton ref={p.ref} icon="more" label="More actions" aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle} />
      {p.open && <Menu anchor={p.anchor} onClose={p.close} align="end" width={220} items={[
        { id: 'create', label: 'Create task', icon: 'plus', onSelect: () => openCreateTask(message) },
        { id: 'attach', label: message.task ? 'Move to task' : 'Attach to task', icon: 'link', submenu: attachItems(tasks, message), submenuWidth: 320 },
        { separator: true },
        { id: 'ignore', label: 'Ignore message', icon: 'close', disabled: message.routing === 'ignored', onSelect: () => { ignoreMessage(message.id); toast('Message ignored') } },
      ]} />}
    </>
  )
}

function Body({ m, view }) {
  const address = useStore(s => legan(s))
  const setView = v => navigate('/beta/channels/message/' + m.id + (v === 'raw' ? '?view=raw' : ''), { replace: true })
  return (
    <Section title="Message" action={<SegmentedControl label="Message view" value={view} onChange={setView} options={[{ id: 'formatted', label: 'Formatted' }, { id: 'raw', label: 'Raw' }]} />}>
      {view === 'raw'
        ? <CodeBlock className="ch-raw" language={m.channel === 'email' ? 'Email source' : 'Telegram update'} code={rawOf(m, address)} />
        : m.channel === 'email'
          ? <EmailPreview label="Email" from={m.fromName ? `${m.fromName} <${m.from}>` : m.from} to={address} subject={m.subject} time={fullDate(m.receivedAt)} text={m.text} />
          : <ChatPreview label="Telegram message" messages={[{ mine: true, quote: m.replyTo, text: m.text, time: clock(m.receivedAt) }, ...m.replies.map(r => ({ text: r.text, file: r.file, time: clock(r.at) }))]} />}
    </Section>
  )
}

export function Message({ id, view = 'formatted' }) {
  useHotkey('escape', () => navigate('/beta/channels'))
  const m = useStore(s => s.channelMessages.find(x => x.id === id))
  const channels = useStore(s => s.channels)
  const tasks = useTasks()
  const steps = useMemo(() => m ? routeSteps(m, { channels }) : [], [m, channels])
  if (!m) {
    return (
      <ChannelPanel crumb="Not found">
        <EmptyState title="Message not found" text="It may have been removed with a disconnected channel.">
          <Button kind="primary" onClick={() => navigate('/beta/channels')}>Back to channels</Button>
        </EmptyState>
      </ChannelPanel>
    )
  }
  const live = m.task && tasks.find(t => t.id === m.task.id && t.live)
  const allowed = m.channel === 'email' ? channels.email.allowedSenders.includes(m.from) : true
  const via = m.channel === 'email' ? 'by email' : 'in Telegram'

  return (
    <ChannelPanel crumb={headline(m)} actions={<>
      <span className="ch-head-acts">
        <AttachButton message={m} />
        <Button onClick={() => openCreateTask(m)}>Create task</Button>
      </span>
      <MoreMenu message={m} />
    </>}>
      <div className="ch-page wide">
        <div className="ch-split detail">
          <div className="ch-main">
            <header className="ch-mhead">
              <Text as="h1" variant="title" tone="heading">{headline(m)}</Text>
              <Text as="p" size="sm" tone="muted" className="ch-mhead-sub">
                <ChannelTile kind={m.channel} size="xs" />
                {CHANNELS[m.channel].label} from {m.fromName || m.from}<span className="ch-gap" />{when(m.receivedAt)}
              </Text>
            </header>

            {m.routing === 'held' && (
              <Callout tone="pending" icon="clock" title="Held for your confirmation" className="ch-callout">
                <p>{m.from} is not on your allowed senders, so Legan did not start a task or reply. Create a task, add it to one, or ignore it.</p>
                <div className="ch-error-acts">
                  <Button size="sm" kind="primary" onClick={() => openCreateTask(m)}>Create task</Button>
                  <Button size="sm" kind="ghost" onClick={() => { ignoreMessage(m.id); toast('Message ignored') }}>Ignore</Button>
                </div>
              </Callout>
            )}
            {m.routing === 'ignored' && (
              <Callout tone="neutral" icon="close" title="Ignored" className="ch-callout">
                <p>{MATCH[m.match]}. Legan did not start a task or reply. Create a task if this should be worked on.</p>
              </Callout>
            )}

            <ActivityTimeline title="How Legan routed it" className="ch-timeline">
              {steps.map((s, i) => <ActivityItem key={i} icon={s.icon} action={s.text} time={i === 0 ? clock(m.receivedAt) : undefined} />)}
            </ActivityTimeline>

            <Body m={m} view={view === 'raw' ? 'raw' : 'formatted'} />

            {m.attachments.length > 0 && (
              <Section title="Attachments" description={m.task ? `Saved to ${m.task.id} as task inputs.` : 'Saved with the message. They move to the task you pick.'}>
                <div className="ch-files">{m.attachments.map(a => <FileChip key={a.name} name={a.name} size={a.size} />)}</div>
              </Section>
            )}

            <ActivityTimeline title="Replies sent" className="ch-timeline">
              {m.replies.length === 0 && <li><Text as="p" size="sm" tone="muted" className="ch-none">No replies. Legan replies once the message belongs to a task.</Text></li>}
              {m.replies.map((r, i) => (
                <ActivityItem key={i} actor="legan" actorName="Legan" action={`${r.kind === 'result' ? 'sent the result' : 'confirmed'} ${via}`} time={clock(r.at)}>
                  <p>{r.text}</p>
                  {r.file && <div className="ch-files"><FileChip name={r.file} /></div>}
                </ActivityItem>
              ))}
            </ActivityTimeline>
          </div>

          <aside className="ch-insp" aria-label="Message details">
            <PropertyList className="ch-props">
              <PropertySection title="Details">
                <PropertyRow icon={CHANNELS[m.channel].icon} label="Channel">{CHANNELS[m.channel].label}</PropertyRow>
                <PropertyRow icon="person" label="From"><span className="ch-cell-trunc" title={m.from}>{m.from}</span></PropertyRow>
                <PropertyRow icon={allowed ? 'shield' : 'alertCircle'} label="Sender">{m.channel === 'telegram' ? 'Linked account' : allowed ? 'Allowed sender' : 'Not allowed'}</PropertyRow>
                <PropertyRow icon="clock" label="Received">{when(m.receivedAt)}</PropertyRow>
              </PropertySection>
              <PropertySection title="Routing">
                <PropertyRow icon={null} label="Routing"><RoutingChip routing={m.routing} /></PropertyRow>
                <PropertyRow icon="details" label="Rule">{MATCH[m.match]}</PropertyRow>
              </PropertySection>
              <PropertySection title="Task">
                {m.task ? (
                  <>
                    <PropertyRow icon="issue" label="Task"><TaskLink task={m.task} /></PropertyRow>
                    {live?.status && <PropertyRow icon={<StatusIcon status={live.status} />} label="Status">{statusLabel(live.status)}</PropertyRow>}
                  </>
                ) : <PropertyRow icon="issue" label="Task" placeholder="No task yet" />}
              </PropertySection>
            </PropertyList>
          </aside>
        </div>
      </div>
    </ChannelPanel>
  )
}
