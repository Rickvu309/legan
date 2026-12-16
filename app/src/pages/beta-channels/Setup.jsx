import { useState } from 'react'
import {
  Button, Callout, CodeBlock, Dialog, Field, FormDialog, IconButton, Input, InlineCode, Menu, SegmentedControl,
  SettingsCard, SettingsRow, Text, Toggle, copyWithToast, openDialog, toast, useHotkey, usePopover,
} from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'
import {
  BOT, BOT_LINK, COMMANDS, RULES, addSender, cancelTelegramLink, clearError, connectEmail, day, disconnect,
  myself, receiveTestReply, removeSender, setChannel, startTelegramLink, verifyTelegramCode,
} from './model.js'
import { ChannelHeader, ChannelPanel, ChatPreview, EmailPreview, QrCode, Section, StatusLine } from './parts.jsx'

const useBack = () => useHotkey('escape', () => navigate('/beta/channels'))

/* ---------- Shared sections ---------- */

function RulesSection({ kind }) {
  return (
    <Section title={kind === 'email' ? 'How Legan files your email' : 'How Legan files your messages'}
      description="Checked in this order. The first rule that matches wins.">
      <SettingsCard flush>
        {RULES[kind].map((r, i) => (
          <SettingsRow key={r.id} compact label={<><span className="ch-rule-n">{i + 1}</span>{r.title}</>} description={r.text} />
        ))}
      </SettingsCard>
    </Section>
  )
}

const REPLY_ROWS = [
  { id: 'ack', label: 'Confirm new requests', text: 'Reply with the task ID as soon as a task starts or continues.' },
  { id: 'updates', label: 'Ask when Legan needs input', text: 'Send a question instead of waiting in the app.' },
  { id: 'result', label: 'Send results', text: 'Reply with a summary and the files when a task is done.' },
]

function RepliesSection({ kind }) {
  const replies = useStore(s => s.channels[kind].replies)
  return (
    <Section title={kind === 'email' ? 'Replies by email' : 'Replies in Telegram'} description="Legan replies in the language you write in. Everything is also saved on the task.">
      <SettingsCard flush>
        {REPLY_ROWS.map(r => (
          <SettingsRow key={r.id} label={r.label} description={r.text}
            control={<Toggle label={r.label} checked={replies[r.id]} onChange={on => setChannel(kind, { replies: { ...replies, [r.id]: on } })} />} />
        ))}
      </SettingsCard>
    </Section>
  )
}

function DisconnectSection({ kind, what }) {
  const name = kind === 'email' ? 'email' : 'Telegram'
  const ask = () => openDialog(close => (
    <Dialog onClose={close} width={480} title={`Disconnect ${name}?`}
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="danger" onClick={() => { close(); disconnect(kind); toast(`${kind === 'email' ? 'Email' : 'Telegram'} disconnected`) }}>Disconnect</Button></>}>
      <div className="dialog-body">{what} Tasks, files and past messages stay in Legan.</div>
    </Dialog>
  ))
  return (
    <Section title="Connection">
      <SettingsCard flush>
        <SettingsRow label={`Disconnect ${name}`} description="You can connect again at any time." control={<Button onClick={ask}>Disconnect</Button>} />
      </SettingsCard>
    </Section>
  )
}

function ErrorCallout({ kind }) {
  const ch = useStore(s => s.channels[kind])
  const [checking, setChecking] = useState(false)
  if (ch.status !== 'error') return null
  const check = () => {
    setChecking(true)
    setTimeout(() => { setChecking(false); clearError(kind); toast(kind === 'email' ? 'Replies are delivered again' : 'Legan can reach you again') }, 700)
  }
  return (
    <Callout tone="error" icon="alertCircle" className="ch-error" title={ch.error?.title || 'Something went wrong'}>
      <p>{ch.error?.text}</p>
      <div className="ch-error-acts"><Button size="sm" loading={checking} onClick={check}>Check again</Button></div>
    </Callout>
  )
}

function Preview({ title, children, note }) {
  return (
    <aside className="ch-preview" aria-label={title}>
      <Text as="h2" size="xs" weight="medium" tone="muted" className="ch-preview-title">{title}</Text>
      {children}
      {note && <Text as="p" size="xs" tone="caption" className="ch-preview-note">{note}</Text>}
    </aside>
  )
}

/* ---------- Email ---------- */

export function AddSenderDialog({ close }) {
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  return (
    <FormDialog title="Add allowed sender" onClose={close} submitLabel="Add sender" width={480}
      onSubmit={() => {
        const problem = addSender(value)
        if (problem) { setError(problem); return }
        close()
        toast('Sender added')
      }}>
      <Field label="Email address" error={error || undefined} description={error ? undefined : 'Requests from this address start or continue tasks without asking you.'}>
        <Input autoFocus type="email" placeholder="name@company.vn" value={value} onChange={e => { setValue(e.target.value); setError('') }} />
      </Field>
    </FormDialog>
  )
}

function SenderMenu({ address }) {
  const p = usePopover()
  return (
    <>
      <IconButton ref={p.ref} icon="more" size="sm" label={'Actions for ' + address} aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle} />
      {p.open && <Menu anchor={p.anchor} onClose={p.close} align="end" width={200} items={[
        { id: 'copy', label: 'Copy address', icon: 'copy', onSelect: () => copyWithToast(address, 'Address copied') },
        { id: 'remove', label: 'Remove sender', icon: 'trash', danger: true, onSelect: () => { removeSender(address); toast('Sender removed') } },
      ]} />}
    </>
  )
}

function EmailPreviewPanel({ address, to, view }) {
  const setView = v => navigate('/beta/channels/email' + (v === 'result' ? '?preview=result' : ''), { replace: true })
  const subject = 'Re: Draft the An Phat consulting agreement [T-14]'
  return (
    <Preview title="What you get back" note="Replies stay in the thread you started, so a reply from you continues the same task.">
      <SegmentedControl label="Preview" value={view} onChange={setView} options={[{ id: 'ack', label: 'Confirmation' }, { id: 'result', label: 'Result' }]} />
      {view === 'ack'
        ? <EmailPreview from={`Legan <${address}>`} to={to} subject={subject}
            text={'Created T-14: Draft the An Phat consulting agreement.\n\nI will reply in this thread when the draft is ready. Reply here to add details.'} />
        : <EmailPreview from={`Legan <${address}>`} to={to} subject={subject}
            text={'T-14 is done. The draft follows your template, with the fee, term and two payments you asked for.\n\nOpen the task in Legan to edit the document or ask for changes.'}
            files={[{ name: 'An Phat agreement.docx', size: '48 KB' }]} />}
    </Preview>
  )
}

export function EmailSetup({ query }) {
  useBack()
  const ch = useStore(s => s.channels.email)
  const me = useStore(s => myself(s))
  const [testing, setTesting] = useState(false)
  const off = ch.status === 'not_connected'
  const address = ch.address || (me.email || 'you@example.com').split('@')[0] + '@in.legan.app'

  const test = () => {
    setTesting(true)
    setTimeout(() => {
      setTesting(false)
      receiveTestReply()
      toast('Test passed. Legan received your reply.')
    }, 900)
  }

  return (
    <ChannelPanel crumb="Email">
      <div className="ch-page">
        <ChannelHeader kind="email" title="Email">
          <StatusLine status={ch.status}>{ch.status === 'connected' && ch.connectedAt && `since ${day(ch.connectedAt)}`}</StatusLine>
        </ChannelHeader>

        <div className="ch-split">
          <div className="ch-main">
            {off ? (
              <Section title="Send requests by email" description="Legan gives you a private address. Only mail sent to it reaches Legan. Your inbox stays yours.">
                <ol className="ch-steps">
                  <li><Text size="sm" weight="medium" tone="heading">Get your Legan address</Text><Text size="sm" tone="muted">Something like {address}.</Text></li>
                  <li><Text size="sm" weight="medium" tone="heading">Send or forward a request</Text><Text size="sm" tone="muted">Attach files the way you normally would.</Text></li>
                  <li><Text size="sm" weight="medium" tone="heading">Get replies in the same thread</Text><Text size="sm" tone="muted">A confirmation with the task ID, then the result.</Text></li>
                </ol>
                <div><Button kind="primary" onClick={() => { connectEmail(); toast('Email connected') }}>Get my address</Button></div>
              </Section>
            ) : (
              <>
                <ErrorCallout kind="email" />
                <Section title="Your Legan address">
                  <SettingsCard flush>
                    <SettingsRow label={<span className="ch-mono">{ch.address}</span>} description="Send or forward requests here. Legan replies from this address."
                      control={<Button icon="copy" onClick={() => copyWithToast(ch.address, 'Address copied')}>Copy</Button>} />
                  </SettingsCard>
                </Section>

                <Section title="Allowed senders" description="Mail from these addresses starts or continues tasks right away."
                  action={<Button icon="plus" onClick={() => openDialog(close => <AddSenderDialog close={close} />)}>Add sender</Button>}>
                  <SettingsCard flush>
                    {ch.allowedSenders.map(a => (
                      <SettingsRow key={a} compact label={a} description={a === me.email ? 'Your account email' : undefined}
                        control={<SenderMenu address={a} />} />
                    ))}
                    {ch.allowedSenders.length === 0 && <SettingsRow compact label="No allowed senders" description="Every message will be held for you to confirm." />}
                    <SettingsRow label="Hold mail from other senders" description={ch.holdUnknown ? 'Held in Channels until you confirm it. Nothing is sent back.' : 'Ignored without a reply.'}
                      control={<Toggle label="Hold mail from other senders" checked={ch.holdUnknown} onChange={on => setChannel('email', { holdUnknown: on })} />} />
                  </SettingsCard>
                </Section>

                <Section title="Forward from your mailbox" description="Forward one email at a time. Do not forward your whole inbox.">
                  <div className="ch-forward">
                    <Text as="p" size="sm" tone="body">In Gmail, Outlook or any mail app, forward the email to your Legan address and write your request above it. Add a task ID to the subject to continue a task.</Text>
                    <CodeBlock language="Example" code={`To: ${ch.address}\nSubject: Fwd: Hop dong An Phat [T-14]\n\nAdd a 24 month confidentiality clause.\n\n---------- Forwarded message ----------`} />
                    <Text as="p" size="xs" tone="muted">You are the sender of a forwarded email. The original message is kept on the task.</Text>
                  </div>
                </Section>

                <RulesSection kind="email" />
                <RepliesSection kind="email" />

                <Section title="Test">
                  <SettingsCard flush>
                    <SettingsRow label="Send a test message" description={`Legan emails ${ch.allowedSenders[0] || me.email} and checks your reply arrives.`}
                      control={<Button loading={testing} onClick={test}>Send test</Button>} />
                  </SettingsCard>
                </Section>

                <DisconnectSection kind="email" what={`Legan stops accepting mail at ${ch.address} and stops replying by email.`} />
              </>
            )}
          </div>
          <EmailPreviewPanel address={address} to={ch.allowedSenders[0] || me.email} view={query.preview === 'result' ? 'result' : 'ack'} />
        </div>
      </div>
    </ChannelPanel>
  )
}

/* ---------- Telegram ---------- */

function CodeEntry() {
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const submit = e => {
    e.preventDefault()
    const problem = verifyTelegramCode(value)
    if (problem) { setError(problem); return }
    toast('Telegram connected')
  }
  return (
    <form className="ch-code" onSubmit={submit} noValidate>
      <Field label="Code from the bot" error={error || undefined}>
        <Input autoFocus inputMode="numeric" autoComplete="one-time-code" placeholder="6 digits" maxLength={7} value={value}
          onChange={e => { setValue(e.target.value); setError('') }} />
      </Field>
      <div className="ch-code-acts">
        <Button type="submit" kind="primary">Link account</Button>
        <Button kind="ghost" onClick={() => { cancelTelegramLink(); toast('Linking canceled') }}>Cancel</Button>
      </div>
    </form>
  )
}

function BotLink() {
  return (
    <div className="ch-bot">
      <QrCode />
      <div className="ch-bot-text">
        <Text as="div" size="sm" weight="medium" tone="heading">@{BOT}</Text>
        <Text as="p" size="xs" tone="muted">Scan with your phone camera, or open the link on a device with Telegram.</Text>
        <div className="ch-bot-acts">
          <Button size="sm" icon="chPlane" href={BOT_LINK} target="_blank" rel="noreferrer">Open bot</Button>
          <Button size="sm" kind="ghost" icon="copy" onClick={() => copyWithToast(BOT_LINK, 'Link copied')}>Copy link</Button>
        </div>
      </div>
    </div>
  )
}

function TelegramPreviewPanel({ status, code }) {
  if (status === 'connecting') {
    return (
      <Preview title="What you see in Telegram" note="The code works once and expires in 10 minutes.">
        <ChatPreview messages={[
          { mine: true, text: '/start', time: '10:02' },
          { text: `Welcome to Legan. Your code is ${code}. Enter it in Legan to link this account.`, time: '10:02' },
        ]} />
      </Preview>
    )
  }
  return (
    <Preview title="What you see in Telegram" note="Reply to any Legan message to continue that task.">
      <ChatPreview messages={[
        { mine: true, text: '/new Summarize the Dec 12 board minutes on one page', file: 'Board minutes.pdf', time: '8:47' },
        { text: 'Created T-15: Board minutes summary. I will reply here when it is done.', time: '8:47' },
        { text: 'T-15 is done. The one page summary is attached.', file: 'Board summary.docx', time: '9:05' },
        { mine: true, quote: 'T-15 is done. The one page summary is attached.', text: 'Add Q3 revenue on page 2', time: '9:12' },
        { text: 'Got it. Added to T-15.', time: '9:12' },
      ]} />
    </Preview>
  )
}

export function TelegramSetup() {
  useBack()
  const ch = useStore(s => s.channels.telegram)
  const connected = ch.status === 'connected' || ch.status === 'error'
  return (
    <ChannelPanel crumb="Telegram">
      <div className="ch-page">
        <ChannelHeader kind="telegram" title="Telegram">
          <StatusLine status={ch.status}>{connected && ch.username && `@${ch.username}`}</StatusLine>
        </ChannelHeader>

        <div className="ch-split">
          <div className="ch-main">
            {ch.status === 'not_connected' && (
              <Section title="Message Legan from Telegram" description="Link your Telegram account to the Legan bot. Only your linked account can give Legan work.">
                <ol className="ch-steps">
                  <li><Text size="sm" weight="medium" tone="heading">Open @{BOT}</Text><Text size="sm" tone="muted">From the link or the code on the next step.</Text></li>
                  <li><Text size="sm" weight="medium" tone="heading">Press Start</Text><Text size="sm" tone="muted">The bot sends you a 6-digit code.</Text></li>
                  <li><Text size="sm" weight="medium" tone="heading">Enter the code here</Text><Text size="sm" tone="muted">Your account is linked and Legan says hello.</Text></li>
                </ol>
                <div><Button kind="primary" onClick={startTelegramLink}>Connect Telegram</Button></div>
              </Section>
            )}

            {ch.status === 'connecting' && (
              <Section title="Link your account" description="Open the bot, press Start, then enter the code it sends you.">
                <SettingsCard className="ch-linkcard">
                  <BotLink />
                  <CodeEntry />
                </SettingsCard>
              </Section>
            )}

            {connected && (
              <>
                <ErrorCallout kind="telegram" />
                <Section title="Linked account">
                  <SettingsCard flush>
                    <SettingsRow label={'@' + ch.username} description={`${ch.displayName}, linked ${day(ch.linkedAt)}`}
                      control={<Button size="sm" kind="ghost" icon="chPlane" href={BOT_LINK} target="_blank" rel="noreferrer">Open bot</Button>} />
                  </SettingsCard>
                </Section>

                <Section title="Commands" description="Type these in the chat with the bot.">
                  <SettingsCard flush>
                    {COMMANDS.map(c => (
                      <SettingsRow key={c.command} compact label={<InlineCode>{c.command}{c.args && ' ' + c.args}</InlineCode>} description={c.text} />
                    ))}
                  </SettingsCard>
                </Section>

                <RulesSection kind="telegram" />
                <RepliesSection kind="telegram" />
                <DisconnectSection kind="telegram" what={`Legan stops answering @${ch.username} and stops sending updates to Telegram.`} />
              </>
            )}
          </div>
          <TelegramPreviewPanel status={ch.status} code={ch.code} />
        </div>
      </div>
    </ChannelPanel>
  )
}

