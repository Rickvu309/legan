import { useEffect, useState } from 'react'
import { remote } from '../../../lib/remote/index.ts'
import { factoryApi } from '../api.ts'

let asked: Promise<boolean> | null = null
let known: boolean | null = null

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

export function useBuildAnswer(): boolean | null {
  const [may, setMay] = useState(() => (remote() ? known : null))
  useEffect(() => {
    let here = true
    void ask().then(answer => { if (here) setMay(answer) })
    return () => { here = false }
  }, [])
  return may
}

export const useMayBuild = (): boolean => useBuildAnswer() ?? true
