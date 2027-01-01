import { useState } from 'react'

export function useConfirming(needed: boolean): { open: boolean; ask: () => void; close: () => void } {
  const [open, setOpen] = useState(false)
  if (open && !needed) setOpen(false)
  return { open: open && needed, ask: () => setOpen(true), close: () => setOpen(false) }
}
