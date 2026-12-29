import { useEffect, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { OverlayHost } from '../../../design-system/index.ts'
import { startRemote } from '../../../lib/remote/index.ts'
import { standInSync } from '../../../lib/remote/testing/sync.ts'
import { getState } from '../../../lib/store.ts'
import { pageParameters } from '../../StoryPage.tsx'
import { downloadFile } from './downloadFile.ts'
import { DocPage } from './index.ts'

const meta = {
  title: 'Checks/Refused edits',
  id: 'checks-refused-edits',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const id = 'opening-plan'
const title = 'Opening plan'
const reason = 'This document is too large to save.'
const body = (text: string) => [{ id: 'hours', type: 'p', text }]
const saved = body('Open at seven')
const draft = 'Open at eight.'
const picture = { id: 'map', type: 'picture', file: 'map' }
const partial = 'Only the text was copied, not pictures or layout.'
const discard = 'Discard changes'
const copy = 'Copy text'
const earlier = (why = reason) => `An earlier edit of “${title}” wasn’t saved. ${why}`
const timeout = { timeout: 8000 }
const storageKey = 'legan.drafts.documents.acct_story'
let server: ReturnType<typeof standInSync>

type Setup = { name?: string; own?: boolean; copies?: { content: object; reason?: string }[]; full?: boolean; denied?: boolean; refuse?: boolean | 'forbidden'; why?: string }

function Page({ setup }: { setup: Setup }) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const data = { title: setup.name ?? title, owner: getState().session.me, body: saved, pinned: false, updated: 'Jan 15', group: 'week', touched: Date.now() }
    const stand = standInSync({ records: [{ collection: 'documents', id, data }] })
    server = stand
    const { storage } = stand
    const entries = setup.own ? [{ content: { body: body(draft) }, reason: setup.why }] : setup.copies ?? []
    if (entries.length) storage.setItem(storageKey, JSON.stringify(Object.fromEntries(entries.map((entry, at) => {
      const requestId = 'edit-' + at
      return [setup.own ? id : id + '\n' + requestId, { requestId, at: at + 1, baseRev: 1, base: [{ body: saved }], content: entry.content, refused: entry.reason ?? reason }]
    }))))
    if (setup.full || setup.denied) {
      const write = storage.setItem
      storage.setItem = (key, value) => {
        if (key.startsWith(storageKey)) throw setup.denied ? new DOMException('Denied', 'SecurityError') : new DOMException('Full', 'QuotaExceededError')
        return write(key, value)
      }
    }
    if (setup.refuse) {
      const send = globalThis.fetch
      const denied = setup.refuse === 'forbidden'
      globalThis.fetch = async (url, init) => String(url).endsWith(`/documents/${id}/save`)
        ? denied
          ? Response.json({ error: { code: 'forbidden', message: 'Not allowed.' } }, { status: 400 })
          : Response.json({ error: { code: 'too_large', message: reason } }, { status: 413 })
        : send(url, init)
    }
    let live = true
    const started = startRemote({
      EventSource: stand.EventSource as unknown as NonNullable<Parameters<typeof startRemote>[0]>['EventSource'],
      storage: {
        get length() { return storage.length },
        key: storage.key, getItem: key => storage.getItem(key) ?? null, setItem: storage.setItem, removeItem: storage.removeItem,
      },
      indexedDB: null, locks: null, handover: null, channel: () => null, leave: () => {}, replaceAddress: () => {},
    })
    void started.then(result => { if (live && result.state === 'signed-in') setReady(true) })
    return () => {
      live = false
      stand.restore()
      void started.then(result => { if (result.state === 'signed-in') result.client.stop() })
    }
  }, [setup])
  return <OverlayHost>{ready && <div className="story-page" style={{ display: 'flex', flex: 1, height: '100dvh' }}><DocPage documentId={id} params={{ id }} query={{}} /></div>}</OverlayHost>
}

const page = (setup: Setup) => () => <Page setup={setup} />
const action = (name: string) => screen.findByRole('button', { name }, timeout)
const notice = (message: string) => screen.findByText(message, { selector: '.toast span' }, timeout)

const seen = (element: HTMLElement) => waitFor(() => expect(element).toBeVisible())

async function edit() {
  const field = await screen.findByRole('textbox', { name: 'Text' }, timeout)
  await userEvent.click(field)
  await userEvent.keyboard('{End}!')
  return field
}

async function withClipboard(text: string, work: (written: () => string) => Promise<void>) {
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  const command = Object.getOwnPropertyDescriptor(document, 'execCommand')
  let written = ''
  try {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (value: string) => {
      if (!text) throw new DOMException('Denied', 'NotAllowedError')
      written = value
    } } })
    Object.defineProperty(document, 'execCommand', { configurable: true, value: () => false })
    await work(() => written)
  } finally {
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
    else Reflect.deleteProperty(navigator, 'clipboard')
    if (command) Object.defineProperty(document, 'execCommand', command)
    else Reflect.deleteProperty(document, 'execCommand')
  }
}

const copyFrom = (button: HTMLElement, text: string, message: string) => withClipboard(text, async written => {
  await userEvent.click(button)
  await waitFor(() => expect(button).not.toBeInTheDocument())
  await seen(await notice(message))
  expect(written()).toBe(text)
})

export const ShorterTextSaves: Story = {
  render: page({ own: true }),
  play: async () => {
    const message = await notice(`“${title}” wasn’t saved. ${reason}`)
    await seen(await action(discard))
    const field = await screen.findByRole('textbox', { name: 'Text' })
    await waitFor(() => expect(field).toHaveTextContent(draft))
    await userEvent.click(field)
    await userEvent.keyboard('{End}{Backspace}')
    await waitFor(() => expect(server.record('documents', id)?.data?.['body']).toMatchObject([{ text: 'Open at eight' }]), timeout)
    await waitFor(() => expect(message).not.toBeInTheDocument())
  },
}

const first = { content: { body: body(draft) } }
const later = 'The document has too many blocks.'

export const EarlierCopiesStaySeparate: Story = {
  render: page({ copies: [first, { content: { body: body('Open at nine.') }, reason: later }] }),
  play: async () => {
    const older = await notice(earlier())
    const newer = await notice(earlier(later))
    await copyFrom(within(older.closest<HTMLElement>('.toast')!).getByRole('button', { name: copy }), draft, 'Text copied')
    await userEvent.click(await action(discard))
    await waitFor(() => expect(screen.queryByText('Text copied')).toBeNull())
    const { storage } = server
    const kept = Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter(key => key?.startsWith(storageKey)).map(key => storage.getItem(key!)).join('')
    expect(kept).not.toContain(draft)
    expect(kept).toContain('Open at nine.')
    await seen(newer)
    await copyFrom(await action(copy), 'Open at nine.', 'Text copied')
    await seen(await action(discard))
  },
}

export const CopiedTextCanBeDiscarded: Story = {
  render: page({ copies: [first] }),
  play: async () => {
    await copyFrom(await action(copy), draft, 'Text copied')
    await seen(await action(discard))
  },
}

export const CopyCanBeTriedAgain: Story = {
  render: page({ copies: [first] }),
  play: async () => {
    await withClipboard('', async () => {
      await userEvent.click(await action(copy))
      const dialog = within(await screen.findByRole('dialog', { name: 'Couldn’t copy. Select the text instead.' }))
      const field = dialog.getByRole<HTMLTextAreaElement>('textbox', { name: 'Earlier edit' })
      await waitFor(() => expect(field).toHaveFocus())
      expect(field).toHaveValue(draft)
      expect(field.value.slice(field.selectionStart, field.selectionEnd)).toBe(draft)
      await seen(dialog.getByRole('button', { name: discard }))
      await userEvent.keyboard('{Escape}')
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await seen(await notice(earlier()))
    await seen(await action(copy))
  },
}

const textOnly = (content: object): Story => ({
  render: page({ copies: [{ content }] }),
  play: async () => {
    await copyFrom(await action(copy), draft, partial)
    await seen(await action(discard))
  },
})

export const TextWithoutPictures = textOnly({ body: [...body(draft), picture] })
export const TextWithoutSlideLayout = textOnly({ slides: [{ id: 'first', title: draft, layout: 'title' }] })

export const PictureAloneCanBeDiscarded: Story = {
  render: page({ copies: [{ content: { body: [picture] } }] }),
  play: async () => {
    await seen(await notice(earlier()))
    await seen(await action(discard))
    expect(screen.queryByRole('button', { name: copy })).toBeNull()
  },
}

const warnsUntilSaved = (setup: Setup, why: string): Story => ({
  render: page(setup),
  play: async () => {
    await edit()
    const warning = await notice(`${why} Keep this page open until “${title}” is saved.`)
    await userEvent.hover(warning)
    await waitFor(() => expect(server.record('documents', id)?.data?.['body']).toMatchObject([{ text: 'Open at seven!' }]), timeout)
    await seen(warning)
  },
})

export const FullStorageNamesTheDocument = warnsUntilSaved({ full: true }, 'This browser’s storage is full.')
export const DeniedStorageNamesTheDocument = warnsUntilSaved({ denied: true }, 'Legan can’t keep your edits in this browser.')

export const KeyboardReturnsToText: Story = {
  render: page({ refuse: true }),
  play: async () => {
    const field = await edit()
    const button = await action(discard)
    await expect(field).toHaveFocus()
    for (let i = 0; i < 30 && document.activeElement !== button; i++) await userEvent.tab()
    await expect(button).toHaveFocus()
    await userEvent.tab()
    await expect(await action('Dismiss notification')).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect(field).toHaveFocus()
    await waitFor(() => expect(button).not.toBeInTheDocument())
  },
}

const longTitle = 'Kế hoạch mở cửa các điểm bán hàng tại khu vực phía Nam trong dịp Tết Nguyên đán và lịch trực của từng cửa hàng'
const longReason = 'This document is too large to save. Shorten the text or move some sections to another document, then try again.'

export const LongTitleAndReasonFit: Story = {
  render: page({ own: true, name: longTitle, why: longReason }),
  play: async () => {
    const message = await notice(`“${longTitle}” wasn’t saved. ${longReason}`)
    const box = message.closest<HTMLElement>('.toast')!
    await seen(await action(discard))
    const fits = () => waitFor(() => {
      const bounds = box.getBoundingClientRect()
      expect(bounds.left).toBeGreaterThanOrEqual(0)
      expect(bounds.right).toBeLessThanOrEqual(window.innerWidth)
      expect(bounds.top).toBeGreaterThanOrEqual(0)
      expect(bounds.bottom).toBeLessThanOrEqual(window.innerHeight)
      expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth)
      expect(message.scrollWidth).toBeLessThanOrEqual(message.clientWidth)
      expect(message.scrollHeight).toBeLessThanOrEqual(message.clientHeight)
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth)
    })
    await fits()
    const stack = box.parentElement!
    stack.style.setProperty('--toast-room', '320px')
    try {
      await fits()
      expect(box.clientWidth).toBeLessThanOrEqual(320)
    } finally {
      stack.style.removeProperty('--toast-room')
    }
  },
}

async function askToDownload() {
  const field = await edit()
  await notice(`“${title}” wasn’t saved. Not allowed.`)
  void downloadFile(id, undefined, 'docx')
  const dialog = await screen.findByRole('dialog', { name: 'Download without your unsaved changes?' }, timeout)
  await seen(within(dialog).getByText('They stay on this page, but won’t be in the file.'))
  return { field, dialog }
}

export const DownloadAsksFirst: Story = {
  render: page({ refuse: 'forbidden' }),
  play: async () => {
    const { dialog } = await askToDownload()
    for (const name of ['Cancel', 'Download']) await seen(within(dialog).getByRole('button', { name }))
  },
}

export const DownloadWithoutUnsavedChanges: Story = {
  render: page({ refuse: 'forbidden' }),
  play: async () => {
    const { field, dialog } = await askToDownload()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    await expect(field).toHaveTextContent('Open at seven!')
  },
}
