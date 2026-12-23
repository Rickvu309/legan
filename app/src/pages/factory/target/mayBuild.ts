import { useEffect, useState } from 'react'
import { remote } from '../../../lib/remote/index.ts'
import { factoryApi } from '../api.ts'

export const NOT_OPEN = 'Building isn’t open for your account yet.'

let asked: Promise<boolean> | null = null
let known = true

function ask(): Promise<boolean> {
  if (remote() && asked) return asked
  const answer = factoryApi().access().then(({ mayBuild = true }) => mayBuild, () => {
    asked = null
    return true
  }).then(may => {
    known = may
    return may
  })
  asked = answer
  return answer
}

export function useMayBuild(): boolean {
  const [may, setMay] = useState(known)
  useEffect(() => {
    let here = true
    void ask().then(answer => { if (here) setMay(answer) })
    return () => { here = false }
  }, [])
  return may
}
