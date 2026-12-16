import { useMemo, useState } from 'react'
import { Badge, Button, Callout, Checkbox, Chip, Crumbs, Field, FormDialog, Icon, Inline, Input, LeganLogo, Menu, Panel, Text, usePopover, openDialog, toast } from '../../design-system'
import { useStore } from '../../lib/store.js'
import { navigate } from '../../lib/router.js'
import { CHANNELS, ROUTING, STATUS, attachTo, createTaskFrom, taskHref, useTask, useTasks } from './model.js'

export function ChannelPanel({ crumb, actions, className = '', children }) {
  const items = crumb ? [{ label: 'Channels', to: '/beta/channels' }, { label: crumb }] : [{ label: 'Channels' }]
  return (
    <Panel className={'ch-panel ' + className} bodyClassName="ch-body" title={<Crumbs items={items} />} actions={actions}>
      {children}
    </Panel>
  )
}

export function StatusLine({ status, children }) {
  const s = STATUS[status] || STATUS.not_connected
  return (
    <span className="ch-status">
      <Badge dot tone={s.tone} />
      <span>{s.label}</span>
      {children && <span className="ch-status-more">{children}</span>}
    </span>
  )
}

export function ChannelTile({ kind, size = 'md' }) {
  return <span className={'ch-tile ' + size}><Icon name={CHANNELS[kind].icon} /></span>
}

export function ChannelHeader({ kind, title, children }) {
  return (
    <header className="ch-head">
      <ChannelTile kind={kind} size="lg" />
      <div className="ch-head-text">
        <Text as="h1" variant="title" tone="heading">{title}</Text>
        <div className="ch-head-sub">{children}</div>
      </div>
    </header>
  )
}

export function RoutingChip({ routing }) {
  const r = ROUTING[routing]
  return <Chip icon={r.icon} className={'ch-route is-' + routing}>{r.label}</Chip>
}

export function TaskLink({ id }) {
  const task = useTask(id)
  if (!id) return <Text size="xs" tone="caption">No task</Text>
  return (
    <a className="ch-task" href={taskHref(id)} onClick={e => e.stopPropagation()}>
      <Text variant="id" tone="muted">{id}</Text>
      <span className="ch-task-title">{task?.title}</span>
    </a>
  )
}

export function Section({ title, description, action, children, className = '' }) {
  return (
    <section className={'ch-section ' + className} aria-label={title}>
      <div className="ch-section-head">
        <div className="ch-section-text">
          <Text as="h2" size="sm" weight="medium" tone="heading">{title}</Text>
          {description && <Text as="p" size="xs" tone="muted">{description}</Text>}
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

// Says what this demo fakes, so nobody waits for an email that cannot arrive.
export function DemoNote({ children }) {
  return (
    <Callout tone="neutral" icon="details" className="ch-demo" title="Demo">
      <p>{children || 'No real email or Telegram message reaches Legan here. Connect a channel, then send a test message: it arrives in the log as if you sent it, and the task you create from it is real.'}</p>
    </Callout>
  )
}

/* ---------- What the person sees outside Legan ---------- */

const paragraphs = text => String(text || '').split(/\n{2,}/).map((p, i) => <p key={i}>{p}</p>)

export function EmailPreview({ from, to, subject, time, text, files = [], label = 'Email preview' }) {
  return (
    <article className="ch-mail" aria-label={label}>
      <dl className="ch-mail-head">
        <div><dt>From</dt><dd>{from}</dd></div>
        <div><dt>To</dt><dd>{to}</dd></div>
        <div><dt>Subject</dt><dd className="ch-mail-subject">{subject}</dd></div>
        {time && <div><dt>Date</dt><dd>{time}</dd></div>}
      </dl>
      <div className="ch-mail-body">{paragraphs(text)}</div>
      {files.length > 0 && (
        <div className="ch-files">
          {files.map(f => <FileChip key={f.name || f} name={f.name || f} size={f.size} />)}
        </div>
      )}
    </article>
  )
}

export function FileChip({ name, size }) {
  return (
    <span className="ch-file">
      <Icon name="file" />
      <span className="ch-file-name">{name}</span>
      {size && <span className="ch-file-size">{size}</span>}
    </span>
  )
}

// A generic chat thread: the person on the right, the Legan bot on the left.
export function ChatPreview({ messages, label = 'Telegram preview' }) {
  return (
    <article className="ch-chat" aria-label={label}>
      <header className="ch-chat-head">
        <span className="ch-chat-avatar"><LeganLogo size={16} color="var(--on-fill)" /></span>
        <div>
          <div className="ch-chat-name">Legan</div>
          <div className="ch-chat-sub">bot</div>
        </div>
      </header>
      <div className="ch-chat-body">
        {messages.map((m, i) => (
          <div key={i} className={'ch-bubble' + (m.mine ? ' mine' : '')}>
            {m.quote && <div className="ch-bubble-quote">{m.quote}</div>}
            {m.text && <div className="ch-bubble-text">{m.text}</div>}
            {m.file && <div className="ch-bubble-file"><Icon name="file" /><span>{m.file}</span></div>}
            {m.time && <span className="ch-bubble-time">{m.time}</span>}
          </div>
        ))}
      </div>
    </article>
  )
}

// A drawing of the bot link, not a scannable code.
export function QrCode({ seed = 7, size = 132 }) {
  const cells = useMemo(() => {
    const n = 25, out = []
    let x = seed
    const finder = (r, c) => [[0, 0], [0, n - 7], [n - 7, 0]].some(([fr, fc]) => r >= fr && r < fr + 7 && c >= fc && c < fc + 7)
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      if (finder(r, c)) continue
      x = (x * 1103515245 + 12345) % 2147483648
      if (x % 7 < 3) out.push([r, c])
    }
    return out
  }, [seed])
  const eye = (r, c) => (
    <g key={r + '-' + c}>
      <rect x={c + 0.5} y={r + 0.5} width="6" height="6" fill="none" stroke="currentColor" strokeWidth="1" />
      <rect x={c + 2} y={r + 2} width="3" height="3" fill="currentColor" />
    </g>
  )
  return (
    <svg className="ch-qr" width={size} height={size} viewBox="-1 -1 27 27" role="img" aria-label={'Code for the Legan bot link'}>
      {cells.map(([r, c]) => <rect key={r + '.' + c} x={c} y={r} width="1" height="1" fill="currentColor" />)}
      {eye(0, 0)}{eye(0, 18)}{eye(18, 0)}
    </svg>
  )
}

/* ---------- Message actions ---------- */

export function CreateTaskDialog({ close, message }) {
  const allowed = useStore(s => s.channels.email.allowedSenders)
  const [title, setTitle] = useState(message.subject?.replace(/^(re|fwd?):\s*/i, '') || message.text.replace(/^\/new\s+/, '').split('\n')[0].slice(0, 80))
  const [allow, setAllow] = useState(false)
  const [error, setError] = useState('')
  const unknown = message.channel === 'email' && !allowed.includes(message.from)
  return (
    <FormDialog title={message.routing === 'held' ? 'Confirm as a new task' : 'Create task from message'} onClose={close} submitLabel="Create task" width={520}
      onSubmit={() => {
        if (!title.trim()) { setError('Enter a title for the task.'); return }
        const id = createTaskFrom(message.id, { title: title.trim(), allowSender: unknown && allow })
        close()
        toast(`Created ${id}`, { action: 'Open task', onAction: () => navigate('/beta/task/' + id) })
      }}>
      <Field label="Task title" error={error || undefined}>
        <Input autoFocus value={title} onChange={e => { setTitle(e.target.value); setError('') }} />
      </Field>
      <Text as="p" size="xs" tone="muted">
        {message.attachments.length ? 'The message and its attachments become the task request.' : 'The message becomes the task request.'}{' '}
        {message.demo
          ? 'Legan starts on it on your computer. This demo shows the reply on the message instead of sending it.'
          : `Legan replies ${message.channel === 'email' ? 'by email' : 'in Telegram'} with the task ID.`}
      </Text>
      {unknown && (
        <Inline gap={2} as="label" className="ch-check">
          <Checkbox checked={allow} onChange={setAllow} label={'Always accept mail from ' + message.from} />
          <Text size="sm">Always accept mail from {message.from}</Text>
        </Inline>
      )}
    </FormDialog>
  )
}

export const openCreateTask = message => openDialog(close => <CreateTaskDialog close={close} message={message} />)

export function attachItems(tasks, message) {
  return tasks.filter(t => t.id !== message.task).map(t => ({
    id: t.id, label: t.id + ' ' + t.title, icon: 'issue',
    onSelect: () => {
      attachTo(message.id, t)
      toast(`${message.routing === 'held' ? 'Added' : 'Moved'} to ${t.id}`)
    },
  }))
}

// The "Add to task" menu entry, or nothing when there is no other task to add the message to.
export const attachEntry = (tasks, message) => {
  const submenu = attachItems(tasks, message)
  return submenu.length ? [{ id: 'attach', label: 'Add to task', icon: 'link', submenu, submenuWidth: 320 }] : []
}

// Hidden while there is no other task, so it never shows as a dead control. Create task covers that case.
export function AttachButton({ message, kind = 'secondary' }) {
  const tasks = useTasks()
  const p = usePopover()
  const items = attachItems(tasks, message)
  if (!items.length) return null
  return (
    <>
      <Button ref={p.ref} kind={kind} icon="link" aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>
        Add to task
      </Button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} width={320} search placeholder="Find a task…" label="Tasks" items={items} />}
    </>
  )
}

