import { Inline, LeganLogo, Text } from '../../src/design-system'

export default function BrandMark() {
  return (
    <Inline gap={2}>
      <LeganLogo size={28} />
      <Text size="xl" weight="semibold" tone="heading" aria-hidden="true">Legan</Text>
    </Inline>
  )
}
