import type { ReactNode } from 'react'
import { flushSync } from 'react-dom'
import type { DialogRender } from '../../OverlayHost/OverlayHost.tsx'

export function answered(open: (render: DialogRender) => void, draw: (answer: (confirmed: boolean) => void) => ReactNode): Promise<boolean> {
  return new Promise<boolean>(resolve => {
    open(close => draw(confirmed => {
      flushSync(close)
      resolve(confirmed)
    }))
  })
}
