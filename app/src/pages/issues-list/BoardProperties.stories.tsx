import type { Meta, StoryObj } from '@storybook/react-vite'
import { update } from '../../lib/store.ts'
import { page, pageParameters } from '../StoryPage.tsx'
import { setPrefs } from './model.ts'

const meta = {
  title: 'Pages/Board properties',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

export const BoardDueAndReviewers: StoryObj<typeof meta> = {
  ...page('/team/mkt/issues?view=board', { setup: () => {
    update(s => ({ issues: s.issues.filter(issue => issue.id === 'ADV-1') }))
    setPrefs('team:mkt', cur => ({ props: { ...cur.props, project: true, due: true, reviewer: true } }))
  } }),
  name: 'Board cards with a due date and reviewers',
}
