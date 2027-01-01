import { useEffect, useState } from 'react'
import type { Computer } from '../../../../shared/index.ts'
import { Badge } from '../../design-system/index.ts'
import { hubCalls } from './hubCalls.ts'
import './hubAccount.css'

function useLong(): boolean {
  const [long, setLong] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setLong(true), hubCalls.waitsLongMs)
    return () => clearTimeout(timer)
  }, [])
  return long
}

export function StillWaiting({ name, computer }: { name: string; computer: Pick<Computer, 'status'> | undefined }) {
  const long = useLong()
  const away = computer?.status === 'offline'
  return (
    <div className="hub-waits" role="status">
      <p><Badge dot tone="pending" />{away ? `${name} is offline. Wake it, and Legan sees what you did there.` : `Waiting for ${name}, nothing to press here`}</p>
      {long && !away && <p>Nothing has come from {name} yet. If you ran the command, check in Terminal there that it ended without an error. Also check that {name} is awake and connected to the internet.</p>}
    </div>
  )
}
