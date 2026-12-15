import { userEvent } from 'storybook/test'

// userEvent.setup installs a clipboard stub in the preview window. The page
// stays live after play, so return the browser clipboard even if a test fails.
export async function withTestClipboard(run) {
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  try {
    await run(userEvent.setup({ writeToClipboard: true }))
  } finally {
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
    else delete navigator.clipboard
  }
}
