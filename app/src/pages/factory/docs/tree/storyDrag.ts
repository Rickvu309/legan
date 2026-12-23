const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))

export async function dragInto(from: HTMLElement, to: HTMLElement): Promise<void> {
  const a = from.getBoundingClientRect()
  const clientX = a.left + 60
  const point = (type: string, on: Element, x: number, clientY: number) =>
    on.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, button: 0, pointerType: 'mouse', clientX: x, clientY }))
  point('pointerdown', from.querySelector('.tree-link')!, clientX, a.top + 14)
  point('pointermove', from, clientX + 8, a.top + 14)
  await frame()
  const b = to.getBoundingClientRect()
  point('pointermove', from, clientX, b.top + b.height / 2)
  await frame()
  point('pointerup', from, clientX, b.top + b.height / 2)
}
