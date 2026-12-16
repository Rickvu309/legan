import { userEvent } from 'storybook/test'

export async function withTestClipboard(run) {
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  try {
    await run(userEvent.setup({ writeToClipboard: true }))
  } finally {
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
    else delete navigator.clipboard
  }
}
