import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { json } from './checkout.js'

export const EXAMPLES = [
  ['qa-collection', '--item', 'report', '--title', 'Quarterly operations and customer enablement reports', '--route', '/reports/q2'],
  ['qa-issues', '--template', 'issues'],
  ['qa-settings', '--template', 'settings', '--icon', 'bell'],
  ['qa-table', '--template', 'table'],
  ['qa-detail', '--template', 'detail'],
  ['qa-board', '--template', 'board'],
]

export const SLUGS = EXAMPLES.map(([slug]) => slug)

export function prepare(root, pages) {
  for (const args of EXAMPLES) json(root, 'create', ...args)
  appendFileSync(join(pages, 'qa-collection/Feature.stories.tsx'), `
export const FromSidebar: Story = {
  ...page('/issues'),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const link = await canvas.findByRole('link', { name: feature.label })
    await expect(link).toHaveAttribute('href', '#' + feature.to)
    await userEvent.click(link)
    await expect(await canvas.findByRole('textbox', { name: 'Filter by name' })).toBeVisible()
    await expect(link).toHaveAttribute('aria-current', 'page')
    const sidebar = link.closest('aside')!
    await expect(sidebar.scrollWidth).toBeLessThanOrEqual(sidebar.clientWidth)
  },
}
`)
}

export function expected(slug) {
  const ids = ['fresh', 'page'].map(id => 'pages-feature-' + slug + '--' + id)
  if (slug === 'qa-collection') ids.push('pages-feature-qa-collection--from-sidebar')
  if (slug === 'qa-detail') ids.push('pages-feature-qa-detail--delete')
  return ids
}

export const ALL = SLUGS.flatMap(expected)
