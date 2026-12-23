import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Blueprint, Requirement } from '../../../../../shared/index.ts'
import { STORY_NOW, atClock } from '../../../design-system/testing/clock.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import { inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { standIn } from '../api.ts'

const meta = {
  title: 'Pages/Factory blueprints',
  id: 'pages-factory',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const LIST = '/factory/invoices/blueprints'
const now = atClock(STORY_NOW)
const dark = { theme: 'dark' }

const saved = (key: string) => getState().blueprints!.find(b => b.key === key)!
const change = (key: string, fields: Partial<Blueprint>) => patch('blueprints', saved(key).id, fields)
const changeRequirement = (key: string, fields: Partial<Requirement>) => patch('requirements', getState().requirements!.find(r => r.key === key)!.id, fields)
const draft = (fields: Partial<Blueprint> = {}) => () => {
  change('BP-1', { revision: null, revisionMark: null, approved: null, ...fields })
  update(s => ({ factoryRevisions: (s.factoryRevisions ?? []).filter(r => r.of !== 'bpr-1') }))
}
const reworded = () => change('BP-1', { body: saved('BP-1').body.map(b => (b.type === 'p' ? { ...b, text: b.text.replace('three days', 'five days') } : b)) })
const primary = (canvasElement: HTMLElement, name: string) => within(canvasElement).findByRole('button', { name })

const seen = (find: () => HTMLElement) => waitFor(() => expect(find()).toBeVisible())

const withServer = (fields: Partial<typeof standIn>) => () => {
  const before = { ...standIn }
  Object.assign(standIn, fields)
  return () => { Object.assign(standIn, before) }
}

export const BlueprintsList: Story = {
  ...page(LIST, { now }),
  name: 'Blueprints',
  play: async ({ canvasElement }) => {
    const canvas = within(await within(canvasElement).findByRole('main'))
    await seen(() => canvas.getByText('Send reminders from an hourly job'))
    await expect(canvas.getByText('Approved')).toBeVisible()
    await expect(canvas.getByText('Edited since revision 1')).toBeVisible()
  },
}
export const BlueprintsListDark: Story = { ...page(LIST, { now }), name: 'Blueprints, dark', globals: dark }
export const BlueprintsListNarrow: Story = { ...inFrame('pages-factory--blueprints-list-dark', 390, 'Blueprints at 390 px'), name: 'Blueprints, 390 px' }

export const BlueprintsEmpty: Story = {
  ...page(LIST, { now, setup: () => update({ blueprints: [] }) }),
  name: 'Blueprints, none yet',
  play: async ({ canvasElement }) => {
    await seen(() => within(canvasElement).getByText('A blueprint says how a requirement will be built. You approve it before work starts.'))
  },
}

export const BlueprintsBeforeRequirements: Story = {
  ...page('/factory/onboarding/blueprints', { now }),
  name: 'Blueprints, no requirement yet',
  play: async ({ canvasElement }) => {
    await userEvent.click((await within(canvasElement).findAllByRole('button', { name: 'New requirement' }))[0]!)
    await seen(() => screen.getByRole('dialog', { name: 'New requirement' }))
  },
}

export const BlueprintNothingLinked: Story = {
  ...page('/blueprint/BP-1', { now, setup: draft({ requirements: [] }) }),
  name: 'Blueprint, link a requirement',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await primary(canvasElement, 'Approve')).toBeDisabled()
    await expect(canvas.getByText('Link a requirement first.')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Add requirement' }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: /REQ-3/ }))
    await seen(() => canvas.getByText('REQ-3 has no acceptance criteria yet.'))
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: /REQ-3/ }))
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: /REQ-1/ }))
    await userEvent.keyboard('{Escape}')
    await waitFor(async () => expect(await primary(canvasElement, 'Approve')).toBeEnabled())
    await expect(canvas.getByRole('link', { name: /REQ-1/ })).toHaveAttribute('href', expect.stringContaining('/requirement/REQ-1'))
  },
}

export const BlueprintDraft: Story = {
  ...page('/blueprint/BP-1', { now, setup: draft() }),
  name: 'Blueprint, draft',
  play: async ({ canvasElement }) => {
    await expect(await primary(canvasElement, 'Approve')).toBeEnabled()
    await expect(within(canvasElement).getByText('Freezes this blueprint and REQ-1 as they are now.')).toBeVisible()
  },
}
export const BlueprintDraftDark: Story = { ...page('/blueprint/BP-1', { now, setup: draft() }), name: 'Blueprint, draft, dark', globals: dark }
export const BlueprintDraftNarrow: Story = { ...inFrame('pages-factory--blueprint-draft', 390, 'A draft blueprint at 390 px'), name: 'Blueprint, draft, 390 px' }

export const BlueprintApprove: Story = {
  ...page('/blueprint/BP-1', { now, setup: draft() }),
  name: 'Blueprint, approve pressed twice',
  play: async ({ canvasElement }) => {
    await userEvent.dblClick(await primary(canvasElement, 'Approve'))
    await seen(() => screen.getByText('BP-1 approved, revision 1'))
    await seen(() => within(canvasElement).getByText('approved revision 1 with REQ-1 revision 2'))
    await expect(getState().factoryRevisions!.filter(r => r.of === 'bpr-1')).toHaveLength(1)
  },
}

export const BlueprintApproved: Story = {
  ...page('/blueprint/BP-1', { now }),
  name: 'Blueprint, approved',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() => expect(canvas.getAllByText('Approved')[0]).toBeVisible())
    await expect(canvas.queryByRole('button', { name: /^Approve/ })).toBeNull()
  },
}
export const BlueprintApprovedDark: Story = { ...page('/blueprint/BP-1', { now }), name: 'Blueprint, approved, dark', globals: dark }
export const BlueprintApprovedNarrow: Story = { ...inFrame('pages-factory--blueprint-approved-dark', 390, 'An approved blueprint at 390 px'), name: 'Blueprint, approved, 390 px' }

export const BlueprintEdited: Story = {
  ...page('/blueprint/BP-1', { now, setup: reworded }),
  name: 'Blueprint, edited since approval',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await seen(() => canvas.getByText('Work orders keep using revision 2 until you approve again.'))
    await expect(await primary(canvasElement, 'Approve revision 3')).toBeEnabled()
    await userEvent.click(canvas.getByRole('button', { name: 'See changes' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Revisions of BP-1' }))
    await seen(() => dialog.getByText('What changed since revision 2, the approved one.'))
    await seen(() => dialog.getByText('five'))
  },
}
export const BlueprintEditedDark: Story = { ...page('/blueprint/BP-1', { now, setup: reworded }), name: 'Blueprint, edited since approval, dark', globals: dark }
export const BlueprintEditedNarrow: Story = { ...inFrame('pages-factory--blueprint-edited-dark', 390, 'An edited blueprint at 390 px'), name: 'Blueprint, edited since approval, 390 px' }

export const BlueprintRequirementChanged: Story = {
  ...page('/blueprint/BP-2', { now }),
  name: 'Blueprint, its requirement changed',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await seen(() => canvas.getByText(/^REQ-2 changed since you approved this/))
    await userEvent.click(canvas.getByRole('button', { name: 'See changes' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Revisions of REQ-2' }))
    await seen(() => dialog.getByText('A client with no late payment is not on the list.'))
    await userEvent.keyboard('{Escape}')
    await userEvent.click(await primary(canvasElement, 'Approve revision 2'))
    await seen(() => screen.getByText('BP-2 approved, revision 2'))
    await waitFor(() => expect(canvas.queryByText(/changed since you approved this/)).toBeNull())
  },
}

export const BlueprintLinksChanged: Story = {
  ...page('/blueprint/BP-1', { now, setup: () => change('BP-1', { requirements: ['rqm-1', 'rqm-2'] }) }),
  name: 'Blueprint, a requirement added since approval',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await seen(() => canvas.getByText('Added since revision 2'))
    await userEvent.click(canvas.getByRole('button', { name: 'See changes' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Revisions of BP-1' }))
    await seen(() => dialog.getByText('REQ-2 Show which clients pay late, not approved yet'))
  },
}

export const BlueprintChangedMeanwhile: Story = {
  ...page('/blueprint/BP-1', { now, setup: draft(), beforeEach: withServer({ waitMs: 300 }) }),
  name: 'Blueprint, changed while approving',
  play: async ({ canvasElement }) => {
    await userEvent.click(await primary(canvasElement, 'Approve'))
    changeRequirement('REQ-1', { title: 'Remind clients twice' })
    await seen(() => screen.getByText('REQ-1 changed while you were approving. Read it again, then approve.'))
    await seen(() => within(canvasElement).getByRole('link', { name: /Remind clients twice/ }))
    await waitFor(async () => expect(await primary(canvasElement, 'Approve')).toBeEnabled())
  },
}

export const BlueprintUnreachable: Story = {
  ...page('/blueprint/BP-1', { now, setup: draft(), beforeEach: withServer({ reachable: false }) }),
  name: 'Blueprint, Legan can’t be reached',
  play: async ({ canvasElement }) => {
    await userEvent.click(await primary(canvasElement, 'Approve'))
    await seen(() => screen.getByText(/^Legan can’t be reached, so BP-1 may not be approved/))
  },
}

export const BlueprintArchivedRequirement: Story = {
  ...page('/blueprint/BP-1', { now, setup: () => {
    draft()()
    changeRequirement('REQ-1', { archivedAt: '2027-01-12T03:00:00.000Z' })
  } }),
  name: 'Blueprint, linked to an archived requirement',
  play: async ({ canvasElement }) => {
    await seen(() => within(canvasElement).getByText('REQ-1 is archived. Remove the link first.'))
    await expect(await primary(canvasElement, 'Approve')).toBeDisabled()
  },
}

const LONG = 'Quy trình đối chiếu công nợ cho khách hàng doanh nghiệp có vốn đầu tư nước ngoài '.repeat(3).trim()

export const BlueprintWorstCase: Story = {
  ...page('/blueprint/BP-1', { now, setup: () => {
    const first = getState().requirements![0]!
    update({ requirements: Array.from({ length: 50 }, (_, i) => ({ ...first, id: i ? `many-${i}` : first.id, key: `REQ-${i + 1}`, title: i % 2 ? LONG : 'reconcile_'.repeat(20) })) })
    change('BP-1', { title: LONG, requirements: getState().requirements!.map(r => r.id) })
  } }),
  name: 'Blueprint, long text and 50 requirements',
}
export const BlueprintWorstCaseNarrow: Story = { ...inFrame('pages-factory--blueprint-worst-case', 320, 'A long blueprint at 320 px'), name: 'Blueprint, long text, 320 px' }

export const BlueprintNotFound: Story = { ...page('/blueprint/BP-9', { now }), name: 'Blueprint, not found' }

export const NewBlueprintComposer: Story = {
  ...page('/requirement/REQ-1', { now }),
  name: 'New blueprint from a requirement',
  play: async ({ canvasElement }) => {
    await userEvent.click(await primary(canvasElement, 'New blueprint'))
    const dialog = within(await screen.findByRole('dialog', { name: 'New blueprint' }))
    await seen(() => dialog.getByRole('button', { name: 'Requirements: REQ-1' }))
    await userEvent.type(dialog.getByRole('textbox', { name: 'Blueprint title' }), 'Send reminders by text message')
    await userEvent.keyboard('{Meta>}{Enter}{/Meta}')
    await userEvent.click(await screen.findByRole('button', { name: 'View' }))
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('textbox', { name: 'Blueprint title' })).toHaveValue('Send reminders by text message')
    await userEvent.click(canvas.getByRole('link', { name: /REQ-1/ }))
    await waitFor(() => expect(canvas.getAllByText(/Send reminders by text message/)[0]).toBeVisible())
  },
}
