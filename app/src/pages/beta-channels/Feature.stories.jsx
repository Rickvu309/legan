import { useLayoutEffect } from 'react'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState } from '../../lib/store.js'
import { openDialog } from '../../design-system'
import { attachTo, createTaskFrom, setChannel } from './model.js'
import { CreateTaskDialog } from './parts.jsx'
import { AddSenderDialog } from './Setup.jsx'
import { page } from '../StoryPage.jsx'
import feature from './feature.json'

export default {
  title: 'Pages/Features/Channels',
  id: 'pages-feature-beta-channels',
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen', controls: { disable: true }, actions: { disable: true } },
}

// Changes the demo workspace after the story page has reset it, so a state shows without a play test.
function Seed({ run }) {
  useLayoutEffect(() => { run() }, [run])
  return null
}
const seeded = (path, run, opts) => {
  const base = page(path, opts)
  return { render: () => <>{base.render()}<Seed run={run} /></> }
}
const channel = (kind, changes) => () => setChannel(kind, changes)
// Opens a dialog once the overlay host is ready.
const later = fn => () => { setTimeout(fn, 50) }
const heldMessage = () => getState().channelMessages.find(m => m.id === 'msg-108')

const EMAIL_ERROR = {
  status: 'error',
  error: {
    title: 'Replies are bouncing',
    short: 'The last 2 replies to quan@minhcorp.vn came back.',
    text: 'The last 2 replies to quan@minhcorp.vn came back because the mailbox is full. Legan still receives your requests, but updates and results only reach you in the app until this is fixed.',
  },
}
const TELEGRAM_ERROR = {
  status: 'error',
  error: {
    title: 'The Legan bot is blocked',
    short: 'Updates cannot reach @quanvu.',
    text: 'You blocked the Legan bot in Telegram, so updates and results cannot reach @quanvu. Unblock the bot in Telegram, then check again. Results stay saved on each task.',
  },
}

const main = async canvasElement => within(await within(canvasElement).findByRole('main'))

export const Page = {
  ...page(feature.to),
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await c.findByRole('region', { name: 'Needs your confirmation' })
    await expect(c.getByRole('link', { name: /^Email Connected/ })).toBeVisible()
    await userEvent.click(c.getByRole('tab', { name: 'Telegram' }))
    const table = within(c.getByRole('table', { name: 'Messages' }))
    await expect(table.getAllByText('Telegram')).toHaveLength(2)
    await userEvent.click(c.getByRole('tab', { name: /^All/ }))
  },
}

export const Fresh = {
  ...page(feature.to, { fresh: true }),
  name: 'Fresh workspace',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await c.findByRole('heading', { name: 'No messages yet' })
    await expect(c.getAllByText('Not connected')).toHaveLength(2)
    await expect(c.getByRole('button', { name: 'Set up email' })).toBeVisible()
  },
}

export const NeedsAttention = {
  ...seeded(feature.to, () => { setChannel('email', EMAIL_ERROR); setChannel('telegram', TELEGRAM_ERROR) }),
  name: 'Overview, needs attention',
}

export const Email = {
  ...page('/beta/channels/email'),
  name: 'Email, connected',
}

export const EmailResult = {
  ...page('/beta/channels/email?preview=result'),
  name: 'Email, result preview',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await expect(await c.findByText('An Phat agreement.docx')).toBeVisible()
    await userEvent.click(c.getByRole('radio', { name: 'Confirmation' }))
    await waitFor(() => expect(c.queryByText('An Phat agreement.docx')).toBeNull())
  },
}

export const AddSenderOpen = {
  ...seeded('/beta/channels/email', later(() => openDialog(close => <AddSenderDialog close={close} />))),
  name: 'Email, add sender dialog',
}

export const EmailSetupFresh = {
  ...page('/beta/channels/email', { fresh: true }),
  name: 'Email, not connected',
}

export const EmailError = {
  ...seeded('/beta/channels/email', channel('email', EMAIL_ERROR)),
  name: 'Email, replies bouncing',
}

export const Telegram = {
  ...page('/beta/channels/telegram'),
  name: 'Telegram, connected',
}

export const TelegramFresh = {
  ...page('/beta/channels/telegram', { fresh: true }),
  name: 'Telegram, not connected',
}

export const TelegramWaiting = {
  ...seeded('/beta/channels/telegram', () => setChannel('telegram', { status: 'connecting', code: '482915', username: null, linkedAt: null }), { fresh: true }),
  name: 'Telegram, waiting for code',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await expect(await c.findByText('Waiting for code')).toBeVisible()
    await expect(c.getByText(/Your code is 482915/)).toBeVisible()
  },
}

export const TelegramError = {
  ...seeded('/beta/channels/telegram', channel('telegram', TELEGRAM_ERROR)),
  name: 'Telegram, bot blocked',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await expect(await c.findByText('The Legan bot is blocked')).toBeVisible()
  },
}

export const HeldMessage = {
  ...page('/beta/channels/message/msg-108'),
  name: 'Message, held',
}

export const ConfirmDialog = {
  ...seeded('/beta/channels/message/msg-108', later(() => openDialog(close => <CreateTaskDialog close={close} message={heldMessage()} />))),
  name: 'Message, confirm dialog',
}

export const ConfirmedMessage = {
  ...seeded('/beta/channels/message/msg-108', () => createTaskFrom('msg-108', { title: 'Rà soát NDA với đối tác Singapore', allowSender: true })),
  name: 'Message, confirmed into a task',
}

export const MovedMessage = {
  ...seeded('/beta/channels/message/msg-105', () => attachTo('msg-105', { id: 'T-14', title: 'Hợp đồng dịch vụ tư vấn An Phát' })),
  name: 'Message, moved to another task',
}

export const TelegramMessage = {
  ...page('/beta/channels/message/msg-107'),
  name: 'Message, Telegram reply',
}

export const RawMessage = {
  ...page('/beta/channels/message/msg-102?view=raw'),
  name: 'Message, raw source',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await expect(await c.findByText('Email source')).toBeVisible()
    await userEvent.click(c.getByRole('radio', { name: 'Formatted' }))
    await expect(await c.findByRole('article', { name: 'Email' })).toBeVisible()
  },
}

export const IgnoredMessage = {
  ...page('/beta/channels/message/msg-104'),
  name: 'Message, ignored',
}

export const AddSender = {
  ...page('/beta/channels/email'),
  name: 'Test, add an allowed sender',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Add sender' }))
    const d = within(await screen.findByRole('dialog', { name: 'Add allowed sender' }))
    const field = d.getByRole('textbox', { name: 'Email address' })
    await userEvent.type(field, 'quan@minhcorp')
    await userEvent.click(d.getByRole('button', { name: 'Add sender' }))
    await expect(field).toHaveAccessibleDescription('Enter an email address, like name@company.vn.')
    await userEvent.clear(field)
    await userEvent.type(field, 'thao@minhcorp.vn{Enter}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await expect(c.getByText('thao@minhcorp.vn')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Actions for quan.vu@gmail.com' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove sender' }))
    await waitFor(() => expect(c.queryByText('quan.vu@gmail.com')).toBeNull())
  },
}

export const EmailConnect = {
  ...page('/beta/channels/email', { fresh: true }),
  name: 'Test, get an email address',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Get my address' }))
    await expect(await c.findByText('linh@in.legan.app')).toBeVisible()
    await expect(c.getByText('Your account email')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Send test' }))
    await waitFor(() => expect(c.getByRole('button', { name: 'Send test' })).toBeEnabled(), { timeout: 3000 })
  },
}

export const EmailDisconnect = {
  ...page('/beta/channels/email'),
  name: 'Test, disconnect email',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Disconnect' }))
    const d = within(await screen.findByRole('dialog', { name: 'Disconnect email?' }))
    await userEvent.click(d.getByRole('button', { name: 'Disconnect' }))
    await expect(await c.findByText('Not connected')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Get my address' })).toBeVisible()
  },
}

export const TelegramConnect = {
  ...page('/beta/channels/telegram', { fresh: true }),
  name: 'Test, connect Telegram with a code',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Connect Telegram' }))
    const code = await c.findByRole('textbox', { name: 'Code from the bot' })
    await userEvent.type(code, '111111{Enter}')
    await expect(code).toHaveAccessibleDescription('That code does not match. Use the latest code the bot sent.')
    await userEvent.clear(code)
    await userEvent.type(code, '482 915')
    await userEvent.click(c.getByRole('button', { name: 'Link account' }))
    const linked = within(await c.findByRole('region', { name: 'Linked account' }))
    await expect(linked.getByText('@linh')).toBeVisible()
    await expect(c.getByRole('region', { name: 'Commands' })).toBeVisible()
  },
}

export const TelegramDisconnect = {
  ...page('/beta/channels/telegram'),
  name: 'Test, disconnect Telegram',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Disconnect' }))
    const d = within(await screen.findByRole('dialog', { name: 'Disconnect Telegram?' }))
    await userEvent.click(d.getByRole('button', { name: 'Disconnect' }))
    await expect(await c.findByRole('button', { name: 'Connect Telegram' })).toBeVisible()
  },
}

export const ConfirmHeld = {
  ...page('/beta/channels/message/msg-108'),
  name: 'Test, confirm a held message',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await c.findByText('Held for your confirmation')
    // The banner holds the only Create task button on a held message.
    await expect(c.getAllByRole('button', { name: 'Create task' })).toHaveLength(1)
    await userEvent.click(c.getByRole('button', { name: 'Create task' }))
    const d = within(await screen.findByRole('dialog', { name: 'Confirm as a new task' }))
    await expect(d.getByRole('textbox', { name: 'Task title' })).toHaveValue('Nhờ rà soát NDA với đối tác Singapore')
    await userEvent.click(d.getByRole('checkbox', { name: 'Always accept mail from lan.tran.law@gmail.com' }))
    await userEvent.click(d.getByRole('button', { name: 'Create task' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await expect(c.queryByText('Held for your confirmation')).toBeNull()
    await expect(c.getByText('Allowed sender')).toBeVisible()
    await expect(c.getByText('Confirmed by you. Created T-24.')).toBeVisible()
    // The message now belongs to a real task, with the message as its request.
    await userEvent.click(c.getAllByRole('link', { name: /T-24/ })[0])
    const t = await main(canvasElement)
    await expect(await t.findByRole('heading', { name: 'Nhờ rà soát NDA với đối tác Singapore' })).toBeVisible()
    await expect(t.getByText(/Em gửi bản NDA v2 với đối tác Singapore/)).toBeVisible()
  },
}

export const MoveMessage = {
  ...page('/beta/channels/message/msg-105'),
  name: 'Test, move a message to another task',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Add to task' }))
    const menu = within(await screen.findByRole('menu', { name: 'Tasks' }))
    await userEvent.click(menu.getByRole('menuitem', { name: /T-14/ }))
    await expect(await c.findByText('Moved by you to T-14.')).toBeVisible()
    await expect(c.getByRole('link', { name: /T-14/ })).toBeVisible()
  },
}
