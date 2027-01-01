const FRAMES = 60

export function whenThere(selector: string, act: (found: HTMLElement) => void, frames = FRAMES): void {
  requestAnimationFrame(() => {
    const found = document.querySelector<HTMLElement>(selector)
    if (found?.getClientRects().length) act(found)
    else if (frames > 0) whenThere(selector, act, frames - 1)
  })
}
