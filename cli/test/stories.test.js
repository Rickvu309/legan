import assert from 'node:assert/strict'
import { appendFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { checkout, json } from './checkout.js'

test('generated features work together in the real shell and Storybook', t => {
  const { root, app, pages } = checkout(t)
  const examples = [
    ['qa-collection', '--item', 'report', '--title', 'Quarterly operations and customer enablement reports', '--route', '/reports/q2'],
    ['qa-issues', '--template', 'issues'],
    ['qa-settings', '--template', 'settings', '--icon', 'bell'],
  ]
  for (const args of examples) json(root, 'create', ...args)
  // Exercise a new state that a developer adds after generation. It must also
  // appear in the Overview and open from the existing workspace sidebar.
  appendFileSync(join(pages, 'qa-collection/Feature.stories.jsx'), `
export const FromSidebar = {
  ...page('/issues'),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const link = await canvas.findByRole('link', { name: feature.label })
    await expect(link).toHaveAttribute('href', '#' + feature.to)
    await userEvent.click(link)
    await expect(await canvas.findByRole('textbox', { name: 'Filter by name' })).toBeVisible()
    await expect(link).toHaveAttribute('aria-current', 'page')
    const sidebar = link.closest('aside')
    await expect(sidebar.scrollWidth).toBeLessThanOrEqual(sidebar.clientWidth)
  },
}
`)
  const slugs = examples.map(([slug]) => slug)
  const result = json(root, 'check', ...slugs)
  const expected = slugs.flatMap(slug => ['fresh', 'page'].map(id => 'pages-feature-' + slug + '--' + id))
  expected.push('pages-feature-qa-collection--from-sidebar')
  assert.deepEqual(result.stories.sort(), expected.sort())
  assert.ok(result.checks.some(check => check.includes('light')))
  assert.ok(result.checks.some(check => check.includes('dark')))
  assert.equal(existsSync(join(app, 'storybook-static')), false)
})
