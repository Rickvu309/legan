import type { Meta, StoryObj } from '@storybook/react-vite'
import type { ReactNode } from 'react'
import { measured, NAME } from '../../design-system/testing/lettersWhole.ts'
import { ToolsFold } from './chat.tsx'
import { QuietSteps } from './kit/RecordText.tsx'
import './assist.css'

export default {
  title: 'Pages/Names of tool steps',
  id: 'pages-tool-names',
  tags: ['!autodocs'],
} satisfies Meta

type Story = StoryObj

const STEPS = [{ id: 'names-step', tool: 'Read', title: NAME, detail: NAME, status: 'done' }]

const part = (name: string, drawn: ReactNode, box: string, row: string, height?: number): Story => ({
  render: () => <div style={{ width: 480, padding: 16, background: 'var(--raised)' }}>{drawn}</div>,
  name,
  play: measured({ box, row, ...(height && { height }) }),
})

export const ToolName = part('A name of a tool step', <ToolsFold steps={STEPS} flat />, '.as-tool-name', '.as-tool', 18)
export const ToolDetail = part('A name in the detail of a tool step', <ToolsFold steps={STEPS} flat />, '.as-tool-detail', '.as-tool', 18)
export const QuietStep = part('A name in a step of the Factory agent', <QuietSteps steps={STEPS} className="" />, '.as-quiet li > span', 'li')
