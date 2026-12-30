import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { newRequestId } from '../../../lib/remote/index.ts'
import { navigate } from '../../../lib/router.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { factoryApi, standIn } from '../api.ts'
import { openRevisions } from '../blueprints/Revisions.tsx'
import { keepSpec, keepSpecChange, savedSpecs } from '../demoStore.ts'
import { smallProject } from '../home/storyRecords.ts'
import { editRecord, recordSaved } from '../kit/useEdits.ts'

const meta = { title: 'Pages/Factory text history', id: 'pages-factory-text-history', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta
export default meta

type Story = StoryObj<typeof meta>

const dark = (story: Story): Story => ({ ...story, globals: { theme: 'dark' } })
const NOW = 'Send a reminder before 8:00'
const BEFORE = 'Send a reminder each morning'
const NAME = /^Restore version, Legan’s suggestion/
const EARLIER = /^Restore version, Earlier text/
const REQ = '/requirement/REQ-1'
const AT = '2026-12-15T10:00:00Z'

const request = () => getState().requirements!.find(r => r.key === 'REQ-1')!
const existing = () => getState().blueprints!.find(r => r.key === 'BP-1')!
const setup = () => {
  smallProject()
  savedSpecs.clear()
  patch('requirements', request().id, { title: BEFORE })
}

const resetStandIn = () => {
  const original = { ...standIn }
  return () => Object.assign(standIn, original)
}

const suggested = async () => {
  const { id, project } = request()
  update({ factorySuggestions: [{
    id: 'history-suggestion', project, of: id, kind: 'requirement', session: 'history', run: 'history', why: 'Name the time.', made: null,
    changes: [{ id: 'history-title', state: 'open', part: 'title', before: BEFORE, after: NOW, decidedAt: null }],
    state: 'open', record: null, at: AT, updatedAt: AT, decidedAt: null,
  }] })
  const requestId = newRequestId()
  await factoryApi().decideSuggestions({ requestId, decision: 'accept', items: [{ suggestion: 'history-suggestion' }] })
  return requestId
}

const pane = async (root: Pick<typeof screen, 'findByRole'> = screen) => {
  const beside = within(await root.findByRole('group', { name: 'Beside the text' }))
  await userEvent.click(beside.getByRole('button', { name: 'History' }))
  return within(await root.findByRole('complementary', { name: 'History' }))
}

const read = async (root: Pick<typeof screen, 'findByRole'> = screen, label: RegExp = /^Earlier text/) => {
  const history = await pane(root)
  await userEvent.click(await history.findByRole('button', { name: label }))
  return within(await root.findByRole('dialog', { name: /^History for/ }))
}

export const EarlierText: Story = {
  ...page(REQ, { setup: () => {
    setup()
    const id = request().id
    patch('requirements', id, { revision: null, revisionMark: null })
    update(s => ({ factoryRevisions: s.factoryRevisions!.filter(r => r.of !== id) }))
  } }),
  play: async () => {
    await suggested()
    const id = request().id
    editRecord('requirements', id, { title: 'Written after the suggestion' })
    await recordSaved('requirements', id)
    const history = await pane()
    const earlier = await history.findByRole('button', { name: /^Earlier text/ })
    await expect(earlier).toHaveTextContent(/Kept before the change, /)
    await expect(history.getByRole('button', { name: /^Autosaved/ })).toBeVisible()
    await userEvent.click(earlier)
    const dialog = within(await screen.findByRole('dialog', { name: 'History for REQ-1' }))
    await waitFor(() => expect(dialog.getByRole('option', { name: /Earlier text.*Kept before the change,/ })).toBeVisible())
    await waitFor(() => expect(dialog.getByRole('option', { name: /^Autosaved/ })).toBeVisible())
    await expect(await dialog.findByRole('heading', { name: /Send a reminder/ })).toBeVisible()
    await userEvent.click(await dialog.findByRole('button', { name: EARLIER }))
    await screen.findByText('Version restored')
    await expect(request().title).toBe(BEFORE)
    await expect(request().revision).toBeNull()
    await expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(screen.getByRole('button', { name: /^Restored/ })).toBeVisible())
  },
}
export const EarlierTextDark = dark(EarlierText)

export const EarlierAfterApproval: Story = {
  ...page('/blueprint/BP-1', { setup: () => {
    setup()
    patch('blueprints', existing().id, { title: 'First draft of the blueprint' })
  } }),
  play: async () => {
    const { id } = existing()
    const history = await pane()
    editRecord('blueprints', id, { title: 'Blueprint ready for approval' })
    await recordSaved('blueprints', id)
    await expect(await history.findByRole('button', { name: /^Autosaved/ })).toBeVisible()
    await expect(history.getByRole('button', { name: /^Earlier text/ })).toHaveTextContent(/Kept before the change, /)
    await userEvent.click(await screen.findByRole('button', { name: 'Approve revision 3' }))
    await waitFor(() => expect(existing().approved?.revision).toBe(3))
    await waitFor(() => expect(history.queryByRole('button', { name: /^Autosaved/ })).toBeNull())
    await userEvent.click(history.getByRole('button', { name: /^Earlier text/ }))
    const dialog = within(await screen.findByRole('dialog', { name: 'History for BP-1' }))
    await waitFor(() => expect(dialog.getByRole('option', { name: /Earlier text.*Kept before the change,/ })).toBeVisible())
    await expect(await dialog.findByRole('button', { name: EARLIER })).toBeEnabled()
  },
}
export const EarlierAfterApprovalDark = dark(EarlierAfterApproval)

export const HistoryPaneRows: Story = {
  ...page(REQ, { setup }),
  play: async () => {
    await suggested()
    editRecord('requirements', request().id, { title: 'Written after the suggestion' })
    await recordSaved('requirements', request().id)
    const history = await pane()
    for (const name of [/^Legan’s suggestion/, /^Earlier text/, /^Autosaved/, /^Revision 1/]) {
      await waitFor(() => expect(history.getByRole('button', { name })).toBeVisible())
    }
  },
}

export const AutosaveReplaced: Story = {
  ...page(REQ, { setup }),
  play: async () => {
    const original = request()
    const draft = { ...original, title: 'Shown autosave' }
    const newer = { ...draft, title: 'Newer autosave' }
    keepSpec(draft, 'saved')
    const dialog = await read(screen, /^Autosaved/)
    const name = /^Restore version, Autosaved/
    const button = await dialog.findByRole('button', { name })
    const changed = keepSpecChange(draft, newer, 'saved')
    await expect(changed?.n).toBe(1)
    await userEvent.click(button)
    const message = 'This version changed since you opened it. Read it again, then restore.'
    await waitFor(() => expect(dialog.getByText(message)).toHaveFocus())
    await expect(request().title).toBe(original.title)
    await waitFor(() => expect(dialog.getByRole('heading', { name: /Newer autosave/ })).toBeVisible())
    await userEvent.click(await dialog.findByRole('button', { name }))
    await screen.findByText('Version restored')
    await expect(request().title).toBe(newer.title)
  },
}

export const CloseDuringSave: Story = {
  ...page(REQ, { setup, beforeEach: resetStandIn }),
  play: async () => {
    await suggested()
    const dialog = await read()
    standIn.waitMs = 500
    editRecord('requirements', request().id, { title: 'Save before closing' })
    await userEvent.click(await dialog.findByRole('button', { name: EARLIER }))
    await userEvent.click(dialog.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await recordSaved('requirements', request().id)
    await expect(request().title).toBe('Save before closing')
    await expect(screen.queryByText('Version restored')).toBeNull()
    standIn.waitMs = 0
    await userEvent.click(screen.getByRole('button', { name: 'History' }))
    const reopened = await read()
    const restore = await reopened.findByRole('button', { name: EARLIER })
    standIn.waitMs = 500
    await userEvent.click(restore)
    await userEvent.click(reopened.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(request().title).toBe(BEFORE))
    await expect(screen.queryByText('Version restored')).toBeNull()
  },
}

export const SaveFirst: Story = {
  ...page(REQ, { setup, beforeEach: resetStandIn }),
  play: async () => {
    await suggested()
    const dialog = await read()
    const restore = await dialog.findByRole('button', { name: EARLIER })
    standIn.waitMs = 350
    editRecord('requirements', request().id, { title: 'My latest edit' })
    await userEvent.dblClick(restore)
    await expect(restore).toBeDisabled()
    await expect(restore).toHaveAttribute('aria-busy', 'true')
    await screen.findByText('Version restored')
    const { versions } = await factoryApi().versions(request().id)
    await expect(versions.filter(v => v.reason === 'restore')).toHaveLength(1)
    await expect(versions.find(v => v.reason === 'saved' && v.title === 'My latest edit')).toBeDefined()
  },
}
export const SaveFirstDark = dark(SaveFirst)

export const SaveRefused: Story = {
  ...page(REQ, { setup, beforeEach: resetStandIn }),
  play: async () => {
    await suggested()
    const dialog = await read()
    const restore = await dialog.findByRole('button', { name: EARLIER })
    standIn.refusesEdits = true
    editRecord('requirements', request().id, { title: 'My unsaved edit' })
    await userEvent.click(restore)
    await expect(await dialog.findByText('Save your latest edits before restoring.')).toBeVisible()
    await expect(request().title).toBe(NOW)
    await expect(savedSpecs.get(request().id)?.map(v => v.reason)).toEqual(['suggestion', 'before'])
  },
}
export const SaveRefusedDark = dark(SaveRefused)

export const TextChanged: Story = {
  ...page(REQ, { setup, beforeEach: resetStandIn }),
  play: async () => {
    await suggested()
    const dialog = await read()
    const restore = await dialog.findByRole('button', { name: EARLIER })
    standIn.waitMs = 400
    await userEvent.click(restore)
    patch('requirements', request().id, { title: 'Edited elsewhere' })
    await expect(await dialog.findByText('The text changed just now. Read it again, then restore.')).toBeVisible()
    await expect(dialog.getByRole('heading', { name: /Edited elsewhere/ })).toBeVisible()
    await userEvent.click(restore)
    await screen.findByText('Version restored')
  },
}
export const TextChangedDark = dark(TextChanged)

export const AnswerLost: Story = {
  ...page(REQ, { setup, beforeEach: resetStandIn }),
  play: async () => {
    await suggested()
    const dialog = await read()
    const restore = await dialog.findByRole('button', { name: EARLIER })
    standIn.losesAnswers = true
    await userEvent.click(restore)
    await expect(await dialog.findByText('No answer from Legan. Try again.')).toBeVisible()
    await expect(request().title).toBe(BEFORE)
    await userEvent.click(dialog.getByRole('option', { name: /^Legan’s suggestion/ }))
    standIn.reachable = false
    await userEvent.click(await dialog.findByRole('button', { name: NAME }))
    await waitFor(() => expect(dialog.getByText('No answer from Legan. Try again.')).toBeVisible())
    standIn.reachable = true
    standIn.losesAnswers = false
    await userEvent.click(dialog.getByRole('option', { name: /^Earlier text/ }))
    await userEvent.click(await dialog.findByRole('button', { name: EARLIER }))
    await screen.findByText('Version restored')
    await expect(savedSpecs.get(request().id)?.filter(v => v.reason === 'restore')).toHaveLength(1)
  },
}
export const AnswerLostDark = dark(AnswerLost)

export const Offline: Story = {
  ...page(REQ, { setup, beforeEach: resetStandIn }),
  play: async () => {
    await suggested()
    standIn.reachable = false
    const history = await pane()
    await expect(await history.findByRole('button', { name: /^Revision 1/ })).toBeVisible()
    await expect(await history.findByText('Couldn’t load saved versions.')).toBeVisible()
    standIn.reachable = true
    await userEvent.click(history.getByRole('button', { name: 'Try again' }))
    await expect(await history.findByRole('button', { name: /^Legan’s suggestion/ })).toBeVisible()
  },
}
export const OfflineDark = dark(Offline)

export const TextDidNotLoad: Story = {
  ...page(REQ, { setup, beforeEach: resetStandIn }),
  play: async () => {
    const history = await pane()
    const revision = await history.findByRole('button', { name: /^Revision 1/ })
    standIn.reachable = false
    await userEvent.click(revision)
    const dialog = within(await screen.findByRole('dialog', { name: 'History for REQ-1' }))
    const error = within(await dialog.findByRole('alert'))
    await expect(error.getByText('This revision didn’t load.')).toBeVisible()
    standIn.reachable = true
    await userEvent.click(error.getByRole('button', { name: 'Try again' }))
    await expect(await dialog.findByRole('button', { name: 'Restore version, Revision 1' })).toBeEnabled()
    await waitFor(() => expect(dialog.getByText(/takes out 1 criterion/)).toBeVisible())
  },
}
export const TextDidNotLoadDark = dark(TextDidNotLoad)

export const SameTextAfterUndo: Story = {
  ...page(REQ, { setup }),
  play: async () => {
    const decision = await suggested()
    await factoryApi().undoSuggestions({ decision, requestId: newRequestId() })
    const dialog = await read()
    await expect(await dialog.findByRole('button', { name: EARLIER })).toBeDisabled()
    await expect(dialog.getByText('This version has the same text as now.', { exact: false })).toBeVisible()
    await expect(dialog.getByRole('option', { name: /^Suggestion undone/ })).toBeVisible()
  },
}
export const SameTextAfterUndoDark = dark(SameTextAfterUndo)

export const Archived: Story = {
  ...page(REQ, { setup }),
  play: async () => {
    await suggested()
    patch('requirements', request().id, { archivedAt: AT })
    const dialog = await read()
    await expect(await dialog.findByRole('heading', { name: /Send a reminder/ })).toBeVisible()
    await expect(dialog.queryByRole('button', { name: /^Restore/ })).toBeNull()
  },
}
export const ArchivedDark = dark(Archived)

export const Untitled: Story = {
  ...page(REQ, { setup: () => {
    setup()
    const record = request()
    keepSpec({ ...record, title: '', body: [] }, 'suggestion')
  } }),
  play: async () => {
    const dialog = await read(screen, /^Legan’s suggestion/)
    await expect(await dialog.findByRole('heading', { name: 'Untitled' })).toBeVisible()
    await userEvent.click(await dialog.findByRole('button', { name: NAME }))
    await screen.findByText('Version restored')
    await expect(request().title).toBe(BEFORE)
    await expect(request().body).toEqual([])
  },
}
export const UntitledDark = dark(Untitled)

export const LinksStay: Story = {
  ...page('/blueprint/BP-1', { setup: () => {
    setup()
    const blueprint = existing()
    const first = getState().factoryRevisions!.find(one => one.of === blueprint.id && one.n === 1)!
    patch('blueprints', blueprint.id, { title: 'Edited blueprint', requirements: [], revision: 1, approved: { ...blueprint.approved!, revision: 1, requirements: first.requirements } })
    const order = getState().workOrders!.find(w => w.key === 'WO-1')!
    patch('workOrders', order.id, { pins: { ...order.pins!, blueprint: { id: blueprint.id, revision: 1 } } })
  } }),
  play: async () => {
    const dialog = await read(screen, /^Revision 1/)
    await expect(await dialog.findByText(/Work orders keep the revisions they use now. Linked requirements stay as they are./)).toBeVisible()
    await userEvent.click(dialog.getByRole('button', { name: 'Restore version, Revision 1' }))
    await screen.findByText('Version restored')
    await expect(existing().requirements).toEqual([])
    await expect(getState().workOrders!.find(w => w.key === 'WO-1')!.pins?.blueprint.revision).toBe(1)
  },
}
export const LinksStayDark = dark(LinksStay)

export const ManyVersions: Story = {
  ...page(REQ, { setup: () => {
    setup()
    const record = request()
    const author = { ...getState().people[0]!, id: 'history-writer', name: 'Riley' }
    update(s => ({ people: [...s.people, author] }))
    for (let n = 1; n <= 200; n++) keepSpec({ ...record, title: `Earlier text ${n}` }, n > 198 ? 'saved' : 'suggestion', { at: new Date(Date.parse(AT) + n * 1000).toISOString() })
    for (const version of savedSpecs.get(record.id)!) version.by = author.id
  } }),
  play: async () => {
    const history = await pane()
    await expect(await history.findByRole('button', { name: /^Autosaved/ })).toHaveTextContent('Riley')
    await expect(history.getAllByRole('button', { name: /^Autosaved/ })).toHaveLength(1)
    await expect(history.getByRole('button', { name: 'See all versions' })).toBeEnabled()
    await userEvent.click(history.getByRole('button', { name: /^Autosaved/ }))
    const dialog = within(await screen.findByRole('dialog', { name: /^History for/ }))
    const grouped = await dialog.findByRole('option', { name: /Autosaved.*Show all 2/ })
    await expect(dialog.getAllByRole('option')).toHaveLength(20)
    await userEvent.click(grouped)
    await expect(dialog.getAllByRole('option', { name: /^Autosaved/ })).toHaveLength(2)
    await userEvent.click(dialog.getByRole('button', { name: 'Show more' }))
    await expect(dialog.getAllByRole('option')).toHaveLength(40)
    await userEvent.click(dialog.getByRole('button', { name: 'Show more' }))
    const loaded = dialog.getAllByRole('option').length
    await expect(loaded).toBeLessThan(60)
    await userEvent.click(dialog.getByRole('button', { name: 'Show more' }))
    await waitFor(() => expect(dialog.getAllByRole('option')).toHaveLength(60))
    const last = dialog.getAllByRole('option').at(-1)!
    await userEvent.click(last)
    const name = last.textContent!
    keepSpec(request(), 'restore')
    patch('requirements', request().id, { title: 'Edited while looking at history' })
    await dialog.findByRole('option', { name: /^Restored/ })
    await expect(dialog.getByRole('option', { selected: true })).toHaveTextContent(name)
  },
}
export const ManyVersionsDark = dark(ManyVersions)

export const RefreshAcrossPages: Story = {
  ...page(REQ, { setup: () => {
    setup()
    for (let n = 1; n <= 60; n++) keepSpec({ ...request(), title: `Earlier text ${n}` }, 'suggestion', { at: new Date(Date.parse(AT) + n * 60_000).toISOString() })
  } }),
  play: async () => {
    await screen.findByRole('textbox', { name: 'Requirement title' })
    openRevisions(request(), { initial: 'v45' })
    const dialog = within(await screen.findByRole('dialog', { name: 'History for REQ-1' }))
    await waitFor(() => expect(dialog.getByRole('heading', { name: 'Earlier text 45' })).toBeVisible())
    for (let page = 0; page < 3; page++) await userEvent.click(dialog.getByRole('button', { name: 'Show more' }))
    await waitFor(() => expect(dialog.getAllByRole('option', { name: /^Legan’s suggestion/ })).toHaveLength(60))
    for (let n = 61; n <= 115; n++) keepSpec({ ...request(), title: `Earlier text ${n}` }, 'suggestion', { at: new Date(Date.parse(AT) + n * 60_000).toISOString() })
    patch('requirements', request().id, { title: 'Edited while reading older pages' })
    await waitFor(() => expect(dialog.getAllByRole('option', { name: /^Legan’s suggestion/ }).length).toBeGreaterThan(60))
    for (let more = dialog.queryByRole('button', { name: 'Show more' }); more; more = dialog.queryByRole('button', { name: 'Show more' })) {
      await userEvent.click(more)
    }
    await expect(dialog.getAllByRole('option', { name: /^Legan’s suggestion/ })).toHaveLength(115)
    await expect(dialog.getByRole('heading', { name: 'Earlier text 45' })).toBeVisible()
  },
}

export const LeaveDuringRestore: Story = {
  ...page(REQ, { setup, beforeEach: resetStandIn }),
  play: async () => {
    await suggested()
    const dialog = await read()
    const restore = await dialog.findByRole('button', { name: EARLIER })
    standIn.waitMs = 600
    const id = request().id
    editRecord('requirements', id, { title: 'Save before leaving' })
    await userEvent.click(restore)
    navigate('/blueprint/BP-1', { replace: true })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'History for REQ-1' })).toBeNull())
    await recordSaved('requirements', id)
    await expect(request().title).toBe('Save before leaving')
    await expect(screen.queryByText('Version restored')).toBeNull()
  },
}

export const VersionOutsideList: Story = {
  ...page('/blueprint/BP-1', { setup }),
  play: async () => {
    await screen.findByRole('textbox', { name: 'Blueprint title' })
    const blueprint = existing()
    const saved = keepSpec(blueprint, 'saved')
    await expect((await factoryApi().versions(blueprint.id)).versions).toEqual([])
    openRevisions(blueprint, { initial: `v${saved.n}` })
    const dialog = within(await screen.findByRole('dialog', { name: 'History for BP-1' }))
    await waitFor(() => expect(dialog.getByRole('option', { selected: true })).toHaveTextContent('Saved version'))
    await waitFor(() => expect(dialog.getByRole('heading', { name: blueprint.title })).toBeVisible())
    await userEvent.click(dialog.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    openRevisions(blueprint, { initial: 'v999' })
    const missing = within(await screen.findByRole('dialog', { name: 'History for BP-1' }))
    await waitFor(() => expect(missing.getByText('This version didn’t load.')).toBeVisible())
  },
}

export const Keyboard: Story = {
  ...page(REQ, { setup: () => {
    setup()
    keepSpec({ ...request(), title: 'a'.repeat(400) }, 'suggestion')
  } }),
  play: async () => {
    const dialog = await read(screen, /^Legan’s suggestion/)
    const version = await dialog.findByRole('option', { name: /^Legan’s suggestion/ })
    version.focus()
    await userEvent.keyboard('{ArrowUp}')
    await waitFor(() => expect(dialog.getByRole('option', { name: /^Now/ })).toHaveFocus())
    await userEvent.keyboard('{ArrowDown}')
    await waitFor(() => expect(version).toHaveFocus())
    await expect(await dialog.findByRole('button', { name: NAME })).toBeVisible()
  },
}
export const KeyboardDark = dark(Keyboard)

const phone = (id: string): Story => ({
  ...inFrame(id, 320, 'History at 320 pixels'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, id, doc => doc.querySelector('[role=dialog]'))
    const dialog = within(await within(doc.body).findByRole('dialog', { name: 'History for REQ-1' }))
    const restore = await dialog.findByRole('button', { name: NAME })
    await expect(restore.getBoundingClientRect().right).toBeLessThanOrEqual(320)
    await expect(restore.getBoundingClientRect().left).toBeGreaterThanOrEqual(0)
  },
})

export const Phone = phone('pages-factory-text-history--keyboard')
export const PhoneDark = dark(phone('pages-factory-text-history--keyboard-dark'))
