import type { Meta, StoryObj } from '@storybook/react-vite'
import { STORY_NOW, atClock } from '../../design-system/testing/clock.ts'
import { page, pageParameters } from '../StoryPage.tsx'

const meta = { title: 'Pages/Settings connected agents', id: 'pages-connected-agents', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta
export default meta
export const AgentsNone: StoryObj<typeof meta> = { ...page('/settings/connected-agents', { now: atClock(STORY_NOW) }), name: 'None yet' }
export const AgentsSeveral: StoryObj<typeof meta> = { ...AgentsNone, name: 'Several' }
