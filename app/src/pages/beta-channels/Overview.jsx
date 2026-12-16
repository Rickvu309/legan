import { useMemo, useState } from 'react'
import { Banner, Button, DataTable, EmptyState, Icon, Tabs, Text, toast } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'
import { CHANNELS, MATCH, day, clock, ignoreMessage, useTasks, when } from './model.js'
import { AttachButton, ChannelPanel, ChannelTile, RoutingChip, Section, StatusLine, TaskLink, attachItems, openCreateTask } from './parts.jsx'

const RULES = [
  { icon: 'link', title: 'Reply to a Legan message', text: 'Continues the same task, by email or in Telegram.' },
  { icon: 'issue', title: 'Task ID like T-12 in the subject or message', text: 'Continues that task.' },
  { icon: 'plus', title: 'A new message from you', text: 'Starts a new task. Legan replies with its ID.' },
  { icon: 'clock', title: 'Email from someone not on your allowed list', text: 'Held here until you confirm it.' },
  { icon: 'close', title: 'Out of office and other automatic mail', text: 'Ignored without a reply.' },
]

function ChannelCard({ kind }) {
  const ch = useStore(s => s.channels[kind])
  const count = useStore(s => s.channelMessages.filter(m => m.channel === kind).length)
  const detail = kind === 'email'
    ? (ch.address ? <Text mono size="sm" tone="heading">{ch.address}</Text> : <Text size="sm" tone="muted">Get your own Legan address</Text>)
    : (ch.username ? <Text size="sm" tone="heading">@{ch.username}</Text> : <Text size="sm" tone="muted">Link your Telegram account</Text>)
  const off = ch.status === 'not_connected'
  return (
    <a className="ch-card" href={'#/beta/channels/' + kind} aria-label={CHANNELS[kind].label + ', ' + (off ? 'set up' : 'manage')}>
      <div className="ch-card-top">
        <ChannelTile kind={kind} />
        <div className="ch-card-name">
          <Text size="sm" weight="medium" tone="heading">{CHANNELS[kind].label}</Text>
          <StatusLine status={ch.status} />
        </div>
        <Icon name="chevronRight" className="ch-card-go" />
      </div>
      <div className="ch-card-detail">{detail}</div>
      <Text as="div" size="xs" tone="muted" className="ch-card-foot">
        {off ? (kind === 'email' ? 'Send or forward requests to Legan' : 'Message Legan from your phone')
          : `${count} ${count === 1 ? 'message' : 'messages'}, last ${ch.lastMessageAt ? when(ch.lastMessageAt) : 'never'}`}
      </Text>
    </a>
  )
}

function HeldList({ held }) {
  return (
    <Section title="Needs your confirmation" description="Legan holds email from senders you have not allowed. Nothing is sent back until you decide.">
      <div className="ch-list">
        {held.map(m => (
          <div key={m.id} className="ch-held">
            <ChannelTile kind={m.channel} size="sm" />
            <a className="ch-held-main" href={'#/beta/channels/message/' + m.id}>
              <Text as="div" size="sm" weight="medium" tone="heading" truncate>{m.subject || m.text}</Text>
              <Text as="div" size="xs" tone="muted" truncate>{m.fromName ? `${m.fromName}, ${m.from}` : m.from}<span className="ch-gap" />{when(m.receivedAt)}</Text>
            </a>
            <Button kind="ghost" onClick={() => { ignoreMessage(m.id); toast('Message ignored') }}>Ignore</Button>
            <AttachButton message={m} label="Add to task" />
            <Button kind="primary" onClick={() => openCreateTask(m)}>Create task</Button>
          </div>
        ))}
      </div>
    </Section>
  )
}

export function Overview() {
  const channels = useStore(s => s.channels)
  const messages = useStore(s => s.channelMessages)
  const tasks = useTasks()
  const [tab, setTab] = useState('all')
  const held = useMemo(() => messages.filter(m => m.routing === 'held'), [messages])
  const shown = useMemo(() => messages.filter(m => tab === 'all' || (tab === 'held' ? m.routing === 'held' : m.channel === tab)), [messages, tab])
  const errors = ['email', 'telegram'].filter(k => channels[k].status === 'error')

  const columns = [
    { key: 'channel', label: 'Channel', width: 132, render: m => <span className="ch-cell-channel"><Icon name={CHANNELS[m.channel].icon} />{CHANNELS[m.channel].label}</span> },
    { key: 'from', label: 'From', width: 140, render: m => <span className="ch-cell-trunc" title={m.from}>{m.fromName || m.from}</span> },
    { key: 'message', label: 'Message', render: m => <span className="ch-cell-trunc ch-cell-strong">{m.subject || m.text}</span> },
    { key: 'routing', label: 'Routing', width: 260, render: m => <span className="ch-cell-route"><RoutingChip routing={m.routing} /><span className="ch-cell-why">{MATCH[m.match]}</span></span> },
    { key: 'task', label: 'Task', width: 72, render: m => m.task ? <a className="ch-cell-id" href={'#/beta/task/' + m.task.id} title={m.task.title} onClick={e => e.stopPropagation()}>{m.task.id}</a> : <Text size="xs" tone="caption">None</Text> },
    { key: 'received', label: 'Received', width: 150, align: 'right', render: m => <span className="ch-cell-time" title={when(m.receivedAt)}>{day(m.receivedAt)}, {clock(m.receivedAt)}</span> },
  ]

  return (
    <ChannelPanel>
      <div className="ch-page wide">
        <Text as="p" size="sm" tone="muted" className="ch-intro">
          Send requests to Legan by email or Telegram. Updates and results come back on the same channel, and every message stays here and on its task.
        </Text>

        {errors.map(k => (
          <Banner key={k} tone="error" className="ch-banner" actionLabel="Fix" onAction={() => navigate('/beta/channels/' + k)}>
            {channels[k].error?.title || CHANNELS[k].label + ' needs attention'}. {channels[k].error?.short || 'Replies are paused.'}
          </Banner>
        ))}

        <div className="ch-cards">
          <ChannelCard kind="email" />
          <ChannelCard kind="telegram" />
        </div>

        {held.length > 0 && <HeldList held={held} />}

        <Section title="Messages" description="Only messages sent to Legan. Legan does not read the rest of your inbox."
          action={messages.length > 0 && (
            <Tabs label="Filter messages" value={tab} onChange={setTab} tabs={[
              { id: 'all', label: 'All', count: messages.length },
              { id: 'email', label: 'Email' },
              { id: 'telegram', label: 'Telegram' },
              { id: 'held', label: 'Held', count: held.length || undefined },
            ]} />
          )}>
          {messages.length === 0 ? (
            <div className="ch-empty">
              <EmptyState icon="mail" title="No messages yet"
                text={channels.email.status === 'connected' || channels.telegram.status === 'connected'
                  ? 'Send Legan a request by email or Telegram. It shows up here with the task it started.'
                  : 'Connect email or Telegram, then send Legan a request. It shows up here with the task it started.'}>
                {channels.email.status !== 'connected' && <Button kind="primary" onClick={() => navigate('/beta/channels/email')}>Set up email</Button>}
                {channels.telegram.status !== 'connected' && <Button onClick={() => navigate('/beta/channels/telegram')}>Connect Telegram</Button>}
              </EmptyState>
            </div>
          ) : (
            <DataTable label="Messages" className="ch-table" columns={columns} rows={shown} stackOnNarrow minWidth={1000}
              empty="No messages here"
              onRowClick={m => navigate('/beta/channels/message/' + m.id)}
              rowActions={m => [
                { id: 'open', label: 'Open message', icon: 'arrowRight', onSelect: () => navigate('/beta/channels/message/' + m.id) },
                { id: 'create', label: 'Create task', icon: 'plus', onSelect: () => openCreateTask(m) },
                { id: 'attach', label: m.task ? 'Move to task' : 'Attach to task', icon: 'link', submenu: attachItems(tasks, m), submenuWidth: 320 },
                ...(m.routing === 'ignored' ? [] : [{ separator: true }, { id: 'ignore', label: 'Ignore', icon: 'close', onSelect: () => { ignoreMessage(m.id); toast('Message ignored') } }]),
              ]} />
          )}
        </Section>
        <Section title="How Legan files messages" description="Legan checks these in order. The first one that matches decides where a message goes.">
          <ol className="ch-rules">
            {RULES.map((r, i) => (
              <li key={i} className="ch-rule">
                <span className="ch-rule-n">{i + 1}</span>
                <Icon name={r.icon} />
                <Text size="sm" weight="medium" tone="heading">{r.title}</Text>
                <Text size="sm" tone="muted">{r.text}</Text>
              </li>
            ))}
          </ol>
        </Section>

      </div>
    </ChannelPanel>
  )
}
