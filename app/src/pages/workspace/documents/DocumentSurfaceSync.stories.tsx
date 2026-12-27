import { useEffect, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../../lib/store.ts'
import { remote, startRemote } from '../../../lib/remote/index.ts'
import { standInSync } from '../../../lib/remote/testing/sync.ts'
import { pageParameters } from '../../StoryPage.tsx'
import { DocPage } from './index.ts'
import type { Block } from '../../../../../shared/index.ts'

const meta = {
  title: 'Checks/Document sync',
  id: 'checks-document-sync',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const ID = 'kiosk-plan'
const OURS = 'Open at seven.'
const THEIRS = 'Open at eight.'
const TYPED = ' Bring cups.'
let sync: ReturnType<typeof standInSync> | null = null
let started: string | null = null

const block = (text: string): Block => ({ id: 'plan-1', type: 'p', text })
const stored = () => getState().documents.find(d => d.id === ID)
const textOf = (body: unknown) => ((body ?? []) as { text?: string }[]).map(b => b.text).join('\n').replace(/\u00a0/g, ' ')
const saves = () => sync!.saves.filter(s => s.id === ID)
const versions = (reason: string) => sync!.versions.filter(v => v.id === ID && v.reason === reason)

function Synced() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let live = true
    const stand = standInSync()
    sync = stand
    started = null
    startRemote({ EventSource: stand.EventSource as unknown as NonNullable<Parameters<typeof startRemote>[0]>['EventSource'], leave: () => {}, replaceAddress: () => {}, indexedDB: null, storage: stand.storage as unknown as Storage }).then(result => {
      started = result.state
      if (!live || result.state !== 'signed-in') return
      const me = getState().session.me
      update(s => ({ documents: [{ id: ID, title: 'Kiosk plan', owner: me, pinned: false, body: [block(OURS)], updated: 'Jan 15', group: 'week', touched: Date.now() }, ...s.documents] }))
      setReady(true)
    })
    return () => {
      live = false
      stand.restore()
    }
  }, [])
  if (!ready) return null
  return <div className="story-page" style={{ display: 'flex', flex: 1, height: '100dvh' }}><DocPage documentId={ID} params={{ id: ID }} query={{}} /></div>
}

async function typeAtEnd(canvasElement: HTMLElement) {
  await waitFor(() => expect(started, 'the sync client started signed in').toBe('signed-in'), { timeout: 5000 })
  await waitFor(() => {
    const server = sync!.record('documents', ID)
    expect(server?.data!['viewed'], 'the opened document reached the stand-in server').toBeTruthy()
    expect(remote()!.current('documents', ID).rev, 'the page has the server revision').toBe(server!.rev)
  }, { timeout: 5000 })
  const editable = await waitFor(() => {
    const found = [...canvasElement.querySelectorAll('.ws-editor [data-block]')].find(el => el.textContent === OURS)
    expect(found, 'the editor shows the stored text').toBeTruthy()
    return found
  }, { timeout: 5000 })
  const rev = sync!.record('documents', ID)!.rev
  await userEvent.click(editable!)
  await userEvent.keyboard('{End}' + TYPED)
  return rev
}

export const TypedOverAnotherWritersBody: Story = {
  render: () => <Synced />,
  play: async ({ canvasElement }) => {
    const rev = await typeAtEnd(canvasElement)
    expect(saves(), 'nothing was saved before the other writer').toHaveLength(0)
    expect(remote()!.held('documents', ID), 'the typed text is still buffered').toBeNull()
    expect(sync!.write('documents', ID, { body: [block(THEIRS)] })!.status, 'the other writer saved').toBe('applied')
    await waitFor(() => expect(textOf(stored()?.body), 'their body reached the page').toBe(THEIRS))
    expect(remote()!.held('documents', ID), 'their body arrived while the typed text was still buffered').toBeNull()
    await waitFor(() => expect(versions('conflict'), 'the typed text was kept as a conflict version').toHaveLength(1), { timeout: 8000 })
    expect(textOf(versions('conflict')[0]!.content), 'the conflict version holds the typed text').toBe(OURS + TYPED)
    expect(saves(), 'one save, on the revision the text was typed over').toEqual([{ id: ID, baseRev: rev }])
    expect(textOf(sync!.record('documents', ID)!.data!['body']), 'their body stays on the server').toBe(THEIRS)
  },
}

export const TypedWithNoOtherWriter: Story = {
  render: () => <Synced />,
  play: async ({ canvasElement }) => {
    const rev = await typeAtEnd(canvasElement)
    await waitFor(() => expect(versions('saved'), 'the typed text was saved as a version').toHaveLength(1), { timeout: 8000 })
    expect(textOf(versions('saved')[0]!.content), 'the saved version holds the typed text').toBe(OURS + TYPED)
    expect(saves(), 'one save, on the revision the text was typed over').toEqual([{ id: ID, baseRev: rev }])
    expect(textOf(sync!.record('documents', ID)!.data!['body']), 'the typed text is the server body').toBe(OURS + TYPED)
    expect(versions('conflict'), 'no conflict version').toHaveLength(0)
  },
}

const field = (canvasElement: HTMLElement) => canvasElement.querySelector<HTMLElement>('.ws-editor [data-block="plan-1"]')!
const onDevice = () => Array.from({ length: sync!.storage.length }, (_, i) => String(sync!.storage.getItem(sync!.storage.key(i)!))).join('\n').replace(/\u00a0/g, ' ')

export const TypedWithoutAPause: Story = {
  render: () => <Synced />,
  play: async ({ canvasElement }) => {
    await typeAtEnd(canvasElement)
    const typed: { text: string; at: number }[] = []
    let slowest = 0
    for (let i = 0; i < 40; i++) {
      await userEvent.keyboard(String(i % 10))
      typed.push({ text: textOf([{ text: field(canvasElement).textContent }]), at: Date.now() })
      await new Promise(resolve => setTimeout(resolve, 60))
      const stored = onDevice()
      const first = typed.find(({ text }) => !stored.includes(text))
      slowest = Math.max(slowest, first ? Date.now() - first.at : 0)
    }
    expect(slowest, 'the oldest text that was not on the device yet').toBeLessThan(2000)
    expect(typed.at(-1)!.at - typed[0]!.at, 'the typing went on longer than that').toBeGreaterThan(2000)
    expect(saves(), 'nothing is saved while somebody types').toHaveLength(0)
    const node = document.createTreeWalker(field(canvasElement), NodeFilter.SHOW_TEXT).nextNode()!
    getSelection()!.setBaseAndExtent(node, 5, node, 13)
    await waitFor(() => expect(versions('saved'), 'one version after the typing').toHaveLength(1), { timeout: 8000 })
    expect([node.isConnected, getSelection()!.toString()], 'a selection made before the hand-over stays').toEqual([true, 'at seven'])
    expect(textOf(versions('saved')[0]!.content), 'with all of the text').toBe(typed.at(-1)!.text)
    expect(versions('conflict'), 'no conflict version').toHaveLength(0)
    await waitFor(() => expect(onDevice(), 'the copy on the device goes once the server has the text').not.toContain(TYPED))
  },
}

export const ComposedWhileHandedOver: Story = {
  render: () => <Synced />,
  play: async ({ canvasElement }) => {
    await typeAtEnd(canvasElement)
    await waitFor(() => expect(versions('saved')).toHaveLength(1), { timeout: 8000 })
    const el = field(canvasElement)
    const node = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode() as Text
    const before = node.data
    const steps = ['t', 'ti', 'tie', 'tiê', 'tiên', 'tiêng', 'tiếng']
    let ended = 0
    el.addEventListener('compositionend', () => { ended++ })
    fireEvent.compositionStart(el)
    for (let i = 0; i < 24; i++) {
      const step = steps[Math.min(i, steps.length - 1)]! + (i % 2 && i >= steps.length ? ' ' : '')
      node.data = before + step
      getSelection()!.collapse(node, node.length)
      fireEvent.compositionUpdate(el, { data: step })
      fireEvent.input(el, { isComposing: true, inputType: 'insertCompositionText', data: step })
      await new Promise(resolve => setTimeout(resolve, 70))
      expect([node.isConnected, node.data, getSelection()!.anchorNode, getSelection()!.anchorOffset, ended], 'the composed letters and the caret stay as they are').toEqual([true, before + step, node, node.length, 0])
    }
    expect(textOf(stored()?.body), 'the text was handed over while letters were composed').toContain('tiếng')
    expect(saves(), 'and not saved for it').toHaveLength(1)
    node.data = `${before}tiếng`
    getSelection()!.collapse(node, node.length)
    fireEvent.input(el, { inputType: 'insertCompositionText', data: 'tiếng' })
    fireEvent.compositionEnd(el, { data: 'tiếng' })
    await waitFor(() => expect(textOf(sync!.record('documents', ID)!.data!['body']), 'the server has the composed word').toBe(`${OURS}${TYPED}tiếng`), { timeout: 8000 })
    expect(versions('conflict'), 'no conflict version').toHaveLength(0)
  },
}

export const RefusedTitle: Story = {
  render: () => <Synced />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(sync?.record('documents', ID)?.data!['viewed'], 'the opened document reached the stand-in server').toBeTruthy(), { timeout: 5000 })
    const box = await c.findByRole('textbox', { name: 'Title' })
    const saved = () => sync!.record('documents', ID)!.data!['title']
    sync!.refuseTitles('too_large')
    await userEvent.type(box, ' for March')
    const notice = await c.findByRole('alert')
    await expect(notice).toHaveTextContent('This title isn’t saved, because the document has reached its size limit.')
    await userEvent.tab()
    await waitFor(() => expect(stored()?.title, 'the rest of the page shows the saved title').toBe('Kiosk plan'))
    await expect(box, 'leaving the box keeps the typed title').toHaveValue('Kiosk plan for March')

    sync!.refuseTitles('invalid_mutation')
    await userEvent.click(within(notice).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(c.getByRole('alert')).toHaveTextContent('Couldn’t save this title. Try again in a moment.'))
    sync!.refuseTitles(null)
    await userEvent.click(c.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(saved(), 'trying again sent the typed title').toBe('Kiosk plan for March'))
    await waitFor(() => expect(c.queryByRole('alert')).toBeNull())
    await expect(box).toHaveValue('Kiosk plan for March')

    sync!.refuseTitles('too_large')
    await userEvent.type(box, ' and April')
    await userEvent.click(within(await c.findByRole('alert')).getByRole('button', { name: 'Discard' }))
    await expect(box, 'Discard goes back to the saved title').toHaveValue('Kiosk plan for March')
    await expect(c.queryByRole('alert')).toBeNull()

    await userEvent.type(box, ' and May')
    await expect(await c.findByRole('alert')).toBeVisible()

    sync!.refuseTitles(null)
    await userEvent.click(c.getByRole('button', { name: 'Discard' }))
    await userEvent.click(box)
    await userEvent.paste(' and June'.repeat(60))
    const tooLong = await c.findByRole('alert')
    await expect(tooLong).toHaveTextContent('This title is too long to save. The most is 500 characters.')
    await expect(within(tooLong).queryByRole('button', { name: 'Try again' })).toBeNull()
    await expect(box, 'the typed title stays').toHaveValue('Kiosk plan for March' + ' and June'.repeat(60))
    await expect(saved()).toBe('Kiosk plan for March')
  },
}
