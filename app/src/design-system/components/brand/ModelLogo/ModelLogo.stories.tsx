import { useEffect, useLayoutEffect, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor, within } from 'storybook/test'
import { ModelLogo } from './ModelLogo.tsx'
import { arriving } from './marks/arriving.ts'
import { Inline, Stack } from '../../primitives/Stack/Stack.tsx'

const MODELS = [
  'claude-opus-4', 'gpt-5-codex', 'gemini-2.5-pro', 'gemma-3', 'llama-4-maverick', 'mistral-large', 'deepseek-r1',
  'grok-4', 'qwen3-coder', 'kimi-k2', 'glm-4.6', 'command-a', 'phi-4', 'sonar-pro', 'minimax-m2', 'nvidia/Llama-3_3-Nemotron-Super-49B-v1_5',
  'EleutherAI/gpt-neox-20b',
]

const meta = {
  title: 'Atoms/Brand/Model logo',
  id: 'components-brand-model-logo',
  component: ModelLogo,
  args: { model: 'claude-opus-4', size: 24 },
  argTypes: {
    model: { control: 'text', description: 'Model name or id. The maker is read from it, such as Claude, GPT, Gemini or Llama.' },
    agent: { control: 'text', description: 'Agent id used when the model name names no maker, such as claude or codex.' },
    size: { control: { type: 'range', min: 12, max: 64, step: 2 }, description: 'Width and height in pixels.' },
    named: { control: 'boolean', description: 'Names the maker to screen readers. Leave off beside a visible model name.' },
  },
  parameters: { docs: { description: { component: 'The maker’s mark for a model, shown beside a model name. An unknown model shows the generic model icon.' } } },
} satisfies Meta<typeof ModelLogo>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Makers: Story = {
  render: () => (
    <Stack gap={2}>
      {MODELS.map(model => <Inline key={model} gap={2}><ModelLogo model={model} size={16} named /><span>{model}</span></Inline>)}
    </Stack>
  ),
  play: async ({ canvasElement }) => {
    const makers = (await within(canvasElement).findAllByRole('img')).map(el => el.getAttribute('aria-label'))
    await expect(makers).toEqual(['Claude', 'OpenAI', 'Gemini', 'Gemma', 'Meta', 'Mistral', 'DeepSeek', 'Grok', 'Qwen', 'Kimi', 'GLM', 'Cohere', 'Microsoft', 'Perplexity', 'MiniMax', 'NVIDIA'])
  },
}

export const FromAgent: Story = {
  render: () => <Inline gap={3}><ModelLogo agent="claude" size={24} named /><ModelLogo agent="codex" size={24} named /></Inline>,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getAllByRole('img').map(el => el.getAttribute('aria-label'))).toEqual(['Claude', 'OpenAI']))
  },
}

export const ArrivesWhileDrawn: Story = {
  name: 'A logo that is being drawn at the moment the marks arrive is shown too',
  render: function Arriving() {
    const [{ arrive, useName }] = useState(() => {
      const { promise, resolve } = Promise.withResolvers<string>()
      return { arrive: resolve, useName: arriving(() => promise) }
    })
    return <LogoPair useName={useName} arrive={arrive} />
  },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getAllByRole('img')).toHaveLength(2))
  },
}

type Late = { useName: () => string | null; arrive: (name: string) => void }

function LateLogo({ useName }: Pick<Late, 'useName'>) {
  const name = useName()
  return name ? <ModelLogo model={name} size={24} named /> : null
}

function LogoPair({ useName, arrive }: Late) {
  const [second, setSecond] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSecond(true))
    return () => clearTimeout(timer)
  }, [])
  useLayoutEffect(() => {
    if (second) arrive('claude-opus-4')
  }, [second, arrive])
  return <Inline gap={3}><LateLogo useName={useName} />{second && <LateLogo useName={useName} />}</Inline>
}
