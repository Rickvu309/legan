import { Inline, Kbd, Stack } from '../../src/design-system'

export default function ShortcutReference() {
  return (
    <Stack gap={3} style={{ width: 248 }}>
      <Inline justify="between">
        Open command menu
        <Inline gap={1}><Kbd>⌘</Kbd><Kbd>K</Kbd></Inline>
      </Inline>
      <Inline justify="between">Create issue <Kbd>C</Kbd></Inline>
    </Stack>
  )
}
