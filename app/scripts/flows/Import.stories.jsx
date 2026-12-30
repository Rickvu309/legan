import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { navigate } from '../../src/lib/router.ts'
import { page } from '../../src/pages/StoryPage.tsx'

export default { title: 'Checks/Import', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

async function upload(c, contents) {
  const file = new File([contents], 'briefs.csv', { type: 'text/csv' })
  await userEvent.upload(await c.findByLabelText('Choose a CSV file'), file)
}

export const FixOwnersOnce = {
  ...page('/settings/import'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await upload(c, [
      'Title,Description,Owner,Priority,Due date,Team',
      '"Review report, part A",Brief,lan@kestrel.example,High,2027-02-01,CL',
      'Write a proposal,Follow-up,,Urgent,2027-02-03,Client work',
      'Wrong date,Check the month,ln,Low,2027-02-31,cl',
    ].join('\n'))
    await userEvent.click(await c.findByRole('button', { name: 'Start import' }))
    const last = within(await c.findByRole('region', { name: 'Last import' }))
    await userEvent.click(last.getByRole('button', { name: 'View results' }))
    await expect(await c.findByText('1 private issue created')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Import corrected rows' }))
    await userEvent.click(await screen.findByRole('button', { name: /^Owner:/ }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Lan Nguyễn' }))
    await userEvent.click(screen.getByRole('button', { name: 'Import 1 row' }))
    await expect(await c.findByText('2 private issues created')).toBeVisible()
    await expect(c.getByText('Use YYYY-MM-DD for the due date')).toBeVisible()
    await expect(c.queryByRole('button', { name: 'Import corrected rows' })).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'View issues' }))
    await expect(await c.findByText('Review report, part A')).toBeVisible()
    await expect(c.queryByText('Wrong date')).toBeNull()
    await userEvent.click(c.getByText('Write a proposal'))
    await expect(await c.findByRole('textbox', { name: 'Title' })).toHaveValue('Write a proposal')
    await expect(c.getByRole('button', { name: /Assignee.*Lan Nguyễn/ })).toBeVisible()
    await expect(c.getByRole('button', { name: /Priority.*Urgent/ })).toBeVisible()
    await expect(c.getByRole('button', { name: /Due date.*Feb 3/ })).toBeVisible()
    await expect(c.queryByRole('button', { name: 'Build' })).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Share with Legan' }))
    await expect(await c.findByRole('button', { name: 'Build' })).toBeVisible()
  },
}

export const AllRowsNeedCorrection = {
  ...page('/settings/import', { fresh: true }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await upload(c, 'Title,Owner\nRemind the client,nobody@example.com')
    await userEvent.click(await c.findByRole('button', { name: 'Review skipped rows' }))
    await expect(await c.findByText('Unknown owner')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Import corrected rows' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Import 1 row' }))
    await expect(await c.findByText('1 private issue created')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'View issues' }))
    await expect(await c.findByText('Remind the client')).toBeVisible()
  },
}

export const DuplicateColumnsBlockStart = {
  ...page('/settings/import/map', { fresh: true }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: /^Field for assignee:/ }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Title' }))
    await expect(c.getByRole('button', { name: 'Start import' })).toBeDisabled()
    await expect(c.getByText('Title is mapped to more than one column')).toBeVisible()
  },
}

export const CancelImport = {
  ...page('/settings/import/map', { fresh: true }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Start import' }))
    await userEvent.click(await c.findByRole('button', { name: 'Cancel import' }))
    navigate('/settings/import/results')
    await expect(await c.findByText('No imports yet')).toBeVisible()
  },
}
