import { Inline, ModelLogo, Text } from '../../src/design-system'

export default function ModelName() {
  return (
    <Inline gap={1.5}>
      <ModelLogo model="claude-opus-4" />
      <Text>Claude Opus</Text>
    </Inline>
  )
}
