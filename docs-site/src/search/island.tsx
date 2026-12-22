import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { SearchMenu } from './SearchMenu.tsx'
import './search.css'

let show: ((open: boolean) => void) | undefined
let pending = false

function Island() {
  const [open, setOpen] = useState(pending)
  useEffect(() => { show = setOpen }, [])
  return <SearchMenu open={open} onClose={() => setOpen(false)} />
}

export function openSearch() {
  if (show) return show(true)
  pending = true
  const root = document.createElement('div')
  root.dataset.searchRoot = ''
  document.body.append(root)
  createRoot(root).render(<Island />)
}

export { loadPagefind } from './SearchMenu.tsx'
