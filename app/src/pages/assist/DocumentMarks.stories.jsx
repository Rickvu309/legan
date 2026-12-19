import { expect, screen, within } from 'storybook/test'
import { update } from '../../lib/store.js'
import { page, pageParameters } from '../StoryPage.jsx'
import { addServerDocuments } from '../workspace/documents/storySetups.js'
import { icons } from '../../design-system'

export default {
  title: 'Pages/Document marks',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

const drawing = el => el.getElementsByTagName('svg')[0].innerHTML
const registered = name => {
  const box = document.createElement('div')
  box.innerHTML = icons[name] ?? '<svg></svg>'
  return box.firstChild.innerHTML
}
const panel = async () => within(await screen.findByRole('complementary', { name: 'Agent' }))

const onDocument = id => () => {
  addServerDocuments()
  update({ agentPanel: { key: 'panel-mark-' + id, path: '/document/' + id, document: id } })
  return '/document/' + id
}

export const DocumentMarksPanelReport = {
  ...page('/document/doc-run-1', { setup: onDocument('doc-run-1') }),
  name: 'Document marks, the agent panel names a report with the document mark',
  play: async () => {
    const root = await panel()
    const chip = (await root.findByText('Launch email plan', { selector: '.reslink *' })).closest('.reslink')
    await expect(drawing(chip)).toBe(registered('docRow'))
  },
}

const cited = () => {
  addServerDocuments()
  const run = {
    id: 'run-mark-cites', kind: 'chat', title: 'Launch files', prompt: 'Which files cover the launch?', issue: null, model: null, team: 'mkt',
    project: null, status: 'ready', startedAt: '9:40 AM', createdAt: '2026-12-18T09:40:00.000Z', updatedAt: '2026-12-18T09:41:00.000Z',
    sources: [], files: [], sessionOnly: true, messages: [
      { id: 'c1', role: 'user', text: 'Which files cover the launch?' },
      { id: 'c2', role: 'agent', text: 'Two files cover the launch.', steps: [], worked: 1, cites: [
        { kind: 'doc', id: 'doc-run-1', label: 'Launch email plan', to: '/document/doc-run-1' },
        { kind: 'doc', deck: true, id: 'deck-run-1', label: 'Launch review deck', to: '/document/deck-run-1' },
      ] },
    ],
  }
  update(s => ({ runs: [run, ...s.runs], agentPanel: { key: 'panel-mark-cites', path: '/projects', chatId: run.id } }))
  return '/projects'
}

export const DocumentMarksCites = {
  ...page('/projects', { setup: cited }),
  name: 'Document marks, an answer cites a report and a deck by kind',
  play: async () => {
    const root = await panel()
    const cite = async label => (await root.findByText(label, { selector: '.as-cite, .as-cite *' })).closest('.as-cite')
    await expect(drawing(await cite('Launch email plan'))).toBe(registered('docRow'))
    await expect(drawing(await cite('Launch review deck'))).toBe(registered('deck'))
  },
}
