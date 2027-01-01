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

export const BlueprintsEmpty: Story = {
  ...page(LIST, { now, setup: () => update({ blueprints: [] }) }),
  name: 'Blueprints, none yet',
  play: async ({ canvasElement }) => {
    await seen(() => within(canvasElement).getByRole('heading', { name: 'No blueprints yet' }))
  },
}

export const BlueprintNothingLinked: Story = {
  ...page('/blueprint/BP-1', { now, setup: draft({ requirements: [] }) }),
  name: 'Blueprint, link a requirement',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await primary(canvasElement, 'Approve')).toHaveAttribute('aria-disabled', 'true')
    await expect(canvas.getByText('Link a requirement first.')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Add requirement' }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: /REQ-3/ }))
    await seen(() => canvas.getByText('REQ-3 has no acceptance criteria yet.'))
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: /REQ-3/ }))
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: /REQ-1 / }))
    await userEvent.keyboard('{Escape}')
    await waitFor(async () => expect(await primary(canvasElement, 'Approve')).toBeEnabled())
    await expect(canvas.getByRole('link', { name: /REQ-1/ })).toHaveAttribute('href', expect.stringContaining('/requirement/REQ-1'))
  },
}

const reminder = (empty: boolean) => `<!doctype html><html data-design><head><title>Payment reminders / ${empty ? 'Empty' : 'Scheduled'}</title>
<style>
body{margin:0;padding:24px;background:#f5f6fa;font:14px system-ui;color:#20283b}
main{max-width:680px;margin:auto;border:1px solid #e0e5ef;border-radius:14px;background:white;padding:24px}
h2{margin:0 0 6px;font-size:19px}p{margin:0 0 22px;color:#606b81}
section{border-top:1px solid #edf0f5;padding:16px 0;display:flex;align-items:center;justify-content:space-between;gap:12px}
small{display:block;color:#606b81;margin-top:4px}span{background:#e1f6ef;color:#09634e;border-radius:16px;padding:4px 10px;font-size:12px}
</style></head><body><main><h2>Payment reminders</h2><p>Three days before each invoice is due</p>
${empty ? '<section>No reminders scheduled</section>' : '<section><div>Northwind Studio<small>INV-1042, Jan 12</small></div><span>Scheduled</span></section><section><div>Maple Press<small>INV-1043, Jan 14</small></div><span>Scheduled</span></section>'}
</main></body></html>`

export const BlueprintDraft: Story = {
  ...page('/blueprint/BP-1', { now, setup: draft({ body: [
    { id: 'intro', type: 'p', text: 'Show finance which reminders the hourly job will send next.' },
    { id: 'scheduled', type: 'code', text: reminder(false) },
    { id: 'empty', type: 'code', text: reminder(true) },
  ] }) }),
  name: 'Blueprint, draft',
  play: async ({ canvasElement }) => {
    await expect(await primary(canvasElement, 'Approve')).toBeEnabled()
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Freezes this blueprint and REQ-1 as they are now.')).toBeVisible()
    await expect(canvas.getByRole('img', { name: /Northwind Studio INV-1042, Jan 12 Scheduled/ })).toBeVisible()
    const frame = canvas.getByTitle('Payment reminders / Scheduled') as HTMLIFrameElement
    await waitFor(() => expect(frame.contentDocument?.body.textContent).toContain('Northwind Studio'))
    await userEvent.click(canvas.getAllByRole('button', { name: 'Open full size' })[0]!)
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Payment reminders / Scheduled' })).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await userEvent.click(canvas.getAllByRole('button', { name: 'Code' })[0]!)
    await expect(canvas.getByRole('textbox', { name: 'Code' })).toHaveTextContent('INV-1042')
    await userEvent.click(canvas.getByRole('button', { name: 'Preview' }))
  },
}
const FILES = 'Change src/reminders/job.ts and app/(portal)/clients/[id]/page.tsx, add src/reminders/quiet-hours.ts (new), read src/reminders/holidays.ts and keep docs/reminders.md.'
const looked = (files: NonNullable<Blueprint['read']>['files']) => draft({
  body: [{ id: 'files', type: 'p', text: FILES }],
  read: { repository: 'github.com/kestrel/portal', commit: '4f2c9a1'.padEnd(40, '0'), files },
})
const LOOKED = looked([{ path: 'src/reminders/job.ts', mark: 'there' }, { path: 'app/(portal)/clients/[id]/page.tsx', mark: 'there' }, { path: 'src/reminders/quiet-hours.ts', mark: 'new' }, { path: 'src/reminders/holidays.ts', mark: 'not_found' }])

export const BlueprintNamesFiles: Story = {
  ...page('/blueprint/BP-1', { now, setup: LOOKED }),
  name: 'Blueprint, the files it names are there, new, not found or not looked up',
  play: async ({ canvasElement }) => {
    const files = within(await within(canvasElement).findByRole('region', { name: 'Files it names' }))
    await expect(files.getAllByRole('listitem').map(item => item.textContent.trim())).toEqual([
      'src/reminders/job.tsIn the repository', 'app/(portal)/clients/[id]/page.tsxIn the repository', 'src/reminders/quiet-hours.tsNew', 'src/reminders/holidays.tsNot found', 'docs/reminders.mdNot looked up',
    ])
    await expect(files.getByText(/^Looked up in kestrel\/portal at 4f2c9a1\. Check the names/)).toBeVisible()
    await expect(await primary(canvasElement, 'Approve')).toBeEnabled()
  },
}
export const BlueprintNamesFilesDark: Story = { ...page('/blueprint/BP-1', { now, setup: LOOKED }), name: 'Blueprint, the files it names, dark', globals: dark }
export const BlueprintNamesFilesNarrow: Story = { ...inFrame('pages-factory--blueprint-names-files-dark', 390, 'The files that a blueprint names at 390 px'), name: 'Blueprint, the files it names, 390 px' }

export const BlueprintDraftDark: Story = { ...page('/blueprint/BP-1', { now, setup: draft() }), name: 'Blueprint, draft, dark', globals: dark }
export const BlueprintDraftHistory: Story = {
  ...page('/blueprint/BP-1', { now, setup: draft() }),
  play: async ({ canvasElement }) => {
    await expect(saved('BP-1').revision).toBeNull()
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Blueprint options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'See history' }))
    await seen(() => screen.getByRole('dialog', { name: 'History for BP-1' }))
  },
}
export const BlueprintDraftNarrow: Story = { ...inFrame('pages-factory--blueprint-draft', 390, 'A draft blueprint at 390 px'), name: 'Blueprint, draft, 390 px' }

export const BlueprintApprove: Story = {
  ...page('/blueprint/BP-1', { now, setup: draft() }),
  name: 'Blueprint, approve pressed twice',
  play: async ({ canvasElement }) => {
    await userEvent.dblClick(await primary(canvasElement, 'Approve'))
    await seen(() => screen.getByText('BP-1 approved, revision 1'))
    await seen(() => within(canvasElement).getByText(/^Approved revision 1, /))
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
    const dialog = within(await screen.findByRole('dialog', { name: 'History for BP-1' }))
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
    const dialog = within(await screen.findByRole('dialog', { name: 'History for REQ-2' }))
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
    const dialog = within(await screen.findByRole('dialog', { name: 'History for BP-1' }))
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
    await seen(() => screen.getByText(/^Legan can’t be reached, so BP-1 may not have been approved/))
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
    await expect(await primary(canvasElement, 'Approve')).toHaveAttribute('aria-disabled', 'true')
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
  ...page('/requirement/REQ-10', { now }),
  name: 'New blueprint from a requirement, which then opens it',
  play: async ({ canvasElement }) => {
    await userEvent.click(await primary(canvasElement, 'New blueprint'))
    const dialog = within(await screen.findByRole('dialog', { name: 'New blueprint' }))
    await seen(() => dialog.getByRole('button', { name: 'Requirements: REQ-10' }))
    const title = dialog.getByRole<HTMLInputElement>('textbox', { name: 'Blueprint title' })
    await waitFor(() => expect(title).toHaveFocus())
    await expect(title).toHaveValue('Pay part of an invoice')
    await expect([title.selectionStart, title.selectionEnd], 'typing replaces it').toEqual([0, 'Pay part of an invoice'.length])
    await userEvent.keyboard('Take a payment in parts{Meta>}{Enter}{/Meta}')
    const open = await within(canvasElement).findByRole('link', { name: /^Open BP-\d+$/ })
    await userEvent.click(open)
    await expect(await within(canvasElement).findByRole('textbox', { name: 'Blueprint title' })).toHaveValue('Take a payment in parts')
  },
}

export const BlueprintLeadsToItsWork: Story = {
  ...page('/blueprint/BP-1', { now }),
  name: 'Blueprint, the next step is the work order that needs you',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText(/\d+ work orders, \d+ needs? you\.$/)).toBeVisible()
    await expect(canvas.getByRole('link', { name: /^Open WO-\d+$/ })).toHaveAttribute('href', expect.stringContaining('/work-order/WO-'))
    await userEvent.click(canvas.getByRole('button', { name: 'Blueprint options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'New work order' }))
    await seen(() => screen.getByRole('dialog', { name: 'New work order' }))
  },
}

const withoutOrders = () => update(s => ({ workOrders: s.workOrders!.filter(order => order.pins?.blueprint.id !== 'bpr-1') }))
const openLeft = async (canvasElement: HTMLElement, line: string) => {
  const found = await within(canvasElement).findByRole('button', { name: line })
  found.focus()
  await userEvent.keyboard('{Enter}')
  const dialog = await screen.findByRole('dialog', { name: 'Criteria in no work order' })
  await waitFor(() => expect(within(dialog).getByRole('button', { name: 'New work order' })).toHaveFocus())
  return { found, dialog: within(dialog) }
}

export const BlueprintCriteriaLeft: Story = {
  ...page('/blueprint/BP-1', { now }),
  name: 'Blueprint, some criteria are in no work order, by keyboard',
  play: async ({ canvasElement }) => {
    const { found, dialog } = await openLeft(canvasElement, '2 criteria are in no work order')
    await expect(dialog.getByRole('link', { name: /REQ-1/ })).toHaveAttribute('href', expect.stringContaining('/requirement/REQ-1'))
    await expect(dialog.getAllByRole('listitem').map(one => one.textContent)).toEqual(['The email is in the client’s language, Vietnamese or English.', 'Running the job twice on the same day sends nothing new.'])
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(found).toHaveFocus())
    await userEvent.keyboard('{Enter}')
    const again = within(await screen.findByRole('dialog', { name: 'Criteria in no work order' }))
    await waitFor(() => expect(again.getByRole('button', { name: 'New work order' })).toHaveFocus())
    await userEvent.keyboard('{Enter}')
    const composer = within(await screen.findByRole('dialog', { name: 'New work order' }))
    await expect(composer.getByRole('textbox', { name: 'Criterion 1' })).toHaveValue('The email is in the client’s language, Vietnamese or English.')
    await expect(composer.getByRole('textbox', { name: 'Criterion 2' })).toHaveValue('Running the job twice on the same day sends nothing new.')
    await expect(composer.queryByRole('textbox', { name: 'Criterion 3' })).toBeNull()
    await waitFor(() => expect(composer.getByRole('textbox', { name: 'Work order title' })).toHaveFocus())
    await userEvent.keyboard('Send it in the right language{Control>}{Enter}{/Control}')
    await waitFor(() => expect(within(canvasElement).queryByRole('button', { name: /in no work order$/ })).toBeNull())
  },
}

export const BlueprintCriteriaListed: Story = {
  ...page('/blueprint/BP-1', { now }),
  name: 'Blueprint, the list of criteria in no work order',
  play: async ({ canvasElement }) => { await openLeft(canvasElement, '2 criteria are in no work order') },
}
export const BlueprintCriteriaListedDark: Story = { ...BlueprintCriteriaListed, name: 'Blueprint, the list of criteria in no work order, dark', globals: dark }

export const BlueprintCriteriaAllLeft: Story = {
  ...page('/blueprint/BP-1', { now, setup: withoutOrders }),
  name: 'Blueprint, no work order yet, so all criteria are left',
  play: async ({ canvasElement }) => {
    await seen(() => within(canvasElement).getByRole('button', { name: '4 criteria are in no work order' }))
  },
}

export const BlueprintCriteriaAllCarried: Story = {
  ...page('/blueprint/BP-1', { now, setup: () => {
    const { criteria } = getState().requirements!.find(r => r.key === 'REQ-1')!
    patch('workOrders', 'wor-2', { criteria })
  } }),
  name: 'Blueprint, every criterion is in a work order',
  play: async ({ canvasElement }) => {
    await seen(() => within(canvasElement).getByText(/^Approved revision 2, /))
    await expect(within(canvasElement).queryByRole('button', { name: /in no work order$/ })).toBeNull()
  },
}

export const BlueprintCriteriaChanged: Story = {
  ...page('/blueprint/BP-1', { now, setup: () => {
    const { criteria } = getState().requirements!.find(r => r.key === 'REQ-1')!
    update(s => ({
      factoryRevisions: s.factoryRevisions!.map(one => (one.id === 'rqm-1:1' ? { ...one, criteria: [{ ...criteria[0]!, text: 'A client gets one email.' }, ...criteria.slice(1)] } : one)),
      workOrders: [{ ...s.workOrders!.find(order => order.id === 'wor-3')!, criteria: [{ id: 'c1-rqm-1', text: 'A client gets one email.' }, ...criteria.slice(1)], pins: { blueprint: { id: 'bpr-1', revision: 1 }, requirements: [{ id: 'rqm-1', revision: 1 }], at: '2027-01-08T04:00:00.000Z' } }],
    }))
  } }),
  name: 'Blueprint, a criterion changed after its work order was delivered',
  play: async ({ canvasElement }) => {
    const { dialog } = await openLeft(canvasElement, '1 criterion is in no work order')
    await expect(dialog.getByText('Changed after WO-3')).toBeVisible()
  },
}

export const BlueprintCriteriaManyLeft: Story = {
  ...page('/blueprint/BP-1', { now, setup: () => {
    withoutOrders()
    const criteria = Array.from({ length: 40 }, (_, i) => ({ id: `crt_${i}`, text: i % 9 === 4 ? 'reconcile_'.repeat(20) : i % 3 ? `Criterion ${i + 1} can be checked.` : LONG }))
    update(s => ({ factoryRevisions: s.factoryRevisions!.map(one => (one.id === 'rqm-1:2' ? { ...one, title: LONG, criteria } : one)) }))
  } }),
  name: 'Blueprint, a long list of criteria in no work order',
  play: async ({ canvasElement }) => {
    const { dialog } = await openLeft(canvasElement, '40 criteria are in no work order')
    await expect(dialog.getAllByRole('listitem')).toHaveLength(40)
    await expect(dialog.getByRole('button', { name: 'New work order' })).toBeVisible()
  },
}
export const BlueprintCriteriaManyLeftNarrow: Story = { ...inFrame('pages-factory--blueprint-criteria-many-left', 320, 'A long list of criteria at 320 px'), name: 'Blueprint, a long list of criteria in no work order, 320 px' }
