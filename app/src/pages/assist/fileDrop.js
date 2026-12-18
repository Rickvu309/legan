import { useEffect, useRef, useState } from 'react'

const carriesFiles = e => [...(e.dataTransfer?.types ?? [])].includes('Files')

export function watchFileDrop(zone, { onFiles, onOver }) {
  let depth = 0
  const set = over => onOver?.(over)
  const enter = e => {
    if (!carriesFiles(e)) return
    e.preventDefault()
    depth += 1
    if (depth === 1) set(true)
  }
  const leave = e => {
    if (!carriesFiles(e) || depth === 0) return
    depth -= 1
    if (depth === 0) set(false)
  }
  const over = e => {
    if (!carriesFiles(e)) return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = onFiles() ? 'copy' : 'none'
  }
  const drop = e => {
    if (!carriesFiles(e)) return
    e.preventDefault()
    depth = 0
    set(false)
    const files = [...(e.dataTransfer?.files ?? [])]
    const add = onFiles()
    if (add && files.length) add(files)
  }
  const paste = e => {
    const files = [...(e.clipboardData?.files ?? [])]
    const add = onFiles()
    if (!add || !files.length) return
    e.preventDefault()
    add(files)
  }
  const events = { dragenter: enter, dragleave: leave, dragover: over, drop, paste }
  for (const [type, fn] of Object.entries(events)) zone.addEventListener(type, fn)
  return () => { for (const [type, fn] of Object.entries(events)) zone.removeEventListener(type, fn) }
}

export function useFileDrop(ref, onFiles) {
  const [over, setOver] = useState(false)
  const latest = useRef(onFiles)
  useEffect(() => { latest.current = onFiles })
  useEffect(() => {
    const zone = ref.current
    if (!zone) return
    return watchFileDrop(zone, { onFiles: () => latest.current, onOver: setOver })
  }, [ref])
  return over && !!onFiles
}
