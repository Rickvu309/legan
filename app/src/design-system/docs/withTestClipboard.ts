import { userEvent } from 'storybook/test'

export type TestUser = ReturnType<typeof userEvent.setup>

export async function withTestClipboard(run: (user: TestUser) => unknown): Promise<void> {
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  try {
    await run(userEvent.setup({ writeToClipboard: true }))
  } finally {
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
    else delete (navigator as { clipboard?: Clipboard }).clipboard
  }
}
