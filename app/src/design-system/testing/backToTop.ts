import { expect, waitFor } from 'storybook/test'

export async function backToTop(within: Element): Promise<void> {
  const scrolled = () => {
    const found = []
    for (let box: Element | null = within; box; box = box.parentElement) if (box.scrollTop > 0) found.push(box)
    return found
  }
  await waitFor(() => {
    for (const box of scrolled()) box.scrollTop = 0
    expect(scrolled()).toEqual([])
  })
}
